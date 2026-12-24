// Stocks you hold directly, next to the funds that also hold them: which ones you'd have no
// stake in if you only owned the S&P 500, or only the funds you have.

import { classify, effectiveSecurity, type Rules } from "../portfolio/classify";
import { type Account, displayTicker, isLiability, normalizeTicker } from "../portfolio/types";
import { fundsFor, isSingleStock } from "./exposure";
import type { FundsDoc } from "./funds";
import { nameKey, plaidSector, type Sector, stockSector } from "./sectors";

/** Which funds count as already covering a stock. */
export const AGAINST = [
  { id: "mine", label: "S&P 500 or a fund I own" },
  { id: "sp500", label: "S&P 500 only" },
  { id: "all", label: "Any fund on file" },
] as const;
export type Against = (typeof AGAINST)[number]["id"];

/** Funds that track the S&P 500; the first one on file stands for the index. */
const SP500 = ["SPY", "IVV", "VOO"];

export interface DirectStock {
  key: string;
  name: string;
  ticker?: string;
  sector: Sector;
  value: number;
  sp500: boolean;
  /** Funds you own that hold it, named as you hold them → your dollars in it through each. */
  mine: Record<string, number>;
  /** Those dollars added up. */
  through: number;
  /** Every fund on file that holds it. */
  holders: string[];
}

export interface Apart {
  /** Largest first. */
  stocks: DirectStock[];
  /** Dollars in all of them. */
  total: number;
  /** Stock funds you own with no list on file, so a stock inside them can't be spotted. */
  unchecked: string[];
  /** Oldest report among the funds on file that hold stocks. */
  oldestReport?: string;
}

export const canCompare = (doc: FundsDoc | null): doc is FundsDoc => !!doc?.held && SP500.some((t) => doc.funds[t]);

export function isCovered(s: DirectStock, by: Against): boolean {
  if (by === "sp500") return s.sp500;
  if (by === "all") return s.holders.length > 0;
  return s.sp500 || Object.keys(s.mine).length > 0;
}

/** `accounts` supplies the stocks (after any filter); `owned` supplies the funds you own (never
 *  filtered: hiding the account with your index fund doesn't take the stock out of it). */
export function directStocks(accounts: readonly Account[], owned: readonly Account[], rules: Rules, doc: FundsDoc): Apart {
  const held = doc.held ?? {};
  const sp = SP500.find((t) => doc.funds[t]);
  const members = doc.sp500 ? new Set(doc.sp500.tickers) : undefined;

  // Your dollars in each fund on file, by the name you hold it under.
  const mine = new Map<string, Map<string, number>>();
  const unchecked = new Set<string>();
  const stocks = new Map<string, DirectStock>();

  for (const a of owned) {
    if (a.excluded || isLiability(a)) continue;
    for (const p of a.positions) {
      if (!(p.value > 0)) continue;
      const sec = effectiveSecurity(p.security, rules);
      const ticker = normalizeTicker(sec.ticker);
      const funds = fundsFor(ticker, doc);
      if (funds) {
        const via = displayTicker(ticker) ?? ticker!;
        for (const [fund, w] of funds) {
          const by = mine.get(fund) ?? new Map<string, number>();
          by.set(via, (by.get(via) ?? 0) + p.value * w);
          mine.set(fund, by);
        }
        continue;
      }
      const { mix } = classify(p, rules);
      if ((mix.us_stocks ?? 0) + (mix.intl_stocks ?? 0) > 0 && !isSingleStock(p)) unchecked.add(ticker ?? sec.name ?? "Fund");
    }
  }

  for (const a of accounts) {
    if (a.excluded || isLiability(a)) continue;
    for (const p of a.positions) {
      if (!p.value || !isSingleStock(p)) continue;
      const { mix } = classify(p, rules);
      const share = (mix.us_stocks ?? 0) + (mix.intl_stocks ?? 0);
      const sec = effectiveSecurity(p.security, rules);
      const ticker = normalizeTicker(sec.ticker);
      if (share <= 0 || fundsFor(ticker, doc)) continue;
      const key = ticker ?? `~${nameKey(sec.name ?? p.id)}`;
      const seen = stocks.get(key);
      if (seen) {
        seen.value += p.value * share;
        continue;
      }
      const by = held[key] ?? (sec.name ? held[`~${nameKey(sec.name)}`] : undefined) ?? {};
      const through: Record<string, number> = {};
      for (const [fund, w] of Object.entries(by))
        for (const [via, dollars] of mine.get(fund) ?? []) through[via] = (through[via] ?? 0) + dollars * w;
      stocks.set(key, {
        key,
        name: sec.name ?? ticker ?? "Stock",
        ticker,
        sector: stockSector(ticker, (ticker ? doc.stocks?.[ticker]?.s : undefined) ?? plaidSector(p.security.plaidSector)),
        value: p.value * share,
        // Today's list when there is one; the index fund's last report can be months behind.
        sp500: members && ticker ? members.has(ticker) : !!sp && sp in by,
        mine: through,
        through: Object.values(through).reduce((t, v) => t + v, 0),
        holders: Object.keys(by).sort((x, y) => by[y] - by[x]),
      });
    }
  }

  const list = [...stocks.values()].sort((x, y) => y.value - x.value);
  const reports = Object.values(doc.funds)
    .filter((f) => f.mix.stocks > 0)
    .map((f) => f.asOf)
    .sort();
  return {
    stocks: list,
    total: list.reduce((t, s) => t + s.value, 0),
    unchecked: [...unchecked].sort(),
    ...(reports[0] ? { oldestReport: reports[0] } : {}),
  };
}
