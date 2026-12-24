// What's inside a fund, as the fund look-through pipeline writes it (public/funds/index.json),
// from the fund's latest quarterly holdings report to the SEC (form N-PORT).

import type { Sector } from "./sectors";

export interface FundTop {
  /** Company name as the fund reports it. */
  n: string;
  /** Ticker, when the company matched one on file with the SEC. */
  t?: string;
  s: Sector;
  /** Industry (the SEC's name for the company's industry code). */
  i?: string;
  /** Share of the fund's net assets (0–1). */
  w: number;
}

export interface FundLook {
  name: string;
  /** The report's period end (YYYY-MM-DD). */
  asOf: string;
  /** Shares of net assets (0–1): stocks, bonds, cash and short-term, everything else. */
  mix: { stocks: number; bonds: number; cash: number; other: number };
  /** Shares of the fund's stocks (0–1) by sector. */
  sectors: Partial<Record<Sector, number>>;
  /** Largest positions, merged across share classes. */
  top: FundTop[];
  /** Number of positions in the report. */
  count: number;
}

export interface FundsDoc {
  v: 1;
  built: string;
  funds: Record<string, FundLook>;
  /** Every company classified while reading the funds, by ticker: sector and industry. Lets a
   *  stock you hold directly use the same classification as the funds that hold it. */
  stocks?: Record<string, { s: Sector; i?: string }>;
  /** Every company the funds hold → each fund's share in it (0–1). Keyed by ticker, or by
   *  "~" and the closed-up name (nameKey) for companies with no US ticker on file. */
  held?: Record<string, Record<string, number>>;
  /** Each company in `held` once, by the key it's listed under (`held` repeats a company for
   *  every share class) → its name as a fund reports it. */
  names?: Record<string, string>;
  /** Keys of companies that have stopped trading since the reports: bought, merged or delisted. */
  gone?: string[];
  /** The S&P 500 on `asOf`, with every share class of its companies. */
  sp500?: { asOf: string; tickers: string[] };
  /** Yearly expense ratio (0.0003 = 0.03%) of every US fund, by ticker, after fee waivers. */
  fees?: Record<string, number>;
}
