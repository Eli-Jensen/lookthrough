// The unlocked portfolio: accounts, Plaid connections, classification rules and prices, each
// kept as one encrypted document in the vault. Everything is computed here in the browser.

import { emptyRules, type Override, type Rules } from "../core/portfolio/classify";
import {
  applyManual,
  latest,
  type ManualSpec,
  priceKeys,
  TEMPLATES,
  type TemplateId,
  type TspFund,
  tspProxies,
} from "../core/portfolio/manual";
import { PlaidApiError, type PlaidEnv, type PlaidItem, type PlaidSettings, syncAll } from "../core/portfolio/plaid";
import { type Summary, summarize } from "../core/portfolio/summary";
import { type Account, isLiability, type PriceBook, type TaxBucket, today } from "../core/portfolio/types";
import type { SecureStore } from "../core/store/secure";
import { fetchPrices, plaidCall } from "./api";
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
const SYNC_TTL_MS = 20 * 3600 * 1000;

const newId = (prefix: string) => `${prefix}-${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;

export type ViewAccount = Account & { unvestedValue?: number; unpriced?: string[] };

class Portfolio {
  loaded = $state(false);
  stored = $state.raw<Account[]>([]);
  prefs = $state.raw<Record<string, AccountPrefs>>({});
  rules = $state.raw<Rules>(emptyRules());
  plaid = $state.raw<PlaidSettings | null>(null);
  prices = $state.raw<PricesDoc | null>(null);
  syncing = $state(false);
  pricing = $state(false);
  /** Last sync/price problem, shown on the dashboard (not the global error banner). */
  problems = $state.raw<string[]>([]);

  #secure: SecureStore | null = null;

  /** Accounts as displayed: manual positions priced, user prefs applied. */
  view = $derived.by<ViewAccount[]>(() => {
    const book = this.prices?.book ?? {};
    return this.stored.map((a) => {
      const p = this.prefs[a.id] ?? {};
      const m = applyManual(a, book);
      return { ...m, name: p.name ?? m.name, taxBucket: p.taxBucket ?? m.taxBucket, excluded: p.excluded ?? m.excluded };
    });
  });
  summary = $derived.by<Summary>(() => summarize(this.view, this.rules, today()));

  async open(secure: SecureStore) {
    if (this.#secure === secure && this.loaded) return;
    this.#secure = secure;
    const [acc, rules, plaid, prices] = await Promise.all([
      secure.read<AccountsDoc>("data/accounts"),
      secure.read<Rules>("data/rules"),
      secure.read<PlaidSettings>("data/plaid"),
      secure.read<PricesDoc>("data/prices"),
    ]);
    if (this.#secure !== secure) return; // locked while loading
    this.stored = acc?.accounts ?? [];
    this.prefs = acc?.prefs ?? {};
    this.rules = rules ?? emptyRules();
    this.plaid = plaid;
    this.prices = prices?.v === 2 ? prices : null;
    this.loaded = true;
    void this.autoRefresh();
  }

  /** Drop everything decrypted (on lock or sign-out). */
  close() {
    this.#secure = null;
    this.loaded = false;
    this.stored = [];
    this.prefs = {};
    this.rules = emptyRules();
    this.plaid = null;
    this.prices = null;
    this.problems = [];
  }

  async autoRefresh() {
    const stale = (iso: string | undefined, ttl: number) => !iso || Date.now() - Date.parse(iso) > ttl;
    const lastSync = this.plaid?.items.map((i) => i.lastSync ?? "").sort()[0];
    if (this.plaid?.items.length && stale(lastSync, SYNC_TTL_MS)) await this.sync();
    if (this.#needsPrices() || stale(this.prices?.fetchedAt, PRICE_TTL_MS)) await this.refreshPrices();
  }

  // ---- persistence ----------------------------------------------------------------------
  #require(): SecureStore {
    if (!this.#secure) throw new Error("Your vault is locked.");
    return this.#secure;
  }
  async #saveAccounts() {
    await this.#require().write("data/accounts", { v: 1, accounts: this.stored, prefs: this.prefs } satisfies AccountsDoc);
  }
  async #saveRules() {
    await this.#require().write("data/rules", this.rules);
  }
  async #savePlaid() {
    const s = this.#require();
    if (this.plaid) await s.write("data/plaid", this.plaid);
    else await s.remove("data/plaid");
  }

  // ---- manual accounts ------------------------------------------------------------------
  /** A new TSP entry with balances remembers today's index-fund prices, so it can move with them. */
  async #stampTsp(spec: ManualSpec): Promise<ManualSpec> {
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
        return spec; // no prices right now: the balance stays as entered
      }
    }
    const proxyPrices = Object.fromEntries(tickers.filter((t) => book[t]).map((t) => [t, book[t].price]));
    return { ...spec, history: spec.history.map((x) => (x === e ? { ...x, proxyPrices } : x)) };
  }

  async addManual(input: { name: string; institution?: string; taxBucket?: TaxBucket; spec: ManualSpec }) {
    input = { ...input, spec: await this.#stampTsp(input.spec) };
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
    if (change.spec) change = { ...change, spec: await this.#stampTsp(change.spec) };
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

  async sync() {
    const s = this.plaid;
    if (!s?.items.length || this.syncing) return;
    this.syncing = true;
    try {
      const r = await syncAll(plaidCall(s), s.items, this.stored, today());
      this.stored = [...this.stored.filter((a) => a.source !== "plaid"), ...r.accounts];
      this.plaid = { ...s, items: r.items };
      await Promise.all([this.#savePlaid(), this.#saveAccounts()]);
      this.#problem("sync", r.errors.length ? r.errors.map((e) => `${e.institution || "A connection"}: ${e.message}`).join(" ") : null);
    } finally {
      this.syncing = false;
    }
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
