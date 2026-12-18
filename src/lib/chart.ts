// Small, dependency-free helpers for the SVG charts.

/** About `count` round tick values covering [min, max] (1, 2, 2.5, 5 × 10^n steps). */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (min === max) {
    const pad = Math.abs(min) * 0.05 || 1;
    min -= pad;
    max += pad;
  }
  const raw = (max - min) / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(Math.round(v / step) * step);
  return out;
}

export interface XY {
  x: number;
  y: number;
  est?: boolean;
}

/**
 * The line as runs of solid and dashed segments: a segment is dashed when either end is an
 * estimate, so estimated stretches read as such without breaking the line.
 */
export function segments(pts: readonly XY[]): { d: string; est: boolean }[] {
  const out: { d: string; est: boolean }[] = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const est = !!(a.est || b.est);
    const last = out.at(-1);
    if (last && last.est === est) last.d += ` L${b.x.toFixed(1)},${b.y.toFixed(1)}`;
    else out.push({ d: `M${a.x.toFixed(1)},${a.y.toFixed(1)} L${b.x.toFixed(1)},${b.y.toFixed(1)}`, est });
  }
  return out;
}

/** Index of the point nearest to x (points sorted by x). */
export function nearest(xs: readonly number[], x: number): number {
  if (!xs.length) return -1;
  let lo = 0;
  let hi = xs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 && x - xs[lo - 1] < xs[lo] - x ? lo - 1 : lo;
}

const short = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
/** $1.2M, $340K, $950 */
export const moneyShort = (n: number) => short.format(n);

/** Points within a range ending at `today` (days; 0 = everything). */
export function inRange<T extends { d: string }>(points: readonly T[], today: string, days: number): T[] {
  if (!days) return [...points];
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
  return points.filter((p) => p.d >= from);
}
