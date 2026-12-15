// Parses a brokerage / HSA "positions" CSV into positions, entirely in the browser.
// Pure: no Node/Bun APIs, no network. Never throws on odd input; problems come back as warnings.

import { normalizeTicker, type Position, type Security, type TaxBucket } from "./types";

export type CsvFormat = "fidelity" | "etrade" | "schwab" | "vanguard" | "generic";

/** Zero-based column indexes. */
export interface ColumnMap {
  ticker?: number;
  name?: number;
  quantity?: number;
  price?: number;
  value?: number;
  /** Total cost basis for the position. */
  costBasis?: number;
  /** Per-share cost (Fidelity "Average Cost Basis", E*TRADE "Price Paid $"); used when there is no total. */
  costPerShare?: number;
  /** Account number (or the only account column). */
  account?: number;
  /** Account nickname, e.g. Fidelity "Account Name". */
  accountName?: number;
}

export interface CsvAccount {
  /** e.g. "Individual …1234": account numbers are masked to their last 4 characters. */
  label: string;
  positions: Position[];
}

export interface CsvResult {
  format: CsvFormat;
  columns: ColumnMap;
  header: string[];
  /** 1-based line of the header row, if one was found. */
  headerLine?: number;
  /** Date the file says it is from (YYYY-MM-DD), if it says. */
  asOf?: string;
  accounts: CsvAccount[];
  skipped: { line: number; reason: string }[];
  warnings: string[];
}

const HEADER_SCAN_ROWS = 30;

// ---------------------------------------------------------------------------------------------
// RFC 4180 reader

interface Row {
  cells: string[];
  /** 1-based physical line the row starts on. */
  line: number;
}

function readRows(text: string): Row[] {
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: Row[] = [];
  let cells: string[] = [];
  let field = "";
  let inQuotes = false;
  let line = 1;
  let rowLine = 1;
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i += 2;
        } else {
          inQuotes = false;
          i++;
        }
        continue;
      }
      if (c === "\n" || (c === "\r" && s[i + 1] !== "\n")) line++;
      field += c;
      i++;
      continue;
    }
    if (c === '"' && field === "") {
      inQuotes = true;
      i++;
    } else if (c === ",") {
      cells.push(field);
      field = "";
      i++;
    } else if (c === "\r" || c === "\n") {
      cells.push(field);
      rows.push({ cells, line: rowLine });
      cells = [];
      field = "";
      i += c === "\r" && s[i + 1] === "\n" ? 2 : 1;
      line++;
      rowLine = line;
    } else {
      field += c;
      i++;
    }
  }
  if (field !== "" || cells.length > 0 || inQuotes) {
    cells.push(field);
    rows.push({ cells, line: rowLine });
  }
  while (rows.length > 0 && isBlank(rows[rows.length - 1].cells)) rows.pop();
  return rows;
}

/** RFC 4180 CSV → rows of cells. Handles quotes, "" escapes, CRLF/LF/CR, a leading BOM; drops trailing blank lines. */
export function parseCsv(text: string): string[][] {
  return readRows(text).map((r) => r.cells);
}

const isBlank = (cells: string[]) => cells.every((c) => c.trim() === "");

/** Excel-protected cells look like ="00123"; unwrap them and trim. */
const cleanCell = (c: string) => c.replace(/^="(.*)"$/s, "$1").trim();

// ---------------------------------------------------------------------------------------------
// Amounts

/**
 * "$1,234.56" → 1234.56, "(12.30)" → -12.3, "-$5" → -5, "+$1.00" → 1.
 * Blank, "-", "--", "n/a" and anything with "%" (a percentage, not an amount) → undefined.
 */
export function parseAmount(s: string): number | undefined {
  if (typeof s !== "string") return undefined;
  let t = s.trim();
  if (!t || t.includes("%")) return undefined;
  let negative = false;
  const paren = /^\((.*)\)$/.exec(t);
  if (paren) {
    negative = true;
    t = paren[1];
  }
  t = t.replace(/[$,\s]/g, "").replace(/^usd|usd$/i, "");
  // Sign may sit before or after the "$" we just removed ("-$5", "$-5").
  const sign = /^[+-]/.exec(t);
  if (sign) {
    if (sign[0] === "-") negative = !negative;
    t = t.slice(1);
  }
  if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return undefined;
  const n = Number(t);
  if (!Number.isFinite(n)) return undefined;
  return negative ? -n || 0 : n;
}

/** Round to cents, nudging float noise (1.005 → 1.01) and never returning -0. */
function cents(x: number): number {
  return (Math.sign(x) * Math.round(Math.abs(x) * 100 * (1 + 1e-12))) / 100 || 0;
}

// ---------------------------------------------------------------------------------------------
// Header detection

type Field = keyof ColumnMap;

/** Exact header names per field, most specific first. Compared after normalizeHeader(). */
const SYNONYMS: Record<Field, string[]> = {
  ticker: ["symbol", "ticker", "ticker symbol", "symbol/cusip", "symbol / cusip", "fund symbol", "security symbol", "trading symbol"],
  name: [
    "description",
    "security description",
    "investment name",
    "security name",
    "fund name",
    "fund description",
    "name",
    "investment",
    "security",
    "holding",
    "fund",
    "asset name",
    "asset",
  ],
  quantity: [
    "quantity",
    "qty",
    "shares",
    "units",
    "share quantity",
    "shares held",
    "share balance",
    "units held",
    "number of shares",
    "quantity held",
    "share count",
  ],
  price: [
    "last price",
    "price",
    "share price",
    "current price",
    "market price",
    "closing price",
    "close price",
    "price per share",
    "unit price",
    "nav",
    "last",
  ],
  value: [
    "current value",
    "market value",
    "mkt val",
    "total value",
    "value",
    "ending value",
    "ending market value",
    "current market value",
    "total market value",
    "position value",
    "current balance",
    "balance",
    "amount",
  ],
  costBasis: ["cost basis total", "total cost basis", "cost basis", "total cost", "cost basis amount", "cost", "book value"],
  costPerShare: [
    "average cost basis",
    "avg cost basis",
    "average cost",
    "avg cost",
    "price paid",
    "cost per share",
    "unit cost",
    "average price",
    "avg price",
    "cost/share",
  ],
  account: ["account number", "account #", "account no", "account no.", "acct number", "acct #", "account", "acct", "account id"],
  accountName: ["account name", "account nickname", "account description", "account title"],
};

/** Looser fallbacks for headers we haven't seen; always ranked below an exact synonym. */
const FALLBACKS: Partial<Record<Field, (h: string) => boolean>> = {
  ticker: (h) => /\b(symbol|ticker)\b/.test(h),
  name: (h) => /\b(description|name)\b/.test(h) && !/account/.test(h),
  quantity: (h) => /\b(quantity|qty|shares|units)\b/.test(h) && !/price|value|cost|%|percent|chang|chng|gain/.test(h),
  price: (h) => /\bprice\b/.test(h) && !/chang|chng|paid|%|avg|average|cost|date|target/.test(h),
  value: (h) => /\b(market|current|total|ending) value\b|^value\b|\bmkt val\b/.test(h) && !/%|percent|chang|chng|gain|day/.test(h),
  costBasis: (h) => /\b(cost basis|total cost)\b/.test(h) && !/average|avg|per|unit/.test(h),
};

const FIELDS = Object.keys(SYNONYMS) as Field[];

function normalizeHeader(h: string): string {
  return h.replace(/[‘’]/g, "'").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Forms to try for one header cell: as-is, without currency marks, without / inside parentheses. */
function headerForms(raw: string): string[] {
  const n = normalizeHeader(raw);
  const noCurrency = n
    .replace(/\(\s*(\$|usd)\s*\)/g, "")
    .replace(/\$|\busd\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const forms = [n, noCurrency];
  const paren = /^(.*?)\s*\((.+)\)\s*$/.exec(noCurrency);
  if (paren) forms.push(paren[1].trim(), paren[2].trim());
  return [...new Set(forms.filter(Boolean))];
}

function matchColumns(cells: string[]): ColumnMap {
  const candidates: { field: Field; col: number; score: number }[] = [];
  cells.forEach((cell, col) => {
    const forms = headerForms(cell);
    if (!forms.length) return;
    for (const field of FIELDS) {
      let best = -1;
      forms.forEach((f, fi) => {
        const idx = SYNONYMS[field].indexOf(f);
        if (idx >= 0) best = Math.max(best, 1000 - idx * 10 - fi);
      });
      if (best < 0 && FALLBACKS[field]?.(forms[1] ?? forms[0])) best = 100;
      if (best >= 0) candidates.push({ field, col, score: best });
    }
  });
  candidates.sort((a, b) => b.score - a.score || a.col - b.col);
  const map: ColumnMap = {};
  const usedCols = new Set<number>();
  for (const c of candidates) {
    if (map[c.field] !== undefined || usedCols.has(c.col)) continue;
    map[c.field] = c.col;
    usedCols.add(c.col);
  }
  return map;
}

const strongHeader = (m: ColumnMap) => m.ticker !== undefined && (m.quantity !== undefined || m.value !== undefined);
const weakHeader = (m: ColumnMap) => m.name !== undefined && m.value !== undefined && (m.quantity !== undefined || m.price !== undefined);

function findHeader(rows: Row[]): { index: number; columns: ColumnMap } | undefined {
  const limit = Math.min(HEADER_SCAN_ROWS, rows.length);
  for (const accept of [strongHeader, weakHeader]) {
    for (let i = 0; i < limit; i++) {
      const cells = rows[i].cells;
      if (cells.filter((c) => c !== "").length < 2) continue;
      const columns = matchColumns(cells);
      if (accept(columns)) return { index: i, columns };
    }
  }
  return undefined;
}

function detectFormat(header: string[], preamble: Row[]): CsvFormat {
  const h = new Set(header.map(normalizeHeader).filter(Boolean));
  const has = (...names: string[]) => names.every((n) => h.has(n));
  if (has("account number", "account name", "symbol", "current value") && (h.has("last price change") || h.has("cost basis total")))
    return "fidelity";
  if (has("symbol", "last price $", "quantity", "price paid $", "value $")) return "etrade";
  if (has("symbol", "qty (quantity)") || has("symbol", "mkt val (market value)")) return "schwab";
  if (h.has("symbol") && preamble.some((r) => /^positions for /i.test(r.cells.find((c) => c !== "") ?? ""))) return "schwab";
  if (has("investment name", "symbol", "shares", "share price", "total value")) return "vanguard";
  return "generic";
}

const FORMAT_NAMES: Record<CsvFormat, string> = {
  fidelity: "Fidelity",
  etrade: "E*TRADE",
  schwab: "Schwab",
  vanguard: "Vanguard",
  generic: "Imported",
};

// ---------------------------------------------------------------------------------------------
// Account labels

/** "X12345678" → "…5678"; "...123" → "…123". */
function maskNumber(raw: string): string {
  const alnum = raw.replace(/[^A-Za-z0-9]/g, "");
  return `…${alnum.slice(-4)}`;
}

/** Mask anything in a label that looks like an account number; leave words (and bare years) alone. */
function maskLabel(label: string): string {
  return label
    .split(/\s+/)
    .filter(Boolean)
    .map((tok) => {
      const m = /^([.…*#xX-]*)([A-Za-z0-9-]*\d[A-Za-z0-9-]*)$/.exec(tok);
      if (!m) return tok;
      const alnum = tok.replace(/[^A-Za-z0-9]/g, "");
      const digits = alnum.replace(/\D/g, "").length;
      const prefixed = m[1].length > 0;
      if ((prefixed && digits >= 2) || (alnum.length >= 5 && digits >= 4)) return maskNumber(tok);
      return tok;
    })
    .join(" ");
}

const firstText = (r: Row) => r.cells.find((c) => c !== "") ?? "";
const isTextLine = (r: Row) => r.cells.filter((c) => c !== "").length === 1;

/** Label for the first account section, from lines above the header. */
function preambleLabel(format: CsvFormat, preamble: Row[]): string | undefined {
  if (format === "etrade") {
    const i = preamble.findIndex((r) => normalizeHeader(r.cells[0] ?? "") === "account");
    const next = i >= 0 ? preamble[i + 1] : undefined;
    if (next?.cells[0]) return maskLabel(next.cells[0]);
  }
  if (format === "schwab") {
    for (let i = preamble.length - 1; i >= 0; i--) {
      const r = preamble[i];
      if (isTextLine(r) && !/^positions for /i.test(firstText(r)) && firstText(r).length <= 60) return maskLabel(firstText(r));
    }
    for (const r of preamble) {
      const m = /positions for (?:account )?(.+?) as of/i.exec(firstText(r));
      if (m && !/^all[- ]accounts$/i.test(m[1].trim())) return maskLabel(m[1].trim());
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// Dates

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function findDate(text: string): string | undefined {
  const ymd = (y: number, m: number, d: number) =>
    m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 1900 && y <= 2200
      ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`
      : undefined;
  let m = /\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/.exec(text);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(text);
  if (m) return ymd(+m[3], +m[1], +m[2]);
  m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?[-\s]+(\d{1,2})(?:st|nd|rd|th)?,?[-\s]+(\d{4})\b/i.exec(text);
  if (m) return ymd(+m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, +m[2]);
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// Rows

const TOTAL_RE = /^(account |grand |portfolio )?totals?:?$/i;
const PENDING_RE = /^pending activity$/i;
/** Symbols (after stripping "**") that mean plain cash rather than a money-market fund. */
const CASH_SYMBOLS = new Set([
  "CASH",
  "CORE",
  "FCASH",
  "CASH & CASH INVESTMENTS",
  "CASH & MONEY MARKET",
  "CASH AND MONEY MARKET",
  "CASH INVESTMENTS",
  "CASH BALANCE",
  "CASH & SWEEP",
  "SWEEP",
]);
const TICKER_RE = /^[A-Z0-9][A-Z0-9.\-^=:]{0,14}$/;

function isPlainCash(rawTicker: string, name: string): boolean {
  const t = rawTicker.toUpperCase().replace(/\*+$/, "").replace(/\s+/g, " ").trim();
  if (CASH_SYMBOLS.has(t)) return true;
  return !t && /^(cash|cash balance|cash & cash investments|uninvested cash|available cash)$/i.test(name);
}

function slug(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/, "") || "row"
  );
}

interface Bucket {
  label: string;
  section: number;
  positions: Position[];
  ids: Map<string, number>;
}

function sanitizeColumns(c: ColumnMap): ColumnMap {
  const out: ColumnMap = {};
  for (const f of FIELDS) {
    const v = c[f];
    if (typeof v === "number" && Number.isInteger(v) && v >= 0) out[f] = v;
  }
  return out;
}

const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Parse a positions CSV. `opts.columns` replaces the detected column mapping (the user's manual choice). */
export function parsePositionsCsv(text: string, opts: { columns?: ColumnMap } = {}): CsvResult {
  const result: CsvResult = { format: "generic", columns: {}, header: [], accounts: [], skipped: [], warnings: [] };
  try {
    parseInto(result, typeof text === "string" ? text : "", opts);
  } catch (e) {
    result.accounts = [];
    result.warnings.push(`Could not read this file (${e instanceof Error ? e.message : "unknown error"}).`);
  }
  return result;
}

function parseInto(result: CsvResult, text: string, opts: { columns?: ColumnMap }): void {
  const { skipped, warnings } = result;
  const rows = readRows(text).map((r) => ({ line: r.line, cells: r.cells.map(cleanCell) }));
  if (rows.length === 0) {
    warnings.push("The file is empty.");
    return;
  }

  const found = findHeader(rows);
  const override = opts.columns ? sanitizeColumns(opts.columns) : undefined;
  if (!found && !override) {
    warnings.push(
      `No header row found in the first ${HEADER_SCAN_ROWS} lines (looked for a Symbol column and a Quantity or Value column).`,
    );
    return;
  }
  const columns = override ?? found!.columns;
  const start = found ? found.index + 1 : 0;
  const preamble = found ? rows.slice(0, found.index) : [];
  const header = found ? rows[found.index].cells : [];
  result.columns = columns;
  result.header = header;
  if (found) result.headerLine = rows[found.index].line;
  result.format = found ? detectFormat(header, preamble) : "generic";
  if (!found) warnings.push("No header row found; reading every line with the columns you chose.");
  if (columns.ticker === undefined && columns.name === undefined) warnings.push("No symbol or name column is set.");
  if (columns.quantity === undefined && columns.value === undefined) warnings.push("No quantity or value column is set.");
  else if (columns.value === undefined && columns.price === undefined)
    warnings.push("No value or price column is set, so positions can't be valued from this file.");

  const headerKey = header.map(normalizeHeader).join("|").replace(/\|+$/, "");
  const textLines: string[] = preamble.map((r) => r.cells.filter(Boolean).join(" "));
  const defaultLabel = `${FORMAT_NAMES[result.format]} account`;
  const buckets = new Map<string, Bucket>();
  const sectionTotals = new Map<number, number>();
  const sectionLabels = new Map<number, string | undefined>([[0, preambleLabel(result.format, preamble)]]);
  let section = 0;
  let pendingTitle: string | undefined;
  const cell = (cells: string[], f: Field) => (columns[f] !== undefined ? (cells[columns[f]!] ?? "") : "");
  const num = (cells: string[], f: Field) => parseAmount(cell(cells, f));

  for (let r = start; r < rows.length; r++) {
    const { cells, line } = rows[r];
    if (isBlank(cells)) {
      skipped.push({ line, reason: "blank row" });
      continue;
    }
    if (found) {
      if (cells.map(normalizeHeader).join("|").replace(/\|+$/, "") === headerKey) {
        section++;
        sectionLabels.set(section, pendingTitle ? maskLabel(pendingTitle) : undefined);
        pendingTitle = undefined;
        continue;
      }
      if (strongHeader(matchColumns(cells))) {
        warnings.push(
          `Stopped at line ${line}: another table starts there (for example, transactions). Only the positions table was read.`,
        );
        skipped.push({ line, reason: "start of another table" });
        break;
      }
    }

    const rawTicker = cell(cells, "ticker");
    const name = cell(cells, "name");
    const first = cells.find((c) => c !== "") ?? "";
    if (TOTAL_RE.test(rawTicker) || (TOTAL_RE.test(first) && (!rawTicker || rawTicker === first))) {
      const total = num(cells, "value");
      if (total !== undefined) sectionTotals.set(section, total);
      skipped.push({ line, reason: "total row" });
      continue;
    }
    if (PENDING_RE.test(rawTicker) || PENDING_RE.test(first) || PENDING_RE.test(name)) {
      skipped.push({ line, reason: "pending activity" });
      continue;
    }
    const quantity = num(cells, "quantity");
    let value = num(cells, "value");
    if (isTextLine({ cells, line }) && quantity === undefined && value === undefined) {
      textLines.push(first);
      if (first.length <= 60) pendingTitle = first;
      skipped.push({ line, reason: "text line" });
      continue;
    }

    const price = num(cells, "price");
    const plainCash = isPlainCash(rawTicker, name);
    if (value === undefined && quantity !== undefined && price !== undefined) value = quantity * price;
    if (plainCash && value === undefined && quantity !== undefined) value = quantity;
    if (quantity === undefined && value === undefined) {
      skipped.push({ line, reason: "no quantity or value" });
      continue;
    }

    let ticker: string | undefined;
    let posName = name;
    if (!plainCash) {
      const t = normalizeTicker(rawTicker);
      if (t && TICKER_RE.test(t)) ticker = t;
      else if (rawTicker && !posName) posName = rawTicker;
    }
    if (!plainCash && !ticker && !posName) {
      skipped.push({ line, reason: "no symbol or description" });
      continue;
    }
    if (value === undefined) {
      warnings.push(`${ticker ?? posName} (line ${line}) has a quantity but no price or value; it counts as $0 until it is priced.`);
      value = 0;
    }

    const security: Security = {};
    if (ticker) security.ticker = ticker;
    if (plainCash) security.name = "Cash";
    else if (posName) security.name = posName;
    const position: Position = { id: "", security, value: cents(value) };
    if (plainCash) position.fixedMix = { cash: 1 };
    else {
      if (quantity !== undefined) position.quantity = quantity;
      if (price !== undefined) position.price = price;
      const costTotal = num(cells, "costBasis");
      const costPer = num(cells, "costPerShare");
      const cost = costTotal ?? (costPer !== undefined && quantity !== undefined ? costPer * quantity : undefined);
      if (cost !== undefined) position.costBasis = cents(cost);
    }

    const acctNumber = cell(cells, "account");
    const acctName = cell(cells, "accountName");
    const key = `${section}|${acctNumber || acctName}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      const label =
        acctNumber || acctName
          ? [acctName && maskLabel(acctName), acctNumber && maskNumber(acctNumber)].filter(Boolean).join(" ")
          : (sectionLabels.get(section) ?? defaultLabel);
      bucket = { label: acctName ? label : acctNumber ? `Account ${label}` : label, section, positions: [], ids: new Map() };
      buckets.set(key, bucket);
    }
    const base = `csv-${plainCash ? "cash" : (ticker ?? slug(posName))}`;
    const n = (bucket.ids.get(base) ?? 0) + 1;
    bucket.ids.set(base, n);
    position.id = n === 1 ? base : `${base}-${n}`;
    bucket.positions.push(position);
  }

  // Date: from the title/footer text, applied to prices.
  for (const t of textLines) {
    const d = findDate(t);
    if (d) {
      result.asOf = d;
      break;
    }
  }

  const accounts = [...buckets.values()].filter((b) => b.positions.length > 0);
  const seen = new Map<string, number>();
  for (const b of accounts) {
    const k = (seen.get(b.label) ?? 0) + 1;
    seen.set(b.label, k);
    const label = k === 1 ? b.label : `${b.label} (${k})`;
    if (result.asOf) for (const p of b.positions) if (p.price !== undefined) p.priceAsOf = result.asOf;
    result.accounts.push({ label, positions: b.positions });

    const total = sectionTotals.get(b.section);
    const alone = accounts.filter((o) => o.section === b.section).length === 1;
    if (total !== undefined && alone) {
      const sum = cents(b.positions.reduce((s, p) => s + p.value, 0));
      if (Math.abs(sum - total) > 1)
        warnings.push(`${label}: positions add up to ${money(sum)}, but the file's total row says ${money(total)}.`);
    }
  }
  if (result.accounts.length === 0) warnings.push("No positions found below the header row.");
}

/** A first guess at an account's tax treatment from its name in the file. The user can change it. */
export function guessTaxBucket(label: string): TaxBucket {
  const l = label.toLowerCase();
  if (/\broth\b/.test(l)) return "roth";
  if (/\bhsa\b|health savings/.test(l)) return "hsa";
  if (/\b(ira|401\s?\(?k\)?|403\s?\(?b\)?|457|sep|simple|rollover|traditional|pension|tsp)\b/.test(l)) return "traditional";
  return "brokerage";
}
