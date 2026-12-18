// Price proxy: latest prices for public symbols (stocks, funds, crypto, TSP funds).
// Only symbols pass through; no user data. Prices (public data) are cached per symbol for
// 15 minutes in isolate memory and in the Workers Cache API. Nothing else is stored, nothing
// is logged, and a failing provider never fails the whole request: the symbol falls back to
// the next provider or lands in `missing`.
import { Hono } from "hono";
import type { Env } from "./env";
import { type FetchFn, outbound } from "./outbound";

export type Price = { price: number; asOf: string; source: string; currency?: string; kind?: QuoteKind };
/** What the quote source says a symbol is, so stocks without a Plaid type can still be classified. */
export type QuoteKind = "equity" | "etf" | "fund" | "moneymarket" | "crypto";
const YAHOO_KINDS: Record<string, QuoteKind> = {
  EQUITY: "equity",
  ETF: "etf",
  MUTUALFUND: "fund",
  MONEYMARKET: "moneymarket",
  CRYPTOCURRENCY: "crypto",
};
export interface PriceProvider {
  name: string;
  fetch(symbols: string[], fetchImpl: FetchFn): Promise<Record<string, Price>>;
}

export const USER_AGENT = "lookthrough-price-proxy (+https://github.com/Eli-Jensen/lookthrough)";
export const TTL_MS = 15 * 60 * 1000;
const MAX_SYMBOLS = 100;
const SYMBOL_RE = /^[A-Z0-9.:^-]{1,20}$/;
const TIMEOUT_MS = 8000;
// Free-plan Workers allow 50 outbound subrequests per request; keep headroom.
export const UPSTREAM_BUDGET = 45;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const get = (fetchImpl: FetchFn, url: string, accept = "application/json") =>
  fetchImpl(url, { headers: { "User-Agent": USER_AGENT, Accept: accept }, signal: AbortSignal.timeout(TIMEOUT_MS) });

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const validPrice = (p: unknown): p is Price => {
  const x = p as Price;
  return (
    typeof x === "object" &&
    x !== null &&
    typeof x.price === "number" &&
    Number.isFinite(x.price) &&
    x.price > 0 &&
    typeof x.asOf === "string" &&
    DATE_RE.test(x.asOf) &&
    typeof x.source === "string"
  );
};

let now = () => Date.now();
/** Tests only: control the clock used for TTLs and fixed-price dates. */
export function setClock(f?: () => number) {
  now = f ?? (() => Date.now());
}

// ---- Fixed: money market funds hold $1.00 NAV by rule --------------------------------------
export const MONEY_MARKET = new Set([
  "SPAXX", // Fidelity Government Money Market
  "FDRXX", // Fidelity Government Cash Reserves
  "FZFXX", // Fidelity Treasury Money Market
  "SPRXX", // Fidelity Money Market
  "FZDXX", // Fidelity Money Market Premium
  "FDLXX", // Fidelity Treasury Only Money Market
  "FTEXX", // Fidelity Municipal Money Market
  "VMFXX", // Vanguard Federal Money Market
  "VMRXX", // Vanguard Cash Reserves Federal
  "VUSXX", // Vanguard Treasury Money Market
  "VMSXX", // Vanguard Municipal Money Market
  "SWVXX", // Schwab Value Advantage Money
  "SNVXX", // Schwab Government Money
  "SNOXX", // Schwab Treasury Obligations Money
  "SNSXX", // Schwab U.S. Treasury Money
  "SUTXX", // Schwab Treasury Obligations (Ultra)
  "TTTXX", // BlackRock Treasury Trust (common in 401(k)s)
]);

export const fixedProvider: PriceProvider = {
  name: "fixed",
  async fetch(symbols) {
    const asOf = isoDay(now());
    return Object.fromEntries(symbols.filter((s) => MONEY_MARKET.has(s)).map((s) => [s, { price: 1, asOf, source: "fixed" }]));
  },
};

// ---- Yahoo Finance chart endpoint (stocks, ETFs, mutual funds, indexes, crypto fallback) ----
/** Plaid/US share-class style BRK.B → Yahoo's BRK-B. Yahoo's single-letter exchange suffixes (.L .F .T .V) are left alone. */
export const toYahoo = (s: string) => (/^[A-Z]{1,5}\.[A-E]$/.test(s) ? s.replace(".", "-") : s);

export const yahooProvider: PriceProvider = {
  name: "yahoo",
  async fetch(symbols, fetchImpl) {
    const out: Record<string, Price> = {};
    await Promise.all(
      symbols.map(async (s) => {
        try {
          const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(toYahoo(s))}?range=5d&interval=1d`;
          const res = await get(fetchImpl, url);
          if (!res.ok) return;
          const j = (await res.json()) as { chart?: { result?: { meta?: Record<string, unknown> }[] } };
          const meta = j.chart?.result?.[0]?.meta;
          const price = meta?.regularMarketPrice;
          const t = meta?.regularMarketTime;
          if (typeof price !== "number" || typeof t !== "number") return;
          const offset = typeof meta?.gmtoffset === "number" ? meta.gmtoffset : 0; // exchange-local trading day
          const p: Price = { price, asOf: isoDay((t + offset) * 1000), source: "yahoo" };
          if (typeof meta?.currency === "string" && meta.currency !== "USD") p.currency = meta.currency;
          const kind = typeof meta?.instrumentType === "string" ? YAHOO_KINDS[meta.instrumentType] : undefined;
          if (kind) p.kind = kind;
          out[s] = p;
        } catch {
          // fall through to the next provider
        }
      }),
    );
    return out;
  },
};

// ---- Stooq CSV quote (fallback for plain US tickers) ---------------------------------------
export const toStooq = (s: string) => (/^[A-Z][A-Z0-9]{0,5}(\.[A-E])?$/.test(s) ? `${s.toLowerCase().replace(".", "-")}.us` : null);

export const stooqProvider: PriceProvider = {
  name: "stooq",
  async fetch(symbols, fetchImpl) {
    const out: Record<string, Price> = {};
    await Promise.all(
      symbols.map(async (s) => {
        const q = toStooq(s);
        if (!q) return;
        try {
          const res = await get(fetchImpl, `https://stooq.com/q/l/?s=${encodeURIComponent(q)}&f=sd2t2c&h&e=csv`, "text/csv");
          if (!res.ok) return;
          const rows = parseCsv(await res.text());
          const head = rows[0]?.map((h) => h.toLowerCase());
          const row = rows[1];
          if (!head || !row) return;
          const date = row[head.indexOf("date")];
          const close = Number(row[head.indexOf("close")]);
          if (date && DATE_RE.test(date) && Number.isFinite(close) && close > 0) out[s] = { price: close, asOf: date, source: "stooq" };
        } catch {
          // missing
        }
      }),
    );
    return out;
  },
};

// ---- CoinGecko simple/price ----------------------------------------------------------------
export const COINGECKO_IDS: Record<string, string> = {
  BTC: "bitcoin",
  ETH: "ethereum",
  XMR: "monero",
  SOL: "solana",
  USDC: "usd-coin",
  USDT: "tether",
  DAI: "dai",
  ADA: "cardano",
  DOGE: "dogecoin",
  LTC: "litecoin",
  BCH: "bitcoin-cash",
  XRP: "ripple",
  XLM: "stellar",
  DOT: "polkadot",
  AVAX: "avalanche-2",
  LINK: "chainlink",
  ATOM: "cosmos",
  TRX: "tron",
  BNB: "binancecoin",
  ZEC: "zcash",
  ETC: "ethereum-classic",
  ALGO: "algorand",
  NEAR: "near",
  TON: "the-open-network",
  POL: "polygon-ecosystem-token",
  MATIC: "matic-network",
  UNI: "uniswap",
  SHIB: "shiba-inu",
};

export const coingeckoProvider: PriceProvider = {
  name: "coingecko",
  async fetch(symbols, fetchImpl) {
    const ids = new Map<string, string>(); // symbol → coingecko id
    for (const s of symbols) {
      const code = s.replace(/-USD$/, "");
      if (Object.hasOwn(COINGECKO_IDS, code)) ids.set(s, COINGECKO_IDS[code]);
    }
    if (ids.size === 0) return {};
    const url = `https://api.coingecko.com/api/v3/simple/price?ids=${[...new Set(ids.values())].join(",")}&vs_currencies=usd&include_last_updated_at=true`;
    const res = await get(fetchImpl, url);
    if (!res.ok) return {};
    const j = (await res.json()) as Record<string, { usd?: unknown; last_updated_at?: unknown }>;
    const out: Record<string, Price> = {};
    for (const [s, id] of ids) {
      const row = j[id];
      if (!row || typeof row.usd !== "number") continue;
      const t = typeof row.last_updated_at === "number" ? row.last_updated_at * 1000 : now();
      out[s] = { price: row.usd, asOf: isoDay(t), source: "coingecko" };
    }
    return out;
  },
};

// ---- TSP (Thrift Savings Plan) daily share prices ------------------------------------------
// Symbols: TSP:G, TSP:F, TSP:C, TSP:S, TSP:I, TSP:LINCOME, TSP:L2030 … TSP:L2075.
const TSP_FUND_RE = /^TSP:(G|F|C|S|I|LINCOME|L20[3-7][05])$/;
/** CSV header → compact key: "G Fund" → "GFUND", "L Income" → "LINCOME", "L 2030" → "L2030". */
const tspKey = (h: string) => h.replace(/\s+/g, "").toUpperCase();

function parseTspDate(s: string): string | null {
  if (DATE_RE.test(s)) return s;
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (us) return `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}`;
  const t = Date.parse(s);
  if (Number.isNaN(t)) return null;
  const d = new Date(t); // parsed as local time, so read local fields
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export const tspProvider: PriceProvider = {
  name: "tsp",
  async fetch(symbols, fetchImpl) {
    const wanted = symbols.filter((s) => TSP_FUND_RE.test(s));
    if (wanted.length === 0) return {};
    const res = await get(fetchImpl, "https://www.tsp.gov/data/fund-price-history.csv", "text/csv");
    if (!res.ok) return {};
    const rows = parseCsv(await res.text());
    const head = (rows[0] ?? []).map(tspKey);
    const dateCol = head.indexOf("DATE");
    if (dateCol < 0) return {};
    const dated = rows
      .slice(1)
      .map((r) => ({ r, d: parseTspDate(r[dateCol] ?? "") }))
      .filter((x): x is { r: string[]; d: string } => x.d !== null)
      .sort((a, b) => (a.d < b.d ? 1 : -1)); // newest first, whatever order the file uses
    const out: Record<string, Price> = {};
    for (const s of wanted) {
      const fund = s.slice(4);
      const col = head.indexOf(fund.length === 1 ? `${fund}FUND` : fund);
      if (col < 0) continue;
      for (const { r, d } of dated) {
        const v = Number(r[col]);
        if (r[col]?.trim() && Number.isFinite(v) && v > 0) {
          out[s] = { price: v, asOf: d, source: "tsp" };
          break;
        }
      }
    }
    return out;
  },
};

function parseCsv(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "")
    .map((l) => l.split(",").map((c) => c.trim().replace(/^"(.*)"$/, "$1")));
}

// ---- Routing -------------------------------------------------------------------------------
type Kind = "fixed" | "crypto" | "tsp" | "stock";
export function kindOf(s: string): Kind {
  if (MONEY_MARKET.has(s)) return "fixed";
  if (/^[A-Z0-9]{2,10}-USD$/.test(s)) return "crypto";
  if (s.startsWith("TSP:")) return "tsp";
  return "stock";
}
const CHAINS: Record<Kind, PriceProvider[]> = {
  fixed: [fixedProvider],
  crypto: [coingeckoProvider, yahooProvider],
  tsp: [tspProvider],
  stock: [yahooProvider, stooqProvider],
};

/** Caps outbound calls per request (Workers subrequest limit); calls past the cap fail like a network error. */
export function budgeted(f: FetchFn, max: number): FetchFn {
  let n = 0;
  return (input, init) => (++n > max ? Promise.reject(new Error("upstream budget exhausted")) : f(input, init));
}

async function resolve(symbols: string[], fetchImpl: FetchFn): Promise<Record<string, Price>> {
  const groups = new Map<Kind, string[]>();
  for (const s of symbols) groups.set(kindOf(s), [...(groups.get(kindOf(s)) ?? []), s]);
  const found: Record<string, Price> = {};
  await Promise.all(
    [...groups].map(async ([kind, syms]) => {
      let remaining = syms;
      for (const provider of CHAINS[kind]) {
        if (remaining.length === 0) break;
        let got: Record<string, Price> = {};
        try {
          got = await provider.fetch(remaining, fetchImpl);
        } catch {
          // provider down: try the next one
        }
        for (const s of remaining) if (Object.hasOwn(got, s) && validPrice(got[s])) found[s] = got[s];
        remaining = remaining.filter((s) => !found[s]);
      }
    }),
  );
  return found;
}

// ---- Cache: isolate memory + Workers Cache API ---------------------------------------------
const MEMORY_MAX = 5000;
const memory = new Map<string, { p: Price; exp: number }>();

/** Tests only. */
export function clearPriceCache() {
  memory.clear();
}

function memGet(s: string): Price | undefined {
  const e = memory.get(s);
  if (!e) return undefined;
  if (e.exp <= now()) {
    memory.delete(s);
    return undefined;
  }
  return e.p;
}

function memSet(s: string, p: Price) {
  if (memory.size >= MEMORY_MAX) memory.delete(memory.keys().next().value as string);
  memory.set(s, { p, exp: now() + TTL_MS });
}

const edgeCache = (): Cache | undefined => (globalThis as { caches?: { default?: Cache } }).caches?.default;
// v2: entries carry `kind`.
const cacheKey = (origin: string, s: string) => new Request(`${origin}/__price-cache/v2/${encodeURIComponent(s)}`);

async function edgeGet(cache: Cache, origin: string, s: string): Promise<Price | undefined> {
  try {
    const r = await cache.match(cacheKey(origin, s));
    if (!r) return undefined;
    const p = (await r.json()) as unknown;
    return validPrice(p) ? p : undefined;
  } catch {
    return undefined;
  }
}

async function edgePut(cache: Cache, origin: string, s: string, p: Price) {
  try {
    const body = JSON.stringify(p);
    await cache.put(
      cacheKey(origin, s),
      new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": `max-age=${TTL_MS / 1000}` } }),
    );
  } catch {
    // cache is best effort
  }
}

// ---- Route ---------------------------------------------------------------------------------
export const prices = new Hono<{ Bindings: Env }>();

// Browser-only like /plaid: a missing Origin is refused, so this isn't an open price proxy
// that anyone could spend our free-plan quota on.
prices.use("*", async (c, next) => {
  if (!c.req.header("Origin")) return c.json({ error: "origin required" }, 403);
  await next();
});

prices.get("/", async (c) => {
  const raw = c.req.query("symbols") ?? "";
  const symbols = [
    ...new Set(
      raw
        .split(",")
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean),
    ),
  ];
  if (symbols.length === 0 || symbols.length > MAX_SYMBOLS || !symbols.every((s) => SYMBOL_RE.test(s))) {
    return c.json({ error: "invalid symbols" }, 400);
  }

  const result: Record<string, Price> = {};
  const cache = edgeCache();
  const origin = new URL(c.req.url).origin;

  let todo: string[] = [];
  for (const s of symbols) {
    const hit = memGet(s);
    if (hit) result[s] = hit;
    else todo.push(s);
  }
  if (cache && todo.length) {
    const hits = await Promise.all(todo.map((s) => edgeGet(cache, origin, s)));
    todo.forEach((s, i) => {
      const p = hits[i];
      if (p) {
        result[s] = p;
        memSet(s, p);
      }
    });
    todo = todo.filter((s) => !result[s]);
  }

  if (todo.length) {
    const fresh = await resolve(todo, budgeted(outbound, UPSTREAM_BUDGET));
    const puts: Promise<void>[] = [];
    for (const [s, p] of Object.entries(fresh)) {
      result[s] = p;
      if (p.source === "fixed") continue;
      memSet(s, p);
      if (cache) puts.push(edgePut(cache, origin, s, p));
    }
    await Promise.all(puts);
  }

  const out: Record<string, Price> = {};
  for (const s of symbols) if (result[s]) out[s] = result[s];
  return c.json({ prices: out, missing: symbols.filter((s) => !result[s]) });
});
