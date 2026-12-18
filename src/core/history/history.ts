// Net-worth history: one small point per day, kept in a single encrypted document.
//
// A point is recorded whenever the user has the app open. Days in between are estimated from
// public closing prices applied to the holdings the user had at their last visit (we never
// knew their holdings on those days, so the points are marked `est`). Older history thins out:
// daily for a year, weekly for five, monthly after that.

import { SECTORS, type Sector } from "../lookthrough/sectors";
import type { Summary } from "../portfolio/summary";
import { type Account, ASSET_CLASSES, type AssetClass, normalizeTicker, type PriceBook } from "../portfolio/types";

export interface Point {
  /** YYYY-MM-DD */
  d: string;
  /** Net worth, assets, liabilities (owed, positive). */
  nw: number;
  a: number;
  l: number;
  /** Dollars per asset class (zeros left out). */
  c: Partial<Record<AssetClass, number>>;
  /** Estimated from prices, not seen by the user that day. */
  est?: true;
  /** Dollars of stock per sector, direct and inside funds (zeros left out). Since 2026-12. */
  s?: Partial<Record<Sector, number>>;
}

export interface HistoryDoc {
  v: 1;
  points: Point[];
}

/** Closing prices, oldest first. */
export type Series = [string, number][];

export const emptyHistory = (): HistoryDoc => ({ v: 1, points: [] });

const r0 = (n: number) => Math.round(n);

export function pointFrom(
  s: Pick<Summary, "netWorth" | "assets" | "liabilities" | "byClass">,
  d: string,
  est = false,
  sectors?: Partial<Record<Sector, number>>,
): Point {
  const c: Partial<Record<AssetClass, number>> = {};
  for (const k of ASSET_CLASSES) {
    const v = r0(s.byClass[k] ?? 0);
    if (v) c[k] = v;
  }
  let sec: Partial<Record<Sector, number>> | undefined;
  if (sectors) {
    sec = {};
    for (const k of SECTORS) {
      const v = r0(sectors[k] ?? 0);
      if (v) sec[k] = v;
    }
  }
  return {
    d,
    nw: r0(s.netWorth),
    a: r0(s.assets),
    l: r0(s.liabilities),
    c,
    ...(est ? { est: true as const } : {}),
    ...(sec ? { s: sec } : {}),
  };
}

/** Same numbers (to the dollar)? Used to skip writes that change nothing. */
export function samePoint(x: Point | undefined, y: Point): boolean {
  if (!x || x.d !== y.d || x.nw !== y.nw || x.a !== y.a || x.l !== y.l || !!x.est !== !!y.est) return false;
  return (
    ASSET_CLASSES.every((k) => (x.c[k] ?? 0) === (y.c[k] ?? 0)) &&
    SECTORS.every((k) => (x.s?.[k] ?? 0) === (y.s?.[k] ?? 0)) &&
    !!x.s === !!y.s
  );
}

/** Insert or replace the point for its day; keeps the list sorted. A real point beats an estimate. */
export function upsert(points: readonly Point[], p: Point): Point[] {
  const i = points.findIndex((x) => x.d === p.d);
  if (i >= 0 && p.est && !points[i].est) return [...points];
  const rest = points.filter((x) => x.d !== p.d);
  return [...rest, p].sort((a, b) => a.d.localeCompare(b.d));
}

/** Last close on or before day `d`. */
export function closeOn(series: Series | undefined, d: string): number | undefined {
  if (!series?.length) return undefined;
  let lo = 0;
  let hi = series.length - 1;
  if (series[0][0] > d) return undefined;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (series[mid][0] <= d) lo = mid;
    else hi = mid - 1;
  }
  return series[lo][1];
}

/** Trading days (any series has a close) strictly between `after` and `before`. */
export function gapDays(history: Record<string, Series>, after: string, before: string): string[] {
  const days = new Set<string>();
  for (const s of Object.values(history)) for (const [d] of s) if (d > after && d < before) days.add(d);
  return [...days].sort();
}

/** A price book for day `d`: closes from history where we have them, else the current price. */
export function bookAt(base: PriceBook, history: Record<string, Series>, d: string): PriceBook {
  const out: PriceBook = { ...base };
  for (const [t, s] of Object.entries(history)) {
    const c = closeOn(s, d);
    if (c !== undefined) out[t] = { ...base[t], price: c, asOf: d, source: base[t]?.source ?? "history" };
  }
  return out;
}

/**
 * Linked (Plaid) positions on day `d`: each value moves with its ticker's close relative to
 * the day it was last valued (`from`). Positions without a ticker or history stay as they are.
 * Manual accounts are left alone; they're re-priced from the day's book instead.
 */
export function repriceLinked(accounts: readonly Account[], history: Record<string, Series>, from: string, d: string): Account[] {
  return accounts.map((a) => {
    if (a.source !== "plaid") return a;
    let changed = false;
    const positions = a.positions.map((p) => {
      const t = normalizeTicker(p.security.ticker);
      const s = t ? history[t] : undefined;
      const then = closeOn(s, from);
      const now = closeOn(s, d);
      if (!then || !now) return p;
      changed = true;
      return { ...p, value: Math.round(p.value * (now / then) * 100) / 100 };
    });
    return changed ? { ...a, positions } : a;
  });
}

const DAY = 86_400_000;
const isoWeek = (d: string) => {
  const t = Date.parse(`${d}T00:00:00Z`);
  const day = (new Date(t).getUTCDay() + 6) % 7; // Monday = 0
  return new Date(t - day * DAY).toISOString().slice(0, 10);
};

/** Daily for the last year, then the last point of each week, then of each month after 5 years. */
export function compact(points: readonly Point[], today: string): Point[] {
  const t = Date.parse(`${today}T00:00:00Z`);
  const yearAgo = new Date(t - 365 * DAY).toISOString().slice(0, 10);
  const fiveYearsAgo = new Date(t - 5 * 365 * DAY).toISOString().slice(0, 10);
  const bucket = (d: string) => (d >= yearAgo ? d : d >= fiveYearsAgo ? `w${isoWeek(d)}` : `m${d.slice(0, 7)}`);
  const last = new Map<string, Point>();
  for (const p of [...points].sort((a, b) => a.d.localeCompare(b.d))) last.set(bucket(p.d), p);
  return [...last.values()];
}

/** Tickers worth fetching history for: priced holdings and the index funds TSP balances follow. */
export function historySymbols(wanted: readonly string[]): string[] {
  return [...new Set(wanted.filter((t) => !t.startsWith("TSP:") && /^[A-Z0-9.^-]{1,20}$/.test(t)))];
}
