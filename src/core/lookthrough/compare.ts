// How your portfolio differs from buying one broad index fund and holding it.

import { classify, emptyRules } from "../portfolio/classify";
import type { Summary } from "../portfolio/summary";
import { ASSET_CLASSES, type AssetClass } from "../portfolio/types";
import type { LookThrough } from "./exposure";
import type { FundLook } from "./funds";
import { normalizeName, SECTORS, type Sector } from "./sectors";

/** Common "buy one fund and hold it" suggestions, in the order offered. */
export const BENCHMARKS = [
  { ticker: "VT", label: "Whole world" },
  { ticker: "VTI", label: "US market" },
  { ticker: "FZROX", label: "US market, no fee" },
] as const;
export type Benchmark = (typeof BENCHMARKS)[number]["ticker"];

/** Shares are 0–1; diff is yours minus the fund's. */
export interface Diff<K> {
  key: K;
  mine: number;
  theirs: number;
  diff: number;
}
export interface CompanyDiff extends Diff<string> {
  name: string;
  ticker?: string;
}

export interface Comparison {
  /** Shares of all your assets, against the fund's split. */
  classes: Diff<AssetClass>[];
  /** Shares of stocks only. Largest of yours first, "unknown" last. */
  sectors: Diff<Sector>[];
  /** Companies whose share of stocks differs most. */
  companies: CompanyDiff[];
  /** Share of your stock money that would have to change sector to match the fund (0–1), judged
   *  on the classified part of each, so a fund's unclassified companies don't read as a difference. */
  moved: number;
}

const diff = <K>(key: K, mine: number, theirs: number): Diff<K> => ({ key, mine, theirs, diff: mine - theirs });
const shown = (d: Diff<unknown>) => d.mine >= 0.0005 || d.theirs >= 0.0005;

/** `look` must list every company (topN = Infinity), or small holdings read as zero. */
export function compare(s: Pick<Summary, "assets" | "byClass">, look: LookThrough, ticker: string, fund: FundLook, topN = 8): Comparison {
  const of = (part: number, whole: number) => (whole > 0 ? part / whole : 0);
  const mix = classify({ id: ticker, security: { ticker }, value: 1 }, emptyRules()).mix;
  const classes = ASSET_CLASSES.map((c) => diff(c, of(s.byClass[c], s.assets), mix[c] ?? 0)).filter(shown);

  const all = SECTORS.map((x) => diff(x, of(look.bySector[x], look.stocks), fund.sectors[x] ?? 0));
  const sectors = all
    .filter(shown)
    .sort((a, b) => (a.key === "unknown" ? 1 : b.key === "unknown" ? -1 : b.mine - a.mine || b.theirs - a.theirs));

  const named = all.filter((d) => d.key !== "unknown");
  const classified = { mine: named.reduce((t, d) => t + d.mine, 0), theirs: named.reduce((t, d) => t + d.theirs, 0) };
  const moved = named.reduce((t, d) => t + Math.abs(of(d.mine, classified.mine) - of(d.theirs, classified.theirs)), 0) / 2;

  const companies = new Map<string, CompanyDiff>();
  for (const c of look.companies) companies.set(c.key, { ...diff(c.key, of(c.value, look.stocks), 0), name: c.name, ticker: c.ticker });
  for (const h of fund.top) {
    const key = h.t ?? `name:${normalizeName(h.n)}`;
    const theirs = of(h.w, fund.mix.stocks);
    const c = companies.get(key);
    companies.set(key, { ...diff(key, c?.mine ?? 0, theirs), name: c?.name ?? h.n, ticker: c?.ticker ?? h.t });
  }
  return {
    classes,
    sectors,
    companies: [...companies.values()]
      .filter((c) => Math.abs(c.diff) >= 0.0005)
      .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))
      .slice(0, topN),
    moved: classified.mine > 0 && classified.theirs > 0 ? moved : 0,
  };
}
