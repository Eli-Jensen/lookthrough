// Look-through: what your stocks add up to by sector and by company, counting the stocks
// inside your funds (from their SEC reports) alongside the ones you hold directly.

import { classify, effectiveSecurity, type Rules } from "../portfolio/classify";
import { TSP_FUND_IDS, tspPriceKey, tspProxies } from "../portfolio/manual";
import { type Account, displayTicker, isLiability, normalizeTicker, type Position } from "../portfolio/types";
import type { FundLook, FundsDoc } from "./funds";
import { normalizeName, plaidSector, SECTORS, type Sector, stockSector } from "./sectors";

export interface CompanyRow {
  key: string;
  name: string;
  ticker?: string;
  sector: Sector;
  industry?: string;
  value: number;
  /** Held directly. */
  direct: number;
  /** Held through each fund, named as you hold it ("VTI", "TSP C Fund") → dollars. */
  funds: Record<string, number>;
}

export interface LookThrough {
  /** Dollars in stocks, direct and inside funds. */
  stocks: number;
  bySector: Record<Sector, number>;
  /** Largest company exposures (funds list their largest 100 positions). */
  companies: CompanyRow[];
  /** Funds holding stocks that haven't been looked through: ticker → dollars of stock. */
  missing: Record<string, number>;
  /** Private company stock, not part of the sector view. */
  privateValue: number;
  /** Oldest fund report used. */
  oldestReport?: string;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The funds behind a position: itself, or a TSP fund's index-fund stand-ins. */
export function fundsFor(ticker: string | undefined, doc: FundsDoc | null): [string, number, FundLook][] | null {
  if (!ticker || !doc) return null;
  if (doc.funds[ticker]) return [[ticker, 1, doc.funds[ticker]]];
  const tsp = TSP_FUND_IDS.find((f) => tspPriceKey(f) === ticker);
  if (tsp) {
    const parts = Object.entries(tspProxies(tsp));
    if (parts.length && parts.every(([t]) => doc.funds[t])) return parts.map(([t, w]) => [t, w, doc.funds[t]]);
  }
  return null;
}

export function isSingleStock(p: Position): boolean {
  const t = p.security.plaidType;
  if (t) return t === "equity";
  return p.security.quoteType === "equity";
}

export function lookThrough(accounts: readonly Account[], rules: Rules, doc: FundsDoc | null, topN = 25): LookThrough {
  const bySector = Object.fromEntries(SECTORS.map((s) => [s, 0])) as Record<Sector, number>;
  const companies = new Map<string, CompanyRow>();
  const missing: Record<string, number> = {};
  let privateValue = 0;
  let oldest: string | undefined;

  const company = (key: string, name: string, ticker: string | undefined, sector: Sector, industry?: string) => {
    let c = companies.get(key);
    if (!c) {
      c = { key, name, ticker, sector, ...(industry ? { industry } : {}), value: 0, direct: 0, funds: {} };
      companies.set(key, c);
    }
    // The first source may not have known it (a stock you hold directly, synced before Plaid sectors).
    if (c.sector === "unknown") c.sector = sector;
    if (!c.industry && industry) c.industry = industry;
    return c;
  };

  for (const a of accounts) {
    if (a.excluded || isLiability(a)) continue;
    for (const p of a.positions) {
      if (!p.value) continue;
      const { mix } = classify(p, rules);
      if (mix.private) privateValue += p.value * mix.private;
      const stockShare = (mix.us_stocks ?? 0) + (mix.intl_stocks ?? 0);
      const sec = effectiveSecurity(p.security, rules);
      const ticker = normalizeTicker(sec.ticker);

      const funds = fundsFor(ticker, doc);
      if (funds) {
        // Name the fund as you hold it ("TSP C Fund", not its stand-in).
        const via = displayTicker(ticker) ?? ticker!;
        for (const [, w, f] of funds) {
          const dollars = p.value * w;
          if (!oldest || f.asOf < oldest) oldest = f.asOf;
          for (const [s, share] of Object.entries(f.sectors)) bySector[s as Sector] += dollars * f.mix.stocks * (share ?? 0);
          for (const h of f.top) {
            const c = company(h.t ?? `name:${normalizeName(h.n)}`, h.n, h.t, h.s, h.i);
            c.value += dollars * h.w;
            c.funds[via] = (c.funds[via] ?? 0) + dollars * h.w;
          }
        }
        continue;
      }
      if (stockShare <= 0) continue;
      const dollars = p.value * stockShare;
      if (isSingleStock(p)) {
        // Same classification as the funds that hold it, so a company has one sector; else Plaid's.
        const known = ticker ? doc?.stocks?.[ticker] : undefined;
        const s = stockSector(ticker, known?.s ?? plaidSector(p.security.plaidSector));
        bySector[s] += dollars;
        const industry = p.security.plaidIndustry ?? known?.i;
        const c = company(ticker ?? `name:${normalizeName(sec.name ?? p.id)}`, sec.name ?? ticker ?? "Stock", ticker, s, industry);
        // Plaid's industry names read better than the SEC's; prefer them for stocks you hold.
        if (p.security.plaidIndustry) c.industry = p.security.plaidIndustry;
        c.value += dollars;
        c.direct += dollars;
      } else {
        bySector.unknown += dollars;
        const k = ticker ?? sec.name ?? "Fund";
        missing[k] = (missing[k] ?? 0) + dollars;
      }
    }
  }

  for (const s of SECTORS) bySector[s] = r2(bySector[s]);
  const stocks = r2(SECTORS.reduce((t, s) => t + bySector[s], 0));
  const top = [...companies.values()]
    .map((c) => ({
      ...c,
      value: r2(c.value),
      direct: r2(c.direct),
      funds: Object.fromEntries(Object.entries(c.funds).map(([k, v]) => [k, r2(v)])),
    }))
    .sort((x, y) => y.value - x.value)
    .slice(0, topN);
  for (const k of Object.keys(missing)) missing[k] = r2(missing[k]);
  return { stocks, bySector, companies: top, missing, privateValue: r2(privateValue), ...(oldest ? { oldestReport: oldest } : {}) };
}
