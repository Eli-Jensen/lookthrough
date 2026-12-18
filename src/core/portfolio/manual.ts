// Manual accounts: typed templates with a dated history. Each edit appends an entry (nothing is
// overwritten), and positions are derived from the latest entry plus live prices.

import { TSP_FUNDS } from "./defaults";
import type { Account, AccountType, Mix, Position, PriceBook, TaxBucket } from "./types";
import { normalizeTicker } from "./types";

export type TemplateId = "cash" | "investment" | "tsp" | "private" | "crypto" | "real" | "liability";

interface Dated {
  /** YYYY-MM-DD the numbers are from. */
  date: string;
  note?: string;
}

export interface CashEntry extends Dated {
  balance: number;
}

export interface ManualHolding {
  ticker?: string;
  name?: string;
  quantity?: number;
  /** Fallback price when no live price exists (e.g. from a CSV import). */
  price?: number;
  /** Fallback value when there's no quantity (e.g. a fund only shown as a balance). */
  value?: number;
  /**
   * For a dollar value entered without a quantity: the ticker's price when it was entered.
   * The value then moves with the ticker (value × live price ÷ this price).
   */
  valuePrice?: number;
}
export interface InvestmentEntry extends Dated {
  holdings: ManualHolding[];
  /** Uninvested cash in the account. */
  cash?: number;
}

export const TSP_FUND_IDS = [
  "G",
  "F",
  "C",
  "S",
  "I",
  "L Income",
  "L2030",
  "L2035",
  "L2040",
  "L2045",
  "L2050",
  "L2055",
  "L2060",
  "L2065",
  "L2070",
  "L2075",
] as const;
export type TspFund = (typeof TSP_FUND_IDS)[number];
export interface TspEntry extends Dated {
  /** Per fund: shares (preferred, tracks daily prices) or a dollar balance as of `date`. */
  funds: Partial<Record<TspFund, { shares?: number; balance?: number }>>;
  /** Share of the account that is Roth, 0–100. The rest is traditional (pre-tax). */
  rothPercent?: number;
  /** Index-fund prices when the balances were saved; balances move with them until the next update. */
  proxyPrices?: Record<string, number>;
}

// TSP's own share prices aren't reliably available to us (tsp.gov refuses automated requests),
// so dollar balances track index funds that follow the same indexes. G Fund stays flat.
const FUND_PROXY: Partial<Record<TspFund, string>> = { F: "AGG", C: "SPY", S: "VXF", I: "VXUS" };
const CLASS_PROXY: Partial<Record<string, string>> = { bonds: "AGG", us_stocks: "VTI", intl_stocks: "VXUS" };

/** Index funds a TSP fund's balance tracks, with weights. Missing weight = cash-like (flat). */
export function tspProxies(f: TspFund): Record<string, number> {
  const one = FUND_PROXY[f];
  if (one) return { [one]: 1 };
  if (f === "G") return {};
  const out: Record<string, number> = {};
  for (const [cls, w] of Object.entries(TSP_FUNDS[tspPriceKey(f)] ?? {})) {
    const t = CLASS_PROXY[cls];
    if (t && w) out[t] = (out[t] ?? 0) + w;
  }
  return out;
}

/** Growth factor since the entry for a balance, from its proxies' prices then and now. */
function proxyGrowth(f: TspFund, then: Record<string, number> | undefined, prices: PriceBook): { factor: number; moved: boolean } {
  let factor = 0;
  let total = 0;
  let moved = false;
  for (const [t, w] of Object.entries(tspProxies(f))) {
    const a = then?.[t];
    const b = prices[t]?.price;
    total += w;
    if (a && b) {
      factor += w * (b / a);
      moved = true;
    } else factor += w;
  }
  return { factor: factor + (1 - total), moved };
}

export type GrantType = "shares" | "rsu" | "iso" | "nso";
export interface Grant {
  id: string;
  type: GrantType;
  quantity: number;
  /** Options only: exercise price per share. */
  strike?: number;
  /** Vesting start (YYYY-MM-DD). */
  vestStart: string;
  /** No shares vest before this many months, then the elapsed months vest at once. */
  cliffMonths: number;
  /** Total vesting period in months; 0 means fully vested. Vests monthly after the cliff. */
  vestMonths: number;
  label?: string;
  /** Shares you own: what you paid for all of them, in total (their cost basis). */
  cost?: number;
}
export type FmvSource = "409a" | "preferred" | "tender" | "other";
export interface PrivateEntry extends Dated {
  /** Fair market value per share as the company reports it. */
  fmv: number;
  source: FmvSource;
}

export interface CryptoEntry extends Dated {
  /** Coin code, e.g. XMR, BTC. */
  coin: string;
  quantity: number;
  /** Fallback price when no live price exists. */
  price?: number;
}

export type RealKind = "home" | "vehicle" | "other";
export interface RealEntry extends Dated {
  value: number;
}

export interface LiabilityEntry extends Dated {
  balance: number;
  /** Annual interest rate, percent. */
  rate?: number;
}

export type ManualSpec =
  | { template: "cash"; history: CashEntry[] }
  | { template: "investment"; history: InvestmentEntry[] }
  | { template: "tsp"; history: TspEntry[] }
  | { template: "private"; company: string; grants: Grant[]; history: PrivateEntry[] }
  | { template: "crypto"; history: CryptoEntry[] }
  | { template: "real"; kind: RealKind; history: RealEntry[] }
  | { template: "liability"; kind: "credit" | "loan"; history: LiabilityEntry[] };

export interface TemplateInfo {
  id: TemplateId;
  label: string;
  hint: string;
  type: AccountType;
  taxBucket: TaxBucket;
  /** Nudge to update after this many days. */
  staleAfterDays: number;
}

export const TEMPLATES: Record<TemplateId, TemplateInfo> = {
  cash: {
    id: "cash",
    label: "Cash balance",
    hint: "A bank or savings balance that isn't linked.",
    type: "cash",
    taxBucket: "cash",
    staleAfterDays: 31,
  },
  investment: {
    id: "investment",
    label: "Investment account",
    hint: "Holdings by ticker and quantity, e.g. an HSA or a brokerage you don't link. Priced daily.",
    type: "investment",
    taxBucket: "brokerage",
    staleAfterDays: 92,
  },
  tsp: {
    id: "tsp",
    label: "TSP",
    hint: "Thrift Savings Plan balance per fund (G, F, C, S, I, L funds), as tsp.gov shows it.",
    type: "investment",
    taxBucket: "traditional",
    staleAfterDays: 92,
  },
  private: {
    id: "private",
    label: "Private company stock",
    hint: "Shares, options or RSUs valued at the company's fair market value (FMV).",
    type: "investment",
    taxBucket: "brokerage",
    staleAfterDays: 365,
  },
  crypto: {
    id: "crypto",
    label: "Crypto",
    hint: "Coin and quantity, e.g. Monero in your own wallet. Never a seed phrase or key.",
    type: "investment",
    taxBucket: "brokerage",
    staleAfterDays: 182,
  },
  real: {
    id: "real",
    label: "Home, car or other asset",
    hint: "Your own estimate of what it's worth.",
    type: "property",
    taxBucket: "none",
    staleAfterDays: 365,
  },
  liability: {
    id: "liability",
    label: "Loan or card balance",
    hint: "Something you owe that isn't linked.",
    type: "loan",
    taxBucket: "none",
    staleAfterDays: 31,
  },
};

const round2 = (n: number) => Math.round(n * 100) / 100;

export function latest<T extends Dated>(history: readonly T[], onOrBefore?: string): T | undefined {
  let best: T | undefined;
  for (const e of history) {
    if (onOrBefore && e.date > onOrBefore) continue;
    if (!best || e.date >= best.date) best = e;
  }
  return best;
}

/** Whole months from a to b (dates as YYYY-MM-DD); a partial month doesn't count. */
export function monthsBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  let m = (by - ay) * 12 + (bm - am);
  if (bd < ad) m--;
  return m;
}

export function vestedQuantity(g: Grant, on: string): number {
  if (g.vestMonths <= 0) return g.quantity;
  const m = monthsBetween(g.vestStart, on);
  if (m < 0 || m < g.cliffMonths) return 0;
  return Math.min(g.quantity, Math.floor((g.quantity * Math.min(m, g.vestMonths)) / g.vestMonths));
}

/** Value per share of a grant at a given FMV: options are worth the spread, never below zero. */
export function perShare(g: Grant, fmv: number): number {
  return g.type === "iso" || g.type === "nso" ? Math.max(0, fmv - (g.strike ?? 0)) : fmv;
}

export interface Materialized {
  positions: Position[];
  owed?: number;
  rate?: number;
  /** Date of the entry the numbers came from. */
  asOf: string;
  /** Private stock: value not yet vested (shown, never counted). */
  unvestedValue?: number;
  /** Tickers/codes that had no live price, so a stored fallback (or zero) was used. */
  unpriced: string[];
}

/** "TSP:G", "TSP:L2050", "TSP:LINCOME": the price proxy's and defaults' key for a fund (no spaces). */
export function tspPriceKey(f: TspFund) {
  return `TSP:${f.replace(/\s+/g, "").toUpperCase()}`;
}
export function cryptoPriceKey(coin: string) {
  return `${coin.trim().toUpperCase()}-USD`;
}

/** Positions for a manual account as of `on` (default: its latest entry), using live prices where they exist. */
export function materialize(spec: ManualSpec, prices: PriceBook, on?: string): Materialized {
  const unpriced: string[] = [];
  switch (spec.template) {
    case "cash": {
      const e = latest(spec.history, on);
      if (!e) return { positions: [], asOf: "", unpriced };
      return {
        positions: [{ id: "cash", security: { name: "Cash" }, value: round2(e.balance), fixedMix: { cash: 1 } }],
        asOf: e.date,
        unpriced,
      };
    }
    case "investment": {
      const e = latest(spec.history, on);
      if (!e) return { positions: [], asOf: "", unpriced };
      const positions: Position[] = [];
      const seen = new Map<string, number>();
      for (const h of e.holdings) {
        const ticker = normalizeTicker(h.ticker);
        const live = ticker && livePriced(ticker) ? prices[ticker] : undefined;
        const scale = quoteScale(h);
        let value: number;
        let price: number | undefined;
        let priceAsOf: string | undefined;
        if (live && h.quantity !== undefined) {
          price = live.price;
          priceAsOf = live.asOf;
          value = h.quantity * live.price * scale;
        } else if (live && h.quantity === undefined && h.value !== undefined && h.valuePrice) {
          price = live.price;
          priceAsOf = live.asOf;
          value = (h.value * live.price) / h.valuePrice;
        } else {
          if (ticker && (h.quantity !== undefined || h.valuePrice) && livePriced(ticker)) unpriced.push(ticker);
          price = h.price;
          priceAsOf = h.price !== undefined ? e.date : undefined;
          value = h.value ?? (h.quantity !== undefined && h.price !== undefined ? h.quantity * h.price : 0);
        }
        const base = `h-${(ticker ?? h.name ?? "holding").replace(/[^A-Za-z0-9]+/g, "-")}`;
        const n = seen.get(base) ?? 0;
        seen.set(base, n + 1);
        positions.push({
          id: n ? `${base}-${n + 1}` : base,
          security: { ticker, name: h.name, ...(live?.kind ? { quoteType: live.kind } : {}) },
          quantity: h.quantity,
          price,
          priceAsOf,
          value: round2(value),
        });
      }
      if (e.cash) positions.push({ id: "cash", security: { name: "Cash" }, value: round2(e.cash), fixedMix: { cash: 1 } });
      return { positions, asOf: e.date, unpriced };
    }
    case "tsp": {
      const e = latest(spec.history, on);
      if (!e) return { positions: [], asOf: "", unpriced };
      const roth = Math.min(100, Math.max(0, e.rothPercent ?? 0)) / 100;
      const positions: Position[] = [];
      for (const f of TSP_FUND_IDS) {
        const x = e.funds[f];
        if (!x) continue;
        const live = prices[tspPriceKey(f)];
        let value: number;
        let price: number | undefined;
        let priceAsOf: string | undefined;
        let estimated = false;
        if (x.shares !== undefined && live) {
          price = live.price;
          priceAsOf = live.asOf;
          value = x.shares * live.price;
        } else if (x.balance !== undefined) {
          const g = proxyGrowth(f, e.proxyPrices, prices);
          value = x.balance * g.factor;
          estimated = g.moved;
        } else {
          unpriced.push(tspPriceKey(f));
          value = 0;
        }
        const name = `TSP ${f} Fund`;
        const security = { ticker: tspPriceKey(f), name };
        const parts: [TaxBucket, number][] = [
          ["traditional", 1 - roth],
          ["roth", roth],
        ];
        for (const [bucket, share] of parts) {
          if (share <= 0) continue;
          positions.push({
            id: `tsp-${f.replace(/\s+/g, "")}${bucket === "roth" ? "-roth" : ""}`,
            security,
            quantity: x.shares !== undefined ? x.shares * share : undefined,
            price,
            priceAsOf,
            value: round2(value * share),
            taxBucket: bucket,
            ...(estimated ? { estimated: true } : {}),
          });
        }
      }
      return { positions, asOf: e.date, unpriced };
    }
    case "private": {
      const e = latest(spec.history, on);
      if (!e) return { positions: [], asOf: "", unpriced };
      const day = on ?? todayIso();
      const positions: Position[] = [];
      let unvested = 0;
      for (const g of spec.grants) {
        const vested = vestedQuantity(g, day);
        const each = perShare(g, e.fmv);
        unvested += (g.quantity - vested) * each;
        if (vested <= 0) continue;
        positions.push({
          id: `grant-${g.id}`,
          security: { name: `${spec.company} ${GRANT_LABELS[g.type]}${g.label ? ` (${g.label})` : ""}` },
          quantity: vested,
          price: each,
          priceAsOf: e.date,
          value: round2(vested * each),
          ...(g.cost !== undefined && vested === g.quantity ? { costBasis: round2(g.cost) } : {}),
          fixedMix: { private: 1 },
          illiquid: true,
        });
      }
      return { positions, asOf: e.date, unvestedValue: round2(unvested), unpriced };
    }
    case "crypto": {
      const e = latest(spec.history, on);
      if (!e) return { positions: [], asOf: "", unpriced };
      const key = cryptoPriceKey(e.coin);
      const live = prices[key];
      if (!live) unpriced.push(key);
      const price = live?.price ?? e.price;
      return {
        positions: [
          {
            id: `coin-${e.coin.toUpperCase()}`,
            security: { ticker: key, name: e.coin.toUpperCase() },
            quantity: e.quantity,
            price,
            priceAsOf: live?.asOf ?? (e.price !== undefined ? e.date : undefined),
            value: round2(e.quantity * (price ?? 0)),
            fixedMix: { crypto: 1 },
          },
        ],
        asOf: e.date,
        unpriced,
      };
    }
    case "real": {
      const e = latest(spec.history, on);
      if (!e) return { positions: [], asOf: "", unpriced };
      const mix: Mix = spec.kind === "home" ? { real_estate: 1 } : { other: 1 };
      return {
        positions: [{ id: "asset", security: { name: REAL_LABELS[spec.kind] }, value: round2(e.value), fixedMix: mix, illiquid: true }],
        asOf: e.date,
        unpriced,
      };
    }
    case "liability": {
      const e = latest(spec.history, on);
      if (!e) return { positions: [], asOf: "", unpriced };
      return { positions: [], owed: round2(e.balance), rate: e.rate, asOf: e.date, unpriced };
    }
  }
}

export const GRANT_LABELS: Record<GrantType, string> = {
  shares: "shares",
  rsu: "RSUs",
  iso: "ISOs",
  nso: "NSOs",
};
/** Tickers of dollar-value holdings in the latest investment entry that still need an entry price. */
export function unstampedValueTickers(spec: ManualSpec): string[] {
  if (spec.template !== "investment") return [];
  const e = latest(spec.history);
  if (!e) return [];
  const out = new Set<string>();
  for (const h of e.holdings) {
    const t = normalizeTicker(h.ticker);
    if (t && livePriced(t) && h.quantity === undefined && h.value !== undefined && !h.valuePrice) out.add(t);
  }
  return [...out];
}

/** A CUSIP (bonds, CDs, Treasuries) has no free live quote: its value comes from the entry. */
const CUSIP = /^[0-9]{3}[0-9A-Z]{5}[0-9]$/;
const livePriced = (ticker: string) => !CUSIP.test(ticker);

/**
 * Bonds are quoted per $100 of face value, so a file's value can be quantity × price ÷ 100.
 * When the entry's own value says so, live prices get the same scale.
 */
function quoteScale(h: { quantity?: number; price?: number; value?: number }): number {
  if (!h.quantity || !h.price || !h.value) return 1;
  const r = h.value / (h.quantity * h.price);
  return Math.abs(r - 0.01) < 0.002 ? 0.01 : 1;
}

export const REAL_LABELS: Record<RealKind, string> = { home: "Home", vehicle: "Vehicle", other: "Other asset" };

function todayIso() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

/** Refresh a manual account's derived fields (positions, owed, asOf) from its spec. */
export function applyManual(a: Account, prices: PriceBook, on?: string): Account & { unvestedValue?: number; unpriced?: string[] } {
  if (!a.manual) return a;
  const m = materialize(a.manual, prices, on);
  return {
    ...a,
    positions: m.positions,
    owed: m.owed,
    rate: m.rate ?? a.rate,
    asOf: m.asOf || a.asOf,
    unvestedValue: m.unvestedValue,
    unpriced: m.unpriced,
  };
}

/** Price keys a manual account needs (tickers, TSP funds, coins). */
export function priceKeys(spec: ManualSpec): string[] {
  const e = latest<Dated>(spec.history as Dated[]);
  if (!e) return [];
  switch (spec.template) {
    case "investment":
      return (e as InvestmentEntry).holdings.flatMap((h) => {
        const t = normalizeTicker(h.ticker);
        return t && h.quantity !== undefined && livePriced(t) ? [t] : [];
      });
    case "tsp":
      return [
        ...new Set(
          Object.entries((e as TspEntry).funds).flatMap(([f, x]) =>
            x?.shares !== undefined ? [tspPriceKey(f as TspFund)] : x?.balance !== undefined ? Object.keys(tspProxies(f as TspFund)) : [],
          ),
        ),
      ];
    case "crypto":
      return [cryptoPriceKey((e as CryptoEntry).coin)];
    default:
      return [];
  }
}

/** Days since the latest entry, and whether that's past the template's nudge point. */
export function staleness(spec: ManualSpec, on: string): { days: number; stale: boolean } {
  const e = latest<Dated>(spec.history as Dated[]);
  if (!e) return { days: 0, stale: false };
  const days = Math.round((Date.parse(on) - Date.parse(e.date)) / 86400000);
  return { days, stale: days > TEMPLATES[spec.template].staleAfterDays };
}
