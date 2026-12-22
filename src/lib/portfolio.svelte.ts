// The unlocked portfolio: accounts, Plaid connections, classification rules and prices, each
// kept as one encrypted document in the vault. Everything is computed here in the browser.

import {
  type DailyBox,
  type DailyDoc,
  type DailyNight,
  type DailyPart,
  fingerprint,
  keysFrom,
  nights,
  openPart,
  sealKeys,
} from "../core/daily/daily";
import {
  bookAt,
  compact,
  emptyHistory,
  gapDays,
  type HistoryDoc,
  historySymbols,
  pointFrom,
  repriceLinked,
  samePoint,
  upsert,
} from "../core/history/history";
import { type LookThrough, lookThrough } from "../core/lookthrough/exposure";
import type { FundsDoc } from "../core/lookthrough/funds";
import { emptyRules, type Override, type Rules } from "../core/portfolio/classify";
import { filterAccounts, isFiltering, noFilter, type PortfolioFilter } from "../core/portfolio/filter";
import { accountSorts, type SettingsDoc } from "../core/portfolio/groups";
import {
  applyManual,
  latest,
  type ManualSpec,
  priceKeys,
  TEMPLATES,
  type TemplateId,
  type TspFund,
  tspProxies,
  unstampedValueTickers,
} from "../core/portfolio/manual";
import {
  liveTickers,
  PlaidApiError,
  type PlaidEnv,
  type PlaidItem,
  type PlaidSettings,
  repriceLive,
  syncAll,
} from "../core/portfolio/plaid";
import { autoPull, logPull, refreshState } from "../core/portfolio/refresh";
import { type Summary, summarize } from "../core/portfolio/summary";
import { checkTargets, type TargetsDoc } from "../core/portfolio/targets";
import { type Account, isLiability, normalizeTicker, type PriceBook, type TaxBucket, today } from "../core/portfolio/types";
import type { SecureStore } from "../core/store/secure";
import type { SortKey } from "../core/table/sort";
import { canDaily, dailyApi, fetchFunds, fetchHistory, fetchPrices, plaidCall } from "./api";
import { clock } from "./clock.svelte";
import { listed, until } from "./format";
import { openLink } from "./plaid-link";

/** What the user changed about an account (kept apart so a Plaid sync doesn't undo it). */
export interface AccountPrefs {
  name?: string;
  taxBucket?: TaxBucket;
  excluded?: boolean;
}

interface AccountsDoc {
  v: 1;
  accounts: Account[];
  prefs: Record<string, AccountPrefs>;
}
interface PricesDoc {
  /** 2: prices carry what the quote source says each symbol is (kind). Older caches are refetched. */
  v: 2;
  fetchedAt: string;
  book: PriceBook;
  missing: string[];
}

const PRICE_TTL_MS = 6 * 3600 * 1000;
/** Opening the app updates prices older than this. */
const OPEN_PRICE_TTL_MS = 30 * 60 * 1000;

const newId = (prefix: string) => `${prefix}-${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;

export type ViewAccount = Account & { unvestedValue?: number; unpriced?: string[] };

class Portfolio {
  loaded = $state(false);
  stored = $state.raw<Account[]>([]);
  prefs = $state.raw<Record<string, AccountPrefs>>({});
  rules = $state.raw<Rules>(emptyRules());
  plaid = $state.raw<PlaidSettings | null>(null);
  prices = $state.raw<PricesDoc | null>(null);
  history = $state.raw<HistoryDoc>(emptyHistory());
  targets = $state.raw<TargetsDoc | null>(null);
  settings = $state.raw<SettingsDoc>({ v: 1 });
  /** Set while daily updates are on. */
  daily = $state.raw<DailyDoc | null>(null);
  /** When the daily Worker last ran, and whether it read everything; null until it has. */
  dailyStatus = $state.raw<DailyBox["status"]>(null);
  /** What's inside funds (public data, built by pipeline/funds); null until loaded or if absent. */
  funds = $state.raw<FundsDoc | null>(null);
  syncing = $state(false);
  /** Connections being refreshed right now. */
  refreshing = $state.raw<ReadonlySet<string>>(new Set());
  /** Just unlocked, and the first refresh is still to come or under way. */
  starting = $state(false);
  pricing = $state(false);
  /** Last sync/price problem, shown on the dashboard (not the global error banner). */
  problems = $state.raw<string[]>([]);

  #secure: SecureStore | null = null;

  /** Accounts as displayed: manual positions priced, user prefs applied. */
  view = $derived.by<ViewAccount[]>(() => this.#viewOf(this.stored, this.prices?.book ?? {}));

  #viewOf(accounts: readonly Account[], book: PriceBook, on?: string): ViewAccount[] {
    return accounts.map((a) => {
      const p = this.prefs[a.id] ?? {};
      // Live quotes only for today's view; backfilled days get theirs from repriceLinked.
      const m = applyManual(on ? a : repriceLive(a, book), book, on);
      return { ...m, name: p.name ?? m.name, taxBucket: p.taxBucket ?? m.taxBucket, excluded: p.excluded ?? m.excluded };
    });
  }
  summary = $derived.by<Summary>(() => summarize(this.view, this.rules, today()));
  look = $derived.by<LookThrough>(() => lookThrough(this.view, this.rules, this.funds));

  /** What the breakdowns are narrowed to, shared by every page that shows one. Not saved. */
  filter = $state.raw<PortfolioFilter>(noFilter());
  filtering = $derived(isFiltering(this.filter));
  /** The accounts, totals and look-through (every company) after the filter. */
  shown = $derived.by<ViewAccount[]>(() => filterAccounts(this.view, this.rules, this.filter));
  shownSummary = $derived.by<Summary>(() => (this.filtering ? summarize(this.shown, this.rules, today()) : this.summary));
  shownLook = $derived.by<LookThrough>(() => lookThrough(this.shown, this.rules, this.funds, Number.POSITIVE_INFINITY));

  async open(secure: SecureStore) {
    if (this.#secure === secure && this.loaded) return;
    this.#secure = secure;
    const [acc, rules, plaid, prices, history, targets, settings, daily] = await Promise.all([
      secure.read<AccountsDoc>("data/accounts"),
      secure.read<Rules>("data/rules"),
      secure.read<PlaidSettings>("data/plaid"),
      secure.read<PricesDoc>("data/prices"),
      secure.read<HistoryDoc>("data/history"),
      secure.read<TargetsDoc>("data/targets"),
      secure.read<SettingsDoc>("data/settings"),
      secure.read<DailyDoc>("data/daily"),
    ]);
    if (this.#secure !== secure) return; // locked while loading
    this.stored = acc?.accounts ?? [];
    this.prefs = acc?.prefs ?? {};
    this.rules = rules ?? emptyRules();
    this.plaid = plaid;
    this.prices = prices?.v === 2 ? prices : null;
    this.history = history?.v === 1 ? history : emptyHistory();
    this.targets = targets?.v === 1 ? targets : null;
    this.settings = settings?.v === 1 ? settings : { v: 1 };
    this.daily = daily?.v === 1 ? daily : null;
    this.loaded = true;
    void this.#loadFunds();
    // Fill the days since the last visit from the holdings we had then, before syncing changes them.
    this.starting = true;
    void this.#backfill()
      // Then replace those estimates with the days the daily Worker saw.
      .then(() => this.#takeDaily().catch(() => {}))
      .then(() => this.autoRefresh())
      .finally(() => {
        if (this.#secure === secure) this.starting = false;
      })
      .then(() => this.#scheduleRecord());
  }

  /** Drop everything decrypted (on lock or sign-out). */
  close() {
    this.#secure = null;
    this.loaded = false;
    this.starting = false;
    this.stored = [];
    this.prefs = {};
    this.rules = emptyRules();
    this.plaid = null;
    this.prices = null;
    this.history = emptyHistory();
    this.targets = null;
    this.settings = { v: 1 };
    this.daily = null;
    this.dailyStatus = null;
    this.filter = noFilter();
    this.problems = [];
    clearTimeout(this.#recordTimer);
  }

  /**
   * On unlock: read the latest from every connection, and ask for new investment numbers where
   * they're hours old (autoPull). Saved numbers show meanwhile.
   */
  async autoRefresh() {
    const old = (iso: string | undefined) => !iso || Date.now() - Date.parse(iso) > OPEN_PRICE_TTL_MS;
    if (this.#needsPrices() || old(this.prices?.fetchedAt)) await this.refreshPrices();
    const now = Date.now();
    const due = (this.plaid?.items ?? []).filter((i) => refreshState(i, now).kind !== "wait");
    if (due.length) await this.#pullOrCheck(due, new Set(due.filter((i) => autoPull(i, now)).map((i) => i.itemId)), now);
    if (this.#secure && this.#needsPrices()) await this.refreshPrices(); // for anything newly bought
    clock.tick();
  }

  // ---- persistence ----------------------------------------------------------------------
  #require(): SecureStore {
    if (!this.#secure) throw new Error("Your vault is locked.");
    return this.#secure;
  }
  async #saveAccounts() {
    await this.#require().write("data/accounts", { v: 1, accounts: this.stored, prefs: this.prefs } satisfies AccountsDoc);
    this.#scheduleRecord();
  }
  async #saveRules() {
    await this.#require().write("data/rules", this.rules);
    this.#scheduleRecord();
  }

  /** How accounts are ordered; largest first until you choose. */
  accountSorts = $derived<SortKey[]>(accountSorts(this.settings));

  async setAccountSorts(accountSorts: SortKey[]) {
    this.settings = { ...this.settings, accountSorts };
    await this.#require().write("data/settings", this.settings);
  }

  /** Save a target mix (must add up to 100%), or clear it with null. */
  async setTargets(pct: TargetsDoc["pct"] | null) {
    if (pct === null) {
      await this.#require().remove("data/targets");
      this.targets = null;
      return;
    }
    const err = checkTargets(pct);
    if (err) throw new Error(err);
    const doc: TargetsDoc = { v: 1, pct: Object.fromEntries(Object.entries(pct).filter(([, v]) => v)) };
    await this.#require().write("data/targets", doc);
    this.targets = doc;
  }

  // ---- fund look-through ------------------------------------------------------------------
  /** One file with every looked-through fund, so the host never learns which ones you hold. */
  async #loadFunds() {
    if (this.funds) return;
    try {
      const doc = await fetchFunds();
      if (!doc) return;
      this.funds = doc;
      this.#scheduleRecord();
    } catch {
      // No look-through data on this site: the Sectors page says so.
    }
  }

  // ---- history ----------------------------------------------------------------------------
  #recordTimer: ReturnType<typeof setTimeout> | undefined;

  /** Record today's point a moment after things settle (one write per burst of changes). */
  #scheduleRecord() {
    clearTimeout(this.#recordTimer);
    this.#recordTimer = setTimeout(() => void this.#recordToday().catch(() => {}), 1500);
  }

  async #recordToday() {
    if (!this.#secure || !this.loaded || !this.stored.length) return;
    const d = today();
    const p = pointFrom(this.summary, d, false, this.funds ? this.look.bySector : undefined);
    if (
      samePoint(
        this.history.points.find((x) => x.d === d),
        p,
      )
    )
      return;
    await this.#saveHistory(compact(upsert(this.history.points, p), d));
  }

  async #saveHistory(points: HistoryDoc["points"]) {
    this.history = { v: 1, points };
    await this.#require().write("data/history", this.history);
  }

  /**
   * Estimate the days between the last visit and today: public closes applied to the holdings
   * from that visit (linked positions move with their ticker; manual ones are re-priced, and
   * entries dated later are ignored). Accounts linked after a day aren't counted on it.
   */
  async #backfill() {
    const d0 = today();
    const last = this.history.points.filter((p) => !p.est && p.d < d0).at(-1);
    if (!last || !this.stored.length) return;
    const symbols = historySymbols([
      ...this.#wantedPrices(),
      ...this.stored.flatMap((a) => (a.source === "plaid" ? a.positions.map((p) => normalizeTicker(p.security.ticker) ?? "") : [])),
    ]);
    if (!symbols.length) return;
    let series: Awaited<ReturnType<typeof fetchHistory>>;
    try {
      series = await fetchHistory(symbols);
    } catch {
      return; // no history today: the chart just connects the two visits
    }
    const days = gapDays(series, last.d, d0);
    if (!days.length || !this.#secure) return;
    const linkedSince = new Map(this.plaid?.items.map((i) => [i.itemId, i.createdAt.slice(0, 10)]) ?? []);
    const base = this.prices?.book ?? {};
    let points = this.history.points;
    for (const d of days) {
      const accounts = this.stored.filter((a) => a.source !== "plaid" || (linkedSince.get(a.plaid?.itemId ?? "") ?? "") <= d);
      const view = this.#viewOf(repriceLinked(accounts, series, last.d, d), bookAt(base, series, d), d);
      const sectors = this.funds ? lookThrough(view, this.rules, this.funds).bySector : undefined;
      points = upsert(points, pointFrom(summarize(view, this.rules, d), d, true, sectors));
    }
    await this.#saveHistory(compact(points, d0));
  }
  async #savePlaid() {
    const s = this.#require();
    if (this.plaid) await s.write("data/plaid", this.plaid);
    else await s.remove("data/plaid");
    void this.#sendDaily().catch(() => {}); // tried again on the next unlock
  }

  // ---- daily updates ----------------------------------------------------------------------
  /** Turn on with the code from `bun run deploy daily-code`. */
  async startDaily(code: string) {
    this.#plaidOrThrow();
    const box = await dailyApi.box();
    const doc: DailyDoc = { v: 1, code: code.trim(), since: new Date().toISOString() };
    await this.#sendDaily(doc);
    this.dailyStatus = box.status;
  }

  async stopDaily() {
    await dailyApi.off();
    await this.#require().remove("data/daily");
    this.daily = null;
    this.dailyStatus = null;
  }

  /** Give the daily Worker the current Plaid keys, encrypted, if they changed since last time. */
  async #sendDaily(doc: DailyDoc | null = this.daily, again = false) {
    if (!doc || !canDaily()) return;
    if (!this.plaid?.items.length) {
      if (this.daily) await this.stopDaily();
      return;
    }
    const secure = this.#require();
    const keys = keysFrom(this.plaid, Intl.DateTimeFormat().resolvedOptions().timeZone);
    const sent = await fingerprint(keys);
    if (!again && doc.sent === sent) return;
    await dailyApi.sendKeys(await sealKeys(doc.code, keys));
    if (this.#secure !== secure) return;
    this.daily = { ...doc, sent };
    await secure.write("data/daily", this.daily);
  }

  /** Turn the days the Worker saved into history points, then clear them from the server. */
  async #takeDaily() {
    const secure = this.#secure;
    const daily = this.daily;
    if (!secure || !daily || !canDaily()) return;
    for (let page = 0; page < 100; page++) {
      const box = await dailyApi.box();
      if (this.#secure !== secure) return;
      this.dailyStatus = box.status;
      if (!page) await this.#sendDaily(daily, !box.on);
      const d0 = today();
      const real = new Set(this.history.points.filter((p) => !p.est).map((p) => p.d));
      const past = box.parts.filter((x) => x.id.slice(0, 10) < d0); // today's point comes from the app itself
      const parts: DailyPart[] = [];
      for (const { id, doc } of past) {
        if (real.has(id.slice(0, 10))) continue;
        const p = await openPart(daily.code, id, doc).catch(() => null); // from before a new code: unreadable
        if (p) parts.push(p);
      }
      const seen = nights(parts, this.plaid?.items ?? []).filter((n) => n.accounts.length);
      if (seen.length) await this.#addDays(seen, d0);
      if (this.#secure !== secure || !past.length) return;
      await dailyApi.clear(past.map((x) => x.id));
      if (!box.more) return;
    }
  }

  async #addDays(snaps: DailyNight[], d0: string) {
    const symbols = historySymbols([...this.#wantedPrices(), ...snaps.flatMap((s) => s.accounts.flatMap(liveTickers))]);
    // Without closes the brokerages' own prices still stand.
    const series = symbols.length ? await fetchHistory(symbols).catch(() => ({})) : {};
    if (!this.#secure) return;
    const base = this.prices?.book ?? {};
    let points = this.history.points;
    for (const s of snaps) {
      const book = bookAt(base, series, s.d);
      const closes = Object.fromEntries(Object.entries(book).filter(([t]) => t in series));
      // Connections it couldn't read keep what we last knew, and make the day an estimate.
      const rest = this.stored.filter((a) => a.source !== "plaid" || s.missing.has(a.plaid?.itemId ?? ""));
      const view = this.#viewOf([...s.accounts.map((a) => repriceLive(a, closes)), ...rest], book, s.d);
      const sectors = this.funds ? lookThrough(view, this.rules, this.funds).bySector : undefined;
      points = upsert(points, pointFrom(summarize(view, this.rules, s.d), s.d, s.missing.size > 0, sectors));
    }
    await this.#saveHistory(compact(points, d0));
  }

  // ---- manual accounts ------------------------------------------------------------------
  /** Today's prices for these tickers, fetched if the cache is stale; null when they can't be had. */
  async #pricesFor(tickers: string[]): Promise<PriceBook | null> {
    let book = this.prices?.book ?? {};
    const fetchedAt = this.prices?.fetchedAt;
    const fresh = (t: string) => !!book[t] && !!fetchedAt && Date.now() - Date.parse(fetchedAt) < PRICE_TTL_MS;
    if (!tickers.every(fresh)) {
      try {
        const { prices } = await fetchPrices(tickers);
        book = { ...book, ...prices };
        this.prices = { v: 2, fetchedAt: new Date().toISOString(), book, missing: this.prices?.missing ?? [] };
        await this.#require().write("data/prices", this.prices);
      } catch {
        return null;
      }
    }
    return book;
  }

  /**
   * Entered balances remember today's prices so they can move with the market: a TSP entry
   * stamps its index-fund proxies, an investment holding entered in dollars stamps its ticker.
   */
  async #stamp(spec: ManualSpec): Promise<ManualSpec> {
    if (spec.template === "investment") {
      const tickers = unstampedValueTickers(spec);
      if (!tickers.length) return spec;
      const book = await this.#pricesFor(tickers);
      if (!book) return spec; // no prices right now: the value stays as entered
      const e = latest(spec.history);
      const holdings = e!.holdings.map((h) => {
        const t = normalizeTicker(h.ticker);
        const p = t ? book[t]?.price : undefined;
        return h.quantity === undefined && h.value !== undefined && !h.valuePrice && p ? { ...h, valuePrice: p } : h;
      });
      return { ...spec, history: spec.history.map((x) => (x === e ? { ...x, holdings } : x)) };
    }
    if (spec.template !== "tsp") return spec;
    const e = latest(spec.history);
    if (!e || e.proxyPrices) return spec;
    const tickers = [
      ...new Set(
        Object.entries(e.funds)
          .filter(([, x]) => x?.balance !== undefined)
          .flatMap(([f]) => Object.keys(tspProxies(f as TspFund))),
      ),
    ];
    if (!tickers.length) return spec;
    const book = await this.#pricesFor(tickers);
    if (!book) return spec; // no prices right now: the balance stays as entered
    const proxyPrices = Object.fromEntries(tickers.filter((t) => book[t]).map((t) => [t, book[t].price]));
    return { ...spec, history: spec.history.map((x) => (x === e ? { ...x, proxyPrices } : x)) };
  }

  async addManual(input: { name: string; institution?: string; taxBucket?: TaxBucket; spec: ManualSpec }) {
    input = { ...input, spec: await this.#stamp(input.spec) };
    const t = TEMPLATES[input.spec.template];
    const type = input.spec.template === "liability" ? input.spec.kind : t.type;
    const a: Account = {
      id: newId("m"),
      name: input.name.trim() || t.label,
      institution: input.institution?.trim() ?? "",
      source: "manual",
      type,
      taxBucket: input.taxBucket ?? t.taxBucket,
      positions: [],
      asOf: today(),
      manual: input.spec,
    };
    this.stored = [...this.stored, a];
    await this.#saveAccounts();
    if (priceKeys(a.manual!).some((k) => !this.prices?.book[k])) await this.refreshPrices();
    return a.id;
  }

  /** Replace a manual account's spec (new entries appended by the caller) and/or its basics. */
  async updateManual(id: string, change: { spec?: ManualSpec; name?: string; institution?: string; taxBucket?: TaxBucket }) {
    if (change.spec) change = { ...change, spec: await this.#stamp(change.spec) };
    this.stored = this.stored.map((a) =>
      a.id === id && a.manual
        ? {
            ...a,
            manual: change.spec ?? a.manual,
            name: change.name?.trim() || a.name,
            institution: change.institution ?? a.institution,
            taxBucket: change.taxBucket ?? a.taxBucket,
          }
        : a,
    );
    await this.#saveAccounts();
    const a = this.stored.find((x) => x.id === id);
    if (a?.manual && priceKeys(a.manual).some((k) => !this.prices?.book[k])) await this.refreshPrices();
  }

  async removeAccount(id: string) {
    this.stored = this.stored.filter((a) => a.id !== id);
    const { [id]: _, ...rest } = this.prefs;
    this.prefs = rest;
    await this.#saveAccounts();
  }

  async setPrefs(id: string, prefs: AccountPrefs) {
    const a = this.stored.find((x) => x.id === id);
    if (a?.source === "manual") {
      // Manual accounts own their fields directly.
      this.stored = this.stored.map((x) =>
        x.id === id ? { ...x, name: prefs.name?.trim() || x.name, taxBucket: prefs.taxBucket ?? x.taxBucket, excluded: prefs.excluded } : x,
      );
    } else {
      this.prefs = { ...this.prefs, [id]: { ...this.prefs[id], ...prefs } };
    }
    await this.#saveAccounts();
  }

  // ---- classification -------------------------------------------------------------------
  async setOverride(key: string, o: Override | null) {
    const overrides = { ...this.rules.overrides };
    if (o && (o.mix || o.ticker || o.name)) overrides[key] = o;
    else delete overrides[key];
    this.rules = { ...this.rules, overrides };
    await this.#saveRules();
    if (o?.ticker && !this.prices?.book[o.ticker]) await this.refreshPrices();
  }

  async setCashList(cash: Rules["cash"]) {
    this.rules = { ...this.rules, cash };
    await this.#saveRules();
  }

  // ---- prices ---------------------------------------------------------------------------
  #wantedPrices(): string[] {
    const keys = new Set<string>();
    for (const a of this.stored) if (a.manual) for (const k of priceKeys(a.manual)) keys.add(k);
    for (const a of this.stored) for (const t of liveTickers(a)) keys.add(t);
    for (const o of Object.values(this.rules.overrides)) if (o.ticker) keys.add(o.ticker);
    return [...keys];
  }
  #needsPrices() {
    const book = this.prices?.book ?? {};
    const missing = new Set(this.prices?.missing ?? []);
    return this.#wantedPrices().some((k) => !book[k] && !missing.has(k));
  }

  async refreshPrices() {
    const wanted = this.#wantedPrices();
    if (!wanted.length || this.pricing) return;
    this.pricing = true;
    try {
      const { prices, missing } = await fetchPrices(wanted);
      // Keep older prices for anything the service couldn't price today.
      const book = { ...(this.prices?.book ?? {}), ...prices };
      this.prices = { v: 2, fetchedAt: new Date().toISOString(), book, missing };
      await this.#require().write("data/prices", this.prices);
      this.#scheduleRecord();
      this.#problem("prices", null);
    } catch {
      this.#problem("prices", "Couldn't update prices just now. Showing the last prices we have.");
    } finally {
      this.pricing = false;
    }
  }

  #problem(kind: string, msg: string | null) {
    const tag = `${kind}:`;
    this.problems = [...this.problems.filter((p) => !p.startsWith(tag)), ...(msg ? [tag + msg] : [])];
  }

  // ---- Plaid ----------------------------------------------------------------------------
  async savePlaidKeys(input: { env: PlaidEnv; clientId: string; secret: string }) {
    const clientId = input.clientId.trim();
    const secret = input.secret.trim();
    if (!/^[A-Za-z0-9]{16,64}$/.test(clientId)) throw new Error("That Client ID doesn't look right. Copy it from Plaid's Keys page.");
    if (!/^[A-Za-z0-9]{16,64}$/.test(secret)) throw new Error("That secret doesn't look right. Copy it from Plaid's Keys page.");
    const prev = this.plaid;
    const sameTeam = prev?.clientId === clientId;
    this.plaid = {
      env: input.env,
      clientId,
      secret,
      items: sameTeam ? prev!.items : [],
      itemsCreated: sameTeam ? prev!.itemsCreated : 0,
      userId: sameTeam && prev?.userId ? prev.userId : newId("u"),
    };
    await this.#savePlaid();
  }

  async forgetPlaid() {
    this.plaid = null;
    this.stored = this.stored.filter((a) => a.source !== "plaid");
    await Promise.all([this.#savePlaid(), this.#saveAccounts()]);
  }

  /** Link a new institution (kind decides which Plaid products are requested). */
  async connect(kind: "investments" | "bank"): Promise<string | null> {
    const s = this.#plaidOrThrow();
    const call = plaidCall(s);
    const products =
      kind === "investments"
        ? { products: ["investments"] }
        : { products: ["transactions"], optional_products: ["liabilities"], transactions: { days_requested: 30 } };
    const { link_token } = await call<{ link_token: string }>("link_token_create", {
      user: { client_user_id: s.userId },
      country_codes: ["US"],
      language: "en",
      ...products,
    });
    const result = await openLink(link_token);
    if (!result) return null;
    const ex = await call<{ access_token: string; item_id: string }>("public_token_exchange", { public_token: result.publicToken });
    const item: PlaidItem = {
      itemId: ex.item_id,
      accessToken: ex.access_token,
      env: s.env,
      institution: result.meta.institution?.name ?? "",
      institutionId: result.meta.institution?.institution_id,
      createdAt: new Date().toISOString(),
    };
    this.plaid = { ...s, items: [...s.items, item], itemsCreated: s.itemsCreated + (s.env === "production" ? 1 : 0) };
    await this.#savePlaid();
    await this.sync();
    return item.institution;
  }

  /**
   * Update mode: fix a broken login, or (holdings=true) ask the institution to also share
   * holdings. Neither creates a new Item, so neither uses a Trial slot.
   */
  async reconnect(itemId: string, opts: { holdings?: boolean } = {}) {
    const s = this.#plaidOrThrow();
    const it = s.items.find((i) => i.itemId === itemId);
    if (!it) throw new Error("That connection is gone.");
    const { link_token } = await plaidCall(s)<{ link_token: string }>("link_token_create", {
      user: { client_user_id: s.userId },
      country_codes: ["US"],
      language: "en",
      access_token: it.accessToken,
      ...(opts.holdings ? { additional_consented_products: ["investments"] } : {}),
    });
    if (!(await openLink(link_token))) return false;
    if (opts.holdings)
      this.plaid = { ...this.plaid!, items: this.plaid!.items.map((i) => (i.itemId === itemId ? { ...i, refreshed: false } : i)) };
    await this.sync();
    return true;
  }

  async removeItem(itemId: string) {
    const s = this.#plaidOrThrow();
    const it = s.items.find((i) => i.itemId === itemId);
    if (!it) return;
    await plaidCall(s)("item_remove", { access_token: it.accessToken }).catch((e) => {
      if (!(e instanceof PlaidApiError) || e.code !== "ITEM_NOT_FOUND") throw e;
    });
    this.plaid = { ...s, items: s.items.filter((i) => i.itemId !== itemId) };
    this.stored = this.stored.filter((a) => a.plaid?.itemId !== itemId);
    await Promise.all([this.#savePlaid(), this.#saveAccounts()]);
  }

  /** Read what Plaid has for every connection (free; no new numbers are asked for). */
  async sync() {
    await this.#syncItems(this.plaid?.items ?? [], new Set());
  }

  async #syncItems(items: PlaidItem[], pull: ReadonlySet<string>) {
    const secure = this.#secure;
    if (!this.plaid || !items.length || this.syncing) return;
    this.syncing = true;
    this.refreshing = new Set(items.map((i) => i.itemId));
    try {
      const r = await syncAll(plaidCall(this.plaid), items, this.stored, today(), pull);
      // A pull can take a minute: the vault may have been locked, or a connection removed, since.
      if (!secure || this.#secure !== secure || !this.plaid) return;
      const done = new Map(r.items.map((i) => [i.itemId, i]));
      const still = new Set(this.plaid.items.map((i) => i.itemId));
      this.stored = [
        ...this.stored.filter((a) => a.source !== "plaid" || !done.has(a.plaid?.itemId ?? "")),
        ...r.accounts.filter((a) => still.has(a.plaid?.itemId ?? "")),
      ];
      this.plaid = { ...this.plaid, items: this.plaid.items.map((i) => done.get(i.itemId) ?? i) };
      await Promise.all([this.#savePlaid(), this.#saveAccounts()]);
      const failed = this.plaid.items.filter((i) => i.error);
      this.#problem("sync", failed.length ? failed.map((i) => `${i.institution || "A connection"}: ${i.error!.message}`).join(" ") : null);
    } finally {
      this.syncing = false;
      this.refreshing = new Set();
    }
  }

  async #pullOrCheck(targets: PlaidItem[], pull: ReadonlySet<string>, now: number) {
    if (!this.plaid) return;
    const ids = new Set(targets.map((i) => i.itemId));
    if (pull.size) {
      this.plaid = { ...this.plaid, items: this.plaid.items.map((i) => (pull.has(i.itemId) ? logPull(i, now) : i)) };
      await this.#savePlaid();
    }
    await this.#syncItems(this.plaid?.items.filter((i) => ids.has(i.itemId)) ?? [], pull);
  }

  /**
   * Refresh some connections (or all of them, plus prices). Investment ones get new numbers from
   * the institution when the limits in refresh.ts allow, else the latest Plaid has. Returns what
   * happened, in words.
   */
  async refresh(itemIds?: string[]): Promise<string> {
    if (!this.plaid || this.syncing) return "";
    const now = Date.now();
    const states = new Map(this.plaid.items.map((i) => [i.itemId, refreshState(i, now)]));
    const targets = this.plaid.items.filter((i) => (!itemIds || itemIds.includes(i.itemId)) && states.get(i.itemId)!.kind !== "wait");
    if (!itemIds) void this.refreshPrices();
    if (!targets.length) return "Already refreshed less than a minute ago.";
    const ids = new Set(targets.map((i) => i.itemId));
    const pull = new Set(targets.filter((i) => states.get(i.itemId)!.kind === "pull").map((i) => i.itemId));
    await this.#pullOrCheck(targets, pull, now);
    if (!this.plaid) return ""; // locked meanwhile
    clock.tick();

    const after = this.plaid.items.filter((i) => ids.has(i.itemId));
    const names = (list: PlaidItem[]) => listed(list.map((i) => i.institution || "a connection"));
    const ok = after.filter((i) => !i.error || i.error.code === "PRODUCT_NOT_READY");
    const failed = after.filter((i) => !ok.includes(i));
    const refused = ok.filter((i) => pull.has(i.itemId) && i.pullError);
    const early = ok.filter((i) => !pull.has(i.itemId) && states.get(i.itemId)!.nextPull);
    const parts: string[] = [];
    if (ok.length) parts.push(`Refreshed ${ok.length > 3 ? `${ok.length} connections` : names(ok)}.`);
    if (refused.length) parts.push(`Plaid couldn't get new numbers from ${names(refused)}, so those are the latest it had.`);
    if (early.length) {
      const next = Math.min(...early.map((i) => states.get(i.itemId)!.nextPull!));
      parts.push(`${names(early)} can be asked for new numbers again ${until(next, now)}; until then you see the latest Plaid has.`);
    }
    for (const i of failed) parts.push(`${i.institution || "A connection"}: ${i.error!.message}`);
    return parts.join(" ");
  }

  /** The Plaid connection an account came through. */
  itemOf(a: Account): PlaidItem | undefined {
    return a.plaid && this.plaid?.items.find((i) => i.itemId === a.plaid!.itemId);
  }

  /** When an account's numbers are from: Plaid's last visit to the institution, else our last read. */
  updatedAt(a: Account): string {
    const it = this.itemOf(a);
    return it?.dataAsOf ?? it?.lastSync ?? a.asOf;
  }

  /**
   * Import connections made elsewhere (e.g. the M0 local test page, or another copy of this app)
   * so they don't have to be linked again: re-linking would use up Plaid Trial slots.
   */
  async importConnections(json: string) {
    let d: {
      env?: string;
      client_id?: string;
      secret?: string;
      items_created?: number;
      items?: { item_id?: string; access_token?: string; institution?: string; created_at?: string }[];
    };
    try {
      d = JSON.parse(json);
    } catch {
      throw new Error("That file isn't valid JSON.");
    }
    const env: PlaidEnv = d.env === "sandbox" ? "sandbox" : "production";
    const items = (d.items ?? []).filter(
      (i) => typeof i.item_id === "string" && typeof i.access_token === "string" && i.access_token.startsWith(`access-${env}-`),
    );
    if (!d.client_id || !d.secret || !items.length) throw new Error("No Plaid keys or connections found in that file.");
    await this.savePlaidKeys({ env, clientId: d.client_id, secret: d.secret });
    const have = new Set(this.plaid!.items.map((i) => i.itemId));
    const added: PlaidItem[] = items
      .filter((i) => !have.has(i.item_id!))
      .map((i) => ({
        itemId: i.item_id!,
        accessToken: i.access_token!,
        env,
        institution: i.institution ?? "",
        createdAt: i.created_at ?? new Date().toISOString(),
        refreshed: true,
      }));
    this.plaid = {
      ...this.plaid!,
      items: [...this.plaid!.items, ...added],
      itemsCreated: Math.max(this.plaid!.itemsCreated, d.items_created ?? 0, this.plaid!.items.length + added.length),
    };
    await this.#savePlaid();
    await this.sync();
    return added.length;
  }

  #plaidOrThrow(): PlaidSettings {
    if (!this.plaid) throw new Error("Add your Plaid keys first.");
    return this.plaid;
  }

  account(id: string) {
    return this.view.find((a) => a.id === id);
  }
}

export const portfolio = new Portfolio();
export type { TemplateId };
export { isLiability };
