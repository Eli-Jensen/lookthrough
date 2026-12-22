// Portfolio model shared by every input (Plaid, manual templates, CSV) and every view.
// All of it lives inside the encrypted vault; nothing here is ever sent to our servers.

export const ASSET_CLASSES = ["cash", "us_stocks", "intl_stocks", "bonds", "real_estate", "crypto", "private", "other"] as const;
export type AssetClass = (typeof ASSET_CLASSES)[number];

export const CLASS_LABELS: Record<AssetClass, string> = {
  cash: "Cash & equivalents",
  us_stocks: "US stocks",
  intl_stocks: "International stocks",
  bonds: "Bonds",
  real_estate: "Real estate",
  crypto: "Crypto",
  private: "Private / illiquid",
  other: "Other",
};

/** How a holding splits across classes; weights are fractions that sum to 1 (e.g. a target-date fund). */
export type Mix = Partial<Record<AssetClass, number>>;

export type TaxBucket = "cash" | "brokerage" | "traditional" | "roth" | "hsa" | "none";

export const TAX_LABELS: Record<TaxBucket, string> = {
  cash: "Cash (bank)",
  brokerage: "Taxable brokerage",
  traditional: "Pre-tax (401k, IRA, TSP)",
  roth: "Roth",
  hsa: "HSA",
  none: "Not for retirement",
};

/** What is held. Tickers are normalized: upper case, "." for share classes (BRK.B), no Fidelity "**". */
export interface Security {
  ticker?: string;
  name?: string;
  /** Plaid's id for the security; stable per institution. Overrides key on it when the ticker is wrong. */
  plaidSecurityId?: string;
  plaidType?: string; // equity, etf, mutual fund, cash, fixed income, derivative, cryptocurrency, other
  plaidSubtype?: string;
  plaidCashEquivalent?: boolean;
  /** Plaid's sector name for a stock (FactSet economic sector). */
  plaidSector?: string;
  /** Plaid's industry name for a stock, e.g. "Medical Specialties". */
  plaidIndustry?: string;
  /** What the price source says it is; used when there's no Plaid type. */
  quoteType?: Price["kind"];
}

export interface Position {
  /** Stable within its account. */
  id: string;
  security: Security;
  quantity?: number;
  price?: number;
  priceAsOf?: string;
  /** Market value in USD. */
  value: number;
  costBasis?: number;
  /** Set by templates that know the answer (TSP G Fund, private stock, a cash balance). Skips classification. */
  fixedMix?: Mix;
  /** Can't be sold today (private company stock). Counted in net worth unless the account says otherwise. */
  illiquid?: boolean;
  /** Overrides the account's tax bucket (e.g. the Roth part of a TSP account). */
  taxBucket?: TaxBucket;
  /** Value is an estimate (a TSP balance moved by its index fund since the last update). */
  estimated?: boolean;
}

export type AccountType = "investment" | "cash" | "credit" | "loan" | "property" | "other";
export type Source = "plaid" | "manual" | "csv";

export interface PlaidLink {
  itemId: string;
  accountId: string;
  mask?: string;
  type: string;
  subtype?: string;
  /** The connection shares holdings (has Plaid's Investments product). */
  holdingsShared?: boolean;
  /** The institution sent no balance, so a total of 0 means "unknown", not "empty". */
  balanceMissing?: boolean;
}

export interface Account {
  id: string;
  name: string;
  institution: string;
  source: Source;
  type: AccountType;
  taxBucket: TaxBucket;
  /** Assets held (empty for liabilities). */
  positions: Position[];
  /** Liabilities only: amount owed, positive. */
  owed?: number;
  /** Interest rate for liabilities, percent. */
  rate?: number;
  /** Date the numbers are from (YYYY-MM-DD). */
  asOf: string;
  plaid?: PlaidLink;
  /** Left out of every total (still listed). */
  excluded?: boolean;
  /** Manual-account template and its dated entries; positions are derived from these. */
  manual?: import("./manual").ManualSpec;
}

export interface Price {
  price: number;
  /** YYYY-MM-DD */
  asOf: string;
  source: string;
  /** What the quote source says it is (stock, ETF, fund, money market, crypto). */
  kind?: "equity" | "etf" | "fund" | "moneymarket" | "crypto";
}
/** Keyed by ticker (VTI, BRK.B), crypto code with "-USD" (XMR-USD), or TSP fund ("TSP:G"). */
export type PriceBook = Record<string, Price>;

export const isLiability = (a: Pick<Account, "type">) => a.type === "credit" || a.type === "loan";

export function normalizeTicker(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const t = raw
    .trim()
    .toUpperCase()
    .replace(/\*+$/, "") // Fidelity marks core/money-market positions "SPAXX**"
    .replace(/[/ ]/g, "."); // BRK/B, BRK B → BRK.B
  return t || undefined;
}

/** Today's date in the user's time zone, YYYY-MM-DD. */
export function today(d = new Date()): string {
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

/** How a ticker reads to people: "TSP C Fund" for TSP:C, "XMR" for XMR-USD, else as is. */
export function displayTicker(t: string | undefined): string | undefined {
  if (!t) return t;
  if (t.startsWith("TSP:")) {
    const f = t.slice(4);
    return f === "LINCOME" ? "TSP L Income" : /^L\d/.test(f) ? `TSP ${f}` : `TSP ${f} Fund`;
  }
  return t.endsWith("-USD") ? t.slice(0, -4) : t;
}
