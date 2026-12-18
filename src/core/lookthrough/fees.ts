// What your funds charge: each fund's yearly expense ratio times what you hold of it. Funds take
// this out of their price a little each day; it never shows up as a line on a statement.

import { effectiveSecurity, type Rules } from "../portfolio/classify";
import { securityKey } from "../portfolio/summary";
import { type Account, displayTicker, isLiability, normalizeTicker, type Position } from "../portfolio/types";
import type { FundsDoc } from "./funds";

/** TSP funds aren't SEC-registered. 2025 totals after forfeitures; the board's own 2026 review puts
 *  the administrative part, the same for every fund, at 0.034%. L Funds hold the five core funds. */
const TSP_FEES: Record<string, number> = { G: 0.00037, F: 0.00037, C: 0.00036, S: 0.00051, I: 0.00038 };
const TSP_L_FEE = 0.00038;

export interface FeeRow {
  key: string;
  /** Ticker or name, as you know it. */
  label: string;
  name?: string;
  value: number;
  /** Yearly, 0.0003 = 0.03%. */
  ratio: number;
  /** Dollars a year at today's value. */
  cost: number;
}
export interface FeeReport {
  /** Most expensive in dollars first. */
  rows: FeeRow[];
  /** Dollars a year across them. */
  cost: number;
  /** Dollars in funds whose fee is known. */
  value: number;
  /** cost / value */
  ratio: number;
  /** Funds with no fee on file. */
  unknown: { key: string; label: string; value: number }[];
}

export function expenseRatio(ticker: string | undefined, doc: FundsDoc | null): number | undefined {
  if (!ticker) return undefined;
  if (ticker.startsWith("TSP:")) return TSP_FEES[ticker.slice(4)] ?? TSP_L_FEE;
  return doc?.fees?.[ticker];
}

const FUND_TYPES = new Set(["etf", "mutual fund"]);
const FUND_QUOTES = new Set(["etf", "fund", "moneymarket"]);
/** Plaid's word first; a stock that shares a ticker with a fund isn't one. */
function kindOf(p: Position): "fund" | "other" | "unsure" {
  const t = p.security.plaidType;
  if (t && FUND_TYPES.has(t)) return "fund";
  if (t === "equity" || t === "cryptocurrency" || t === "derivative" || t === "fixed income") return "other";
  const q = p.security.quoteType;
  if (q) return FUND_QUOTES.has(q) ? "fund" : "other";
  return "unsure";
}

export function feeReport(accounts: readonly Account[], rules: Rules, doc: FundsDoc | null): FeeReport {
  const rows = new Map<string, FeeRow>();
  const unknown = new Map<string, FeeReport["unknown"][number]>();
  for (const a of accounts) {
    if (a.excluded || isLiability(a)) continue;
    for (const p of a.positions) {
      if (!(p.value > 0)) continue;
      const sec = effectiveSecurity(p.security, rules);
      const ticker = normalizeTicker(sec.ticker);
      const kind = kindOf(p);
      if (kind === "other") continue;
      const ratio = expenseRatio(ticker, doc);
      const key = securityKey(p, rules);
      const label = displayTicker(ticker) ?? sec.name ?? "Fund";
      if (ratio === undefined) {
        if (kind !== "fund") continue;
        const u = unknown.get(key);
        if (u) u.value += p.value;
        else unknown.set(key, { key, label, value: p.value });
        continue;
      }
      const r = rows.get(key) ?? { key, label, name: sec.name, value: 0, ratio, cost: 0 };
      r.value += p.value;
      r.cost = r.value * ratio;
      rows.set(key, r);
    }
  }
  const list = [...rows.values()].sort((x, y) => y.cost - x.cost || y.value - x.value);
  const cost = list.reduce((s, r) => s + r.cost, 0);
  const value = list.reduce((s, r) => s + r.value, 0);
  return { rows: list, cost, value, ratio: value > 0 ? cost / value : 0, unknown: [...unknown.values()].sort((x, y) => y.value - x.value) };
}
