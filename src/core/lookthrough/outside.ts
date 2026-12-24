// Everything you own that isn't in the S&P 500, company by company: stocks you hold directly
// plus your share of every company inside your funds.

import { classify, effectiveSecurity, type Rules } from "../portfolio/classify";
import { type Account, displayTicker, isLiability, normalizeTicker } from "../portfolio/types";
import { fundsFor, isSingleStock } from "./exposure";
import type { FundsDoc } from "./funds";
import { nameKey, plaidSector, type Sector, stockSector } from "./sectors";

export interface OutsideRow {
  key: string;
  name: string;
  ticker?: string;
  sector: Sector;
  value: number;
  /** Held directly. */
  direct: number;
  /** Held through each fund, named as you hold it → dollars. */
  funds: Record<string, number>;
}

export interface OutsideFund {
  /** The fund, named as you hold it. */
  via: string;
  /** What you hold in it. */
  value: number;
  outside: number;
  /** How many of its companies aren't in the index. */
  companies: number;
}

export interface Outside {
  /** Largest first. */
  rows: OutsideRow[];
  total: number;
  direct: number;
  throughFunds: number;
  /** Funds you own that were looked through, most dollars outside first. */
  byFund: OutsideFund[];
  /** Dollars in companies that have stopped trading since the funds' reports; not in the total. */
  gone: number;
  /** Stock funds with no list on file → dollars that couldn't be checked. */
  unchecked: Record<string, number>;
  oldestReport?: string;
}

type Ready = FundsDoc & Required<Pick<FundsDoc, "held" | "names" | "sp500">>;
export const canList = (doc: FundsDoc | null): doc is Ready => !!(doc?.held && doc.names && doc.sp500?.tickers.length);

export function outsideIndex(accounts: readonly Account[], rules: Rules, doc: Ready): Outside {
  const index = new Set(doc.sp500.tickers);
  const gone = new Set(doc.gone);
  // Each fund's companies outside the index.
  const inside = new Map<string, [string, number][]>();
  for (const key of Object.keys(doc.names)) {
    if (index.has(key)) continue;
    for (const [fund, w] of Object.entries(doc.held[key] ?? {})) {
      const list = inside.get(fund) ?? [];
      list.push([key, w]);
      inside.set(fund, list);
    }
  }
  // `held` repeats a company for each share class with the same shares; a direct holding of
  // another class joins the company's row.
  const rowKey = (ticker: string | undefined, name: string | undefined) => {
    if (ticker && ticker in doc.names) return ticker;
    const byName = name ? `~${nameKey(name)}` : undefined;
    if (byName && byName in doc.names) return byName;
    return ticker ?? byName ?? "~";
  };

  const rows = new Map<string, OutsideRow>();
  const byFund = new Map<string, OutsideFund & { keys: Set<string> }>();
  const unchecked: Record<string, number> = {};
  let goneValue = 0;
  let oldest: string | undefined;

  for (const a of accounts) {
    if (a.excluded || isLiability(a)) continue;
    for (const p of a.positions) {
      if (!p.value) continue;
      const sec = effectiveSecurity(p.security, rules);
      const ticker = normalizeTicker(sec.ticker);
      const funds = fundsFor(ticker, doc);
      if (funds) {
        const via = displayTicker(ticker) ?? ticker!;
        if (!funds.some(([, , f]) => f.mix.stocks > 0)) continue;
        const sum = byFund.get(via) ?? { via, value: 0, outside: 0, companies: 0, keys: new Set<string>() };
        byFund.set(via, sum);
        sum.value += p.value;
        for (const [fund, share, look] of funds) {
          if (look.mix.stocks > 0 && (!oldest || look.asOf < oldest)) oldest = look.asOf;
          for (const [key, w] of inside.get(fund) ?? []) {
            const dollars = p.value * share * w;
            if (gone.has(key)) {
              goneValue += dollars;
              continue;
            }
            const t = key.startsWith("~") ? undefined : key;
            let row = rows.get(key);
            if (!row) {
              row = {
                key,
                name: doc.names[key],
                ticker: t,
                sector: stockSector(t, (t ? doc.stocks?.[t]?.s : undefined) ?? "unknown"),
                value: 0,
                direct: 0,
                funds: {},
              };
              rows.set(key, row);
            }
            row.value += dollars;
            row.funds[via] = (row.funds[via] ?? 0) + dollars;
            sum.outside += dollars;
            sum.keys.add(key);
          }
        }
        continue;
      }
      const { mix } = classify(p, rules);
      const dollars = p.value * ((mix.us_stocks ?? 0) + (mix.intl_stocks ?? 0));
      if (dollars <= 0) continue;
      if (!isSingleStock(p)) {
        const k = ticker ?? sec.name ?? "Fund";
        unchecked[k] = (unchecked[k] ?? 0) + dollars;
        continue;
      }
      if (ticker && index.has(ticker)) continue;
      const key = rowKey(ticker, sec.name);
      const sector = stockSector(ticker, (ticker ? doc.stocks?.[ticker]?.s : undefined) ?? plaidSector(p.security.plaidSector));
      const row = rows.get(key) ?? { key, name: sec.name ?? ticker ?? "Stock", ticker, sector, value: 0, direct: 0, funds: {} };
      rows.set(key, row);
      row.ticker ??= ticker;
      if (row.sector === "unknown") row.sector = sector;
      row.value += dollars;
      row.direct += dollars;
    }
  }

  const list = [...rows.values()].sort((x, y) => y.value - x.value);
  const direct = list.reduce((t, r) => t + r.direct, 0);
  const total = list.reduce((t, r) => t + r.value, 0);
  return {
    rows: list,
    total,
    direct,
    throughFunds: total - direct,
    byFund: [...byFund.values()].map(({ keys, ...f }) => ({ ...f, companies: keys.size })).sort((x, y) => y.outside - x.outside),
    gone: goneValue,
    unchecked,
    ...(oldest ? { oldestReport: oldest } : {}),
  };
}

const cell = (s: string) => (/[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
/** Names come from fund reports; a leading = + - or @ would run as a formula in a spreadsheet. */
const text = (s: string) => cell(/^[=+\-@\t]/.test(s) ? `'${s}` : s);

/** The whole list for a spreadsheet, with a column per fund. */
export function outsideCsv(o: Outside, assets: number): string {
  const funds = o.byFund.filter((f) => f.outside > 0).map((f) => f.via);
  const usd = (n: number) => (n ? n.toFixed(2) : "0");
  const share = (n: number) => (assets ? ((n / assets) * 100).toFixed(4) : "");
  return [
    ["Ticker", "Company", "Total $", "% of assets", "Held directly $", ...funds.map((f) => `Through ${f} $`)].map(text).join(","),
    ...o.rows.map((r) =>
      [text(r.ticker ?? ""), text(r.name), usd(r.value), share(r.value), usd(r.direct), ...funds.map((f) => usd(r.funds[f] ?? 0))].join(
        ",",
      ),
    ),
    ["", "Total", usd(o.total), share(o.total), usd(o.direct), ...funds.map((v) => usd(o.byFund.find((f) => f.via === v)!.outside))].join(
      ",",
    ),
  ].join("\n");
}
