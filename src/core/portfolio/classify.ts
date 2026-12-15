// Decides which asset class(es) each position belongs to. Order (first match wins):
//   1. the user's override for this security (also fixes a wrong ticker, e.g. SHLDQ → SHLD)
//   2. the user's cash-equivalent list (add/remove tickers)
//   3. what a manual template already knows (cash balance, TSP G Fund, private stock)
//   4. shipped defaults (defaults.ts)
//   5. Plaid's security type / cash-equivalent flag (ranked last: it missed T-bill ETFs)
//   6. otherwise "unknown": counted as Other and listed in the review queue.

import { DEFAULT_TICKERS, FOREIGN_STOCKS, TSP_FUNDS } from "./defaults";
import type { AssetClass, Mix, Position, Security } from "./types";
import { ASSET_CLASSES, normalizeTicker } from "./types";

export interface Override {
  /** Corrected ticker (used for prices, merging and defaults). */
  ticker?: string;
  name?: string;
  mix?: Mix;
}

export interface Rules {
  /** Keyed by overrideKey(): "p:<plaid security id>" or "t:<ticker>". */
  overrides: Record<string, Override>;
  /** The user's edits to what counts as cash & equivalents. */
  cash: { add: string[]; remove: string[] };
}

export const emptyRules = (): Rules => ({ overrides: {}, cash: { add: [], remove: [] } });

export type How = "override" | "your-cash-list" | "template" | "default" | "plaid" | "quote" | "unknown";

export interface Classified {
  mix: Mix;
  how: How;
  /** Shown in the UI next to guesses. */
  note?: string;
}

/** Overrides prefer Plaid's security id (survives a wrong ticker); manual/CSV holdings key on ticker. */
export function overrideKey(s: Security): string | undefined {
  if (s.plaidSecurityId) return `p:${s.plaidSecurityId}`;
  const t = normalizeTicker(s.ticker);
  return t ? `t:${t}` : undefined;
}

export function findOverride(s: Security, rules: Rules): Override | undefined {
  const byId = s.plaidSecurityId ? rules.overrides[`p:${s.plaidSecurityId}`] : undefined;
  if (byId) return byId;
  const t = normalizeTicker(s.ticker);
  return t ? rules.overrides[`t:${t}`] : undefined;
}

/** The security as the user sees it: ticker/name corrections applied. */
export function effectiveSecurity(s: Security, rules: Rules): Security {
  const o = findOverride(s, rules);
  if (!o || (!o.ticker && !o.name)) return s;
  return { ...s, ticker: normalizeTicker(o.ticker) ?? s.ticker, name: o.name ?? s.name };
}

export function asMix(x: AssetClass | Mix): Mix {
  return typeof x === "string" ? { [x]: 1 } : x;
}

export function validMix(m: Mix): boolean {
  let sum = 0;
  for (const [k, v] of Object.entries(m)) {
    if (!ASSET_CLASSES.includes(k as AssetClass) || typeof v !== "number" || !(v >= 0)) return false;
    sum += v;
  }
  return Math.abs(sum - 1) < 1e-6;
}

export function classify(p: Position, rules: Rules): Classified {
  const o = findOverride(p.security, rules);
  if (o?.mix && validMix(o.mix)) return { mix: o.mix, how: "override" };

  const sec = effectiveSecurity(p.security, rules);
  const t = normalizeTicker(sec.ticker);

  if (t && rules.cash.add.includes(t)) return { mix: { cash: 1 }, how: "your-cash-list" };
  const removedFromCash = !!t && rules.cash.remove.includes(t);

  if (p.fixedMix && !(removedFromCash && p.fixedMix.cash)) return { mix: p.fixedMix, how: "template" };

  if (t) {
    const tsp = TSP_FUNDS[t];
    if (tsp) return { mix: tsp, how: "default" };
    const d = DEFAULT_TICKERS[t];
    if (d && !(removedFromCash && asMix(d).cash)) return { mix: asMix(d), how: "default" };
  }

  const type = (sec.plaidType ?? "").toLowerCase();
  if (!removedFromCash && (type === "cash" || sec.plaidCashEquivalent))
    return { mix: { cash: 1 }, how: "plaid", note: "Plaid marks this as cash or a cash equivalent." };
  if (type === "cryptocurrency") return { mix: { crypto: 1 }, how: "plaid" };
  if (type === "fixed income") return { mix: { bonds: 1 }, how: "plaid", note: "Plaid lists this as fixed income." };
  if (type === "equity") {
    const foreign = !!t && FOREIGN_STOCKS.has(t);
    return {
      mix: foreign ? { intl_stocks: 1 } : { us_stocks: 1 },
      how: "plaid",
      note: foreign ? "A company based outside the US." : "Assumed to be a US company. Change it if not.",
    };
  }
  if (type === "derivative") return { mix: { other: 1 }, how: "plaid", note: "Options and other derivatives count as Other." };

  // No Plaid type (a file or a manual entry): what the price source says it is.
  if (sec.quoteType === "equity") {
    const foreign = !!t && FOREIGN_STOCKS.has(t);
    return {
      mix: foreign ? { intl_stocks: 1 } : { us_stocks: 1 },
      how: "quote",
      note: foreign ? "A company based outside the US." : "Listed as a stock; assumed to be a US company. Change it if not.",
    };
  }
  if (sec.quoteType === "moneymarket" && !removedFromCash)
    return { mix: { cash: 1 }, how: "quote", note: "Listed as a money market fund." };
  if (sec.quoteType === "crypto") return { mix: { crypto: 1 }, how: "quote" };

  return { mix: { other: 1 }, how: "unknown" };
}
