// Target mix: the share of assets the user wants in each class, and how far today's mix is
// from it. Informational only: we show the gap, never a trade.

import { ASSET_CLASSES, type AssetClass } from "./types";

export interface TargetsDoc {
  v: 1;
  /** Whole or decimal percents per class; classes left out count as 0. */
  pct: Partial<Record<AssetClass, number>>;
}

export interface DriftRow {
  c: AssetClass;
  /** Share of assets now, 0-100. */
  actual: number;
  target: number;
  /** actual - target, in percentage points. */
  diff: number;
  /** Dollars above (+) or below (-) the target share. */
  dollars: number;
}

export const targetTotal = (pct: TargetsDoc["pct"]) => Math.round(ASSET_CLASSES.reduce((s, c) => s + (pct[c] ?? 0), 0) * 100) / 100;

/** Targets must be 0-100 each and add up to 100 (to the hundredth). Returns a message, or null if fine. */
export function checkTargets(pct: TargetsDoc["pct"]): string | null {
  for (const c of ASSET_CLASSES) {
    const v = pct[c];
    if (v !== undefined && (!Number.isFinite(v) || v < 0 || v > 100)) return "Each target is a percent from 0 to 100.";
  }
  const t = targetTotal(pct);
  return t === 100 ? null : `Targets add up to ${t}%; they need to add up to 100%.`;
}

export const hasTargets = (d: TargetsDoc | null | undefined): d is TargetsDoc => !!d && targetTotal(d.pct) === 100;

/** Every class with a target or a holding, in the standard order. */
export function drift(byClass: Record<AssetClass, number>, total: number, pct: TargetsDoc["pct"]): DriftRow[] {
  return ASSET_CLASSES.filter((c) => (pct[c] ?? 0) > 0 || byClass[c] > 0.005).map((c) => {
    const actual = total > 0 ? (byClass[c] / total) * 100 : 0;
    const target = pct[c] ?? 0;
    return { c, actual, target, diff: actual - target, dollars: byClass[c] - (total * target) / 100 };
  });
}
