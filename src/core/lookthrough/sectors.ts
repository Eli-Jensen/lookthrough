// Sectors: the 11 standard market sectors (as GICS names them), filled from two sources that
// don't use them directly:
//  - funds' holdings, from SEC industry codes (SIC) of the companies they hold, and
//  - stocks held directly, from Plaid's sector names (FactSet's economic sectors).
// Both map onto the same 11 here. SIC codes predate today's sector lines, so a short list of
// large companies whose SIC code points elsewhere is set by ticker.

export const SECTORS = [
  "tech",
  "health",
  "financials",
  "discretionary",
  "communication",
  "industrials",
  "staples",
  "energy",
  "utilities",
  "realestate",
  "materials",
  "unknown",
] as const;
export type Sector = (typeof SECTORS)[number];

export const SECTOR_LABELS: Record<Sector, string> = {
  tech: "Technology",
  health: "Health care",
  financials: "Financials",
  discretionary: "Consumer discretionary",
  communication: "Communication services",
  industrials: "Industrials",
  staples: "Consumer staples",
  energy: "Energy",
  utilities: "Utilities",
  realestate: "Real estate",
  materials: "Materials",
  unknown: "Not classified",
};

/** Large companies whose SIC code (or Plaid sector) points away from their market sector. */
export const TICKER_SECTORS: Record<string, Sector> = {
  GOOGL: "communication",
  GOOG: "communication",
  META: "communication",
  NFLX: "communication",
  DIS: "communication",
  SPOT: "communication",
  TTWO: "communication",
  EA: "communication",
  RBLX: "communication",
  V: "financials",
  MA: "financials",
  PYPL: "financials",
  FI: "financials",
  FIS: "financials",
  GPN: "financials",
  AXP: "financials",
  UBER: "industrials",
  BKNG: "discretionary",
  ABNB: "discretionary",
  EBAY: "discretionary",
  DASH: "discretionary",
  AMZN: "discretionary",
  TSLA: "discretionary",
  LRCX: "tech",
  COST: "staples",
  WMT: "staples",
  DG: "staples",
  DLTR: "staples",
};

type Range = [number, number, Sector];
// Most specific ranges first; the first match wins.
const SIC_RANGES: Range[] = [
  [1311, 1389, "energy"],
  [1200, 1299, "energy"],
  [1000, 1099, "materials"],
  [1400, 1499, "materials"],
  [100, 999, "staples"],
  [1531, 1531, "discretionary"],
  [1500, 1799, "industrials"],
  [2080, 2086, "staples"],
  [2000, 2199, "staples"],
  [2200, 2399, "discretionary"],
  [2400, 2499, "materials"],
  [2500, 2599, "discretionary"],
  [2600, 2699, "materials"],
  [2700, 2799, "communication"],
  [2830, 2836, "health"],
  [2840, 2844, "staples"],
  [2800, 2899, "materials"],
  [2900, 2999, "energy"],
  [3021, 3021, "discretionary"],
  [3000, 3099, "materials"],
  [3100, 3199, "discretionary"],
  [3200, 3399, "materials"],
  [3400, 3499, "industrials"],
  [3570, 3579, "tech"],
  [3500, 3599, "industrials"],
  [3630, 3639, "discretionary"],
  [3651, 3652, "discretionary"],
  [3660, 3679, "tech"],
  [3600, 3699, "industrials"],
  [3710, 3716, "discretionary"],
  [3750, 3751, "discretionary"],
  [3790, 3799, "discretionary"],
  [3700, 3799, "industrials"],
  [3812, 3812, "industrials"],
  [3820, 3829, "tech"],
  [3841, 3851, "health"],
  [3860, 3861, "tech"],
  [3800, 3899, "industrials"],
  [3900, 3999, "discretionary"],
  [4800, 4899, "communication"],
  [4922, 4925, "energy"],
  [4950, 4959, "industrials"],
  [4900, 4999, "utilities"],
  [4000, 4799, "industrials"],
  [5122, 5122, "health"],
  [5140, 5149, "staples"],
  [5171, 5172, "energy"],
  [5000, 5199, "industrials"],
  [5331, 5331, "staples"],
  [5400, 5499, "staples"],
  [5912, 5912, "staples"],
  [5200, 5999, "discretionary"],
  [6500, 6599, "realestate"],
  [6798, 6798, "realestate"],
  [6000, 6799, "financials"],
  [7000, 7099, "discretionary"],
  [7200, 7299, "discretionary"],
  [7311, 7319, "communication"],
  [7370, 7379, "tech"],
  [7300, 7399, "industrials"],
  [7500, 7599, "discretionary"],
  [7800, 7899, "communication"],
  [7900, 7999, "discretionary"],
  [8000, 8099, "health"],
  [8200, 8299, "discretionary"],
  [8731, 8731, "health"],
  [8000, 8999, "industrials"],
];

export function sicSector(sic: string | number | undefined | null): Sector {
  const n = Number(sic);
  if (!Number.isFinite(n) || n <= 0) return "unknown";
  for (const [lo, hi, s] of SIC_RANGES) if (n >= lo && n <= hi) return s;
  return "unknown";
}

const PLAID_SECTORS: Record<string, Sector> = {
  "commercial services": "industrials",
  communications: "communication",
  "consumer durables": "discretionary",
  "consumer non-durables": "staples",
  "consumer services": "discretionary",
  "distribution services": "industrials",
  "electronic technology": "tech",
  "energy minerals": "energy",
  finance: "financials",
  "health services": "health",
  "health technology": "health",
  "industrial services": "industrials",
  "non-energy minerals": "materials",
  "process industries": "materials",
  "producer manufacturing": "industrials",
  "retail trade": "discretionary",
  "technology services": "tech",
  transportation: "industrials",
  utilities: "utilities",
};

/** Plaid's sector name (e.g. "Technology Services") as one of ours; Miscellaneous is unknown. */
export function plaidSector(name: string | undefined | null): Sector {
  return (name && PLAID_SECTORS[name.trim().toLowerCase()]) || "unknown";
}

/** The sector for a stock: the ticker list first, then what the source said. */
export function stockSector(ticker: string | undefined, fromSource: Sector): Sector {
  return (ticker && TICKER_SECTORS[ticker]) || fromSource;
}

const SUFFIXES = new Set([
  "INC",
  "INCORPORATED",
  "CORP",
  "CORPORATION",
  "CO",
  "COMPANY",
  "LTD",
  "LIMITED",
  "PLC",
  "LLC",
  "LP",
  "SA",
  "NV",
  "AG",
  "SE",
  "THE",
  "CLASS",
  "CL",
  "A",
  "B",
  "C",
  "DE",
  "NEW",
  "ADR",
  "SPONSORED",
  "COS",
  "COMPANIES",
  "DEL",
]);

/** A company name reduced for matching: "The Walt Disney Co." and "WALT DISNEY CO /DE/" agree. */
export function normalizeName(name: string): string {
  const words = name
    .toUpperCase()
    .replace(/['’]/g, "") // McDonald's
    .replace(/\b[A-Z](?:\.[A-Z])+\b\.?/g, (m) => m.replaceAll(".", "")) // S.A., N.V., D.R. Horton
    .replace(/\s*\/\s*[A-Z]{2,3}\s*\/?/g, " ") // state or "The" tags: /DE/, / MA, Inc/The
    .replace(/&/g, " AND ")
    .replace(/[^A-Z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  while (words.length > 1 && SUFFIXES.has(words.at(-1)!)) words.pop();
  while (words.length > 1 && words[0] === "THE") words.shift();
  return words.join(" ");
}

/** Spacing-proof key for matching: "AMAZON COM", "W W GRAINGER" and "O REILLY" all close up. */
export const nameKey = (name: string) => normalizeName(name).replace(/ /g, "");

/** Same words in any order: "Charles Schwab Corp" and "SCHWAB CHARLES CORP". */
export const nameWordsKey = (name: string) => normalizeName(name).split(" ").sort().join(" ");

/** The SEC's industry names, tidied: "Services-Prepackaged Software" → "Prepackaged software",
 *  "RETAIL-EATING PLACES" → "Eating places (retail)". */
export function industryLabel(desc: string | undefined | null): string | undefined {
  const d = desc?.replace(/\s+/g, " ").trim();
  if (!d) return undefined;
  const m = d.match(/^(Services|Retail|Wholesale)\s*-\s*(.+)$/i);
  const body = (m ? m[2] : d).toLowerCase().replace(/,?\s*etc\.?$/, "");
  const label = body.charAt(0).toUpperCase() + body.slice(1);
  return m && m[1].toLowerCase() !== "services" ? `${label} (${m[1].toLowerCase()})` : label;
}
