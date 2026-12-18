// Price history: daily closes for the last year, so the browser can estimate what a portfolio
// was worth on days the user didn't visit. Symbols in, public prices out; nothing about the
// user is sent or stored. Same rules as /prices: Origin required, no logs, budgeted upstream.

import { Hono } from "hono";
import type { Env } from "./env";
import { type FetchFn, outbound } from "./outbound";
import { budgeted, MONEY_MARKET, toYahoo, UPSTREAM_BUDGET, USER_AGENT } from "./prices";

/** [YYYY-MM-DD, close] oldest first. */
export type Series = [string, number][];

export const HISTORY_TTL_MS = 6 * 3600 * 1000;
const MAX_SYMBOLS = 60;
const SYMBOL_RE = /^[A-Z0-9.^-]{1,20}$/; // no TSP: symbols (tsp.gov has no usable history feed)
const TIMEOUT_MS = 8000;

let now = () => Date.now();
/** Tests only. */
export function setHistoryClock(f?: () => number) {
  now = f ?? (() => Date.now());
}

const memory = new Map<string, { s: Series; exp: number }>();
/** Tests only. */
export function clearHistoryCache() {
  memory.clear();
}

/** Yahoo's daily chart for one year, as [exchange-local day, close]. Null when unavailable. */
export async function yahooSeries(symbol: string, fetchImpl: FetchFn): Promise<Series | null> {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(toYahoo(symbol))}?range=1y&interval=1d`;
    const res = await fetchImpl(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const j = (await res.json()) as {
      chart?: {
        result?: { meta?: { gmtoffset?: number }; timestamp?: number[]; indicators?: { quote?: { close?: (number | null)[] }[] } }[];
      };
    };
    const r = j.chart?.result?.[0];
    const ts = r?.timestamp;
    const close = r?.indicators?.quote?.[0]?.close;
    if (!Array.isArray(ts) || !Array.isArray(close) || ts.length !== close.length) return null;
    const offset = typeof r?.meta?.gmtoffset === "number" ? r.meta.gmtoffset : 0;
    const byDay = new Map<string, number>();
    ts.forEach((t, i) => {
      const c = close[i];
      if (typeof t === "number" && typeof c === "number" && Number.isFinite(c) && c > 0)
        byDay.set(new Date((t + offset) * 1000).toISOString().slice(0, 10), Math.round(c * 10000) / 10000);
    });
    const s = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    return s.length ? s : null;
  } catch {
    return null;
  }
}

export const history = new Hono<{ Bindings: Env }>();

history.use("*", async (c, next) => {
  if (!c.req.header("Origin")) return c.json({ error: "origin required" }, 403);
  await next();
});

history.get("/", async (c) => {
  const symbols = [
    ...new Set(
      (c.req.query("symbols") ?? "")
        .split(",")
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean),
    ),
  ];
  if (!symbols.length || symbols.length > MAX_SYMBOLS || !symbols.every((s) => SYMBOL_RE.test(s)))
    return c.json({ error: "invalid symbols" }, 400);

  const out: Record<string, Series> = {};
  const todo: string[] = [];
  for (const s of symbols) {
    if (MONEY_MARKET.has(s)) continue; // $1.00 every day; the browser knows
    const hit = memory.get(s);
    if (hit && hit.exp > now()) out[s] = hit.s;
    else todo.push(s);
  }
  const f = budgeted(outbound, UPSTREAM_BUDGET);
  const fetched = await Promise.all(todo.map((s) => yahooSeries(s, f)));
  todo.forEach((s, i) => {
    const series = fetched[i];
    if (!series) return;
    out[s] = series;
    memory.set(s, { s: series, exp: now() + HISTORY_TTL_MS });
  });
  return c.json({ history: out, missing: symbols.filter((s) => !out[s] && !MONEY_MARKET.has(s)) });
});
