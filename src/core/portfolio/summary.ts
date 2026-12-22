// Totals for the dashboard: net worth, cash equivalents, allocation by class, by account and by
// holding (merged across accounts), plus everything that needs the user's attention.

import { type Classified, classify, effectiveSecurity, type Rules } from "./classify";
import { staleness } from "./manual";
import {
  type Account,
  ASSET_CLASSES,
  type AssetClass,
  isLiability,
  type Mix,
  normalizeTicker,
  type Position,
  type TaxBucket,
} from "./types";

export interface HoldingRow {
  /** Merge key: ticker, or the name for things without one. */
  key: string;
  ticker?: string;
  name?: string;
  value: number;
  quantity?: number;
  /** Total cost basis, when every position merged into this row has one. */
  costBasis?: number;
  mix: Mix;
  how: Classified["how"];
  note?: string;
  illiquid: boolean;
  /** Where it's held. */
  accounts: { id: string; name: string; value: number }[];
  /** A position to edit the classification from (the first one seen). */
  sample: { accountId: string; position: Position };
}

export interface AccountRow {
  account: Account;
  value: number;
  owed: number;
}

export type ReviewReason = "unclassified" | "unpriced" | "stale" | "no-holdings";
export interface ReviewItem {
  reason: ReviewReason;
  accountId: string;
  accountName: string;
  /** Holding the item is about, if any. */
  key?: string;
  label: string;
  value?: number;
  detail?: string;
}

export interface Summary {
  assets: number;
  liabilities: number;
  netWorth: number;
  /** Cash & equivalents in dollars (same as byClass.cash). */
  cash: number;
  /** Illiquid value counted in assets (private stock, home). */
  illiquid: number;
  byClass: Record<AssetClass, number>;
  byTax: Record<TaxBucket, number>;
  accounts: AccountRow[];
  holdings: HoldingRow[];
  review: ReviewItem[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** A linked investment account that came through as one total, without holdings. */
export const isBalanceOnly = (a: Account) =>
  a.type === "investment" && a.source === "plaid" && a.positions.length === 1 && a.positions[0].id === "balance";

/** What makes two positions the same holding: ticker, else Plaid's security id, else the name. */
export function securityKey(p: Position, rules: Rules): string {
  const sec = effectiveSecurity(p.security, rules);
  return normalizeTicker(sec.ticker) ?? (sec.plaidSecurityId ? `id:${sec.plaidSecurityId}` : `name:${(sec.name ?? p.id).toLowerCase()}`);
}

export function summarize(accounts: readonly (Account & { unpriced?: string[] })[], rules: Rules, on: string): Summary {
  const byClass = Object.fromEntries(ASSET_CLASSES.map((c) => [c, 0])) as Record<AssetClass, number>;
  const byTax: Record<TaxBucket, number> = { cash: 0, brokerage: 0, traditional: 0, roth: 0, hsa: 0, none: 0 };
  const merged = new Map<string, HoldingRow>();
  const review: ReviewItem[] = [];
  const rows: AccountRow[] = [];
  let assets = 0;
  let liabilities = 0;
  let illiquid = 0;

  for (const a of accounts) {
    const value = a.positions.reduce((s, p) => s + p.value, 0);
    const owed = isLiability(a) ? (a.owed ?? 0) : 0;
    rows.push({ account: a, value: round2(value), owed: round2(owed) });
    if (a.manual) {
      const st = staleness(a.manual, on);
      if (st.stale)
        review.push({
          reason: "stale",
          accountId: a.id,
          accountName: a.name,
          label: `${a.name} was last updated ${st.days} days ago`,
          detail: "Add a new value so your totals stay accurate.",
        });
    }
    for (const u of a.unpriced ?? [])
      review.push({
        reason: "unpriced",
        accountId: a.id,
        accountName: a.name,
        key: u,
        label: `No live price for ${u}`,
        detail: "Using the last price you entered, or zero if none.",
      });
    if (a.excluded) continue;
    if (isLiability(a)) {
      liabilities += owed;
      continue;
    }
    assets += value;

    for (const p of a.positions) {
      const c = classify(p, rules);
      for (const [k, w] of Object.entries(c.mix)) byClass[k as AssetClass] += p.value * (w ?? 0);
      byTax[p.taxBucket ?? a.taxBucket] += p.value;
      if (p.illiquid) illiquid += p.value;

      const sec = effectiveSecurity(p.security, rules);
      const ticker = normalizeTicker(sec.ticker);
      const key = securityKey(p, rules);
      let h = merged.get(key);
      if (!h) {
        h = {
          key,
          ticker,
          name: sec.name,
          value: 0,
          quantity: p.quantity === undefined ? undefined : 0,
          costBasis: p.costBasis === undefined ? undefined : 0,
          mix: c.mix,
          how: c.how,
          note: c.note,
          illiquid: !!p.illiquid,
          accounts: [],
          sample: { accountId: a.id, position: p },
        };
        merged.set(key, h);
      }
      h.value += p.value;
      if (h.quantity !== undefined) h.quantity = p.quantity === undefined ? undefined : h.quantity + p.quantity;
      if (h.costBasis !== undefined) h.costBasis = p.costBasis === undefined ? undefined : h.costBasis + p.costBasis;
      h.name ??= sec.name;
      const same = h.accounts.find((x) => x.id === a.id); // e.g. a TSP fund's Roth and traditional parts
      if (same) same.value += p.value;
      else h.accounts.push({ id: a.id, name: a.name, value: p.value });
    }
    // An empty account (an old 401(k) after a rollover) has no holdings to miss. A balance the
    // institution didn't send also reads as 0, so that one is still flagged.
    if (isBalanceOnly(a) && (round2(value) !== 0 || a.plaid?.balanceMissing))
      review.push({
        reason: "no-holdings",
        accountId: a.id,
        accountName: a.name,
        label: `${a.institution} · ${a.name}: ${a.plaid?.balanceMissing ? "no balance or holdings" : "only a total balance"}`,
        value: a.plaid?.balanceMissing ? undefined : round2(value),
        detail: a.plaid?.holdingsShared
          ? "Holdings usually arrive within a few minutes of linking. Use Refresh to check again."
          : "This connection shares balances but not holdings. Add holdings access (it doesn't use up a connection), or set what the balance is invested in.",
      });
  }

  const holdings = [...merged.values()]
    .map((h) => ({
      ...h,
      value: round2(h.value),
      ...(h.costBasis !== undefined ? { costBasis: round2(h.costBasis) } : {}),
      accounts: h.accounts.sort((x, y) => y.value - x.value),
    }))
    .sort((x, y) => y.value - x.value);
  for (const h of holdings) {
    if (h.how === "unknown" && !h.key.startsWith("id:balance-"))
      review.push({
        reason: "unclassified",
        accountId: h.sample.accountId,
        accountName: h.accounts[0]?.name ?? "",
        key: h.key,
        label: `${h.ticker ?? h.name ?? "A holding"} isn't classified`,
        value: h.value,
        detail: "It counts as Other until you choose a class.",
      });
  }

  for (const k of ASSET_CLASSES) byClass[k] = round2(byClass[k]);
  return {
    assets: round2(assets),
    liabilities: round2(liabilities),
    netWorth: round2(assets - liabilities),
    cash: byClass.cash,
    illiquid: round2(illiquid),
    byClass,
    byTax,
    accounts: rows.sort((x, y) => y.value + y.owed - (x.value + x.owed)),
    holdings,
    review,
  };
}
