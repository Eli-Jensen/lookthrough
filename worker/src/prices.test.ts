import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { app } from "./index";
import { setFetch } from "./outbound";
import { clearPriceCache, setClock, TTL_MS, toStooq, toYahoo, USER_AGENT } from "./prices";

const env = { ALLOWED_ORIGINS: "https://lookthrough.example", FIREBASE_PROJECT_ID: "demo-lookthrough" };
const NOW = Date.UTC(2026, 11, 15, 18, 0, 0);
// 2026-12-15 14:30 America/New_York (gmtoffset -18000)
const MARKET_TIME = Date.UTC(2026, 11, 15, 19, 30, 0) / 1000;

type Route = (url: URL) => Response | Promise<Response>;
let calls: { url: string; init: RequestInit }[];
let route: Route;

const yahoo = (price: number, extra: Record<string, unknown> = {}) =>
  Response.json({
    chart: {
      result: [{ meta: { regularMarketPrice: price, regularMarketTime: MARKET_TIME, gmtoffset: -18000, currency: "USD", ...extra } }],
      error: null,
    },
  });

const TSP_CSV = [
  "Date,L Income,L 2030,L 2035,L 2040,L 2045,L 2050,L 2055,L 2060,L 2065,L 2070,L 2075,G Fund,F Fund,C Fund,S Fund,I Fund",
  "2026-12-11,26.1,50.2,15.3,57.4,16.5,34.6,17.7,17.8,17.9,12.1,,19.01,20.02,99.03,88.04,44.05",
  "2026-12-12,26.2,50.3,15.4,57.5,16.6,34.7,17.8,17.9,18.0,12.2,,19.02,20.03,99.50,88.10,44.10",
  "2026-12-10,26.0,50.1,15.2,57.3,16.4,34.5,17.6,17.7,17.8,12.0,10.5,19.00,20.01,98.00,87.00,44.00",
].join("\n");

beforeEach(() => {
  calls = [];
  clearPriceCache();
  setClock(() => NOW);
  route = (u) => {
    if (u.hostname === "query1.finance.yahoo.com") return yahoo(100);
    if (u.hostname === "api.coingecko.com") return Response.json({ monero: { usd: 210.5, last_updated_at: NOW / 1000 } });
    if (u.hostname === "www.tsp.gov") return new Response(TSP_CSV);
    if (u.hostname === "stooq.com") return new Response("Symbol,Date,Time,Close\nVTI.US,2026-12-12,22:00:09,301.25\n");
    return new Response("nope", { status: 404 });
  };
  setFetch(async (url, init = {}) => {
    calls.push({ url, init });
    return route(new URL(url));
  });
});
afterEach(() => {
  setFetch();
  setClock();
});

async function get(symbols: string, origin: string | null = "https://lookthrough.example") {
  const headers: Record<string, string> = origin ? { Origin: origin } : {};
  const r = await app.request(`/prices?symbols=${encodeURIComponent(symbols)}`, { headers }, env);
  return { status: r.status, json: await r.json(), headers: r.headers };
}
const hosts = () => calls.map((c) => new URL(c.url).hostname);

describe("prices: validation", () => {
  test("refuses requests with no Origin (browser-only, not an open proxy)", async () => {
    expect((await get("VTI", null)).status).toBe(403);
    expect(calls.length).toBe(0);
  });
  test("rejects bad symbols, empty lists and more than 100", async () => {
    expect((await get("VTI;DROP")).status).toBe(400);
    expect((await get("")).status).toBe(400);
    expect((await get(",,")).status).toBe(400);
    expect((await get("THISSYMBOLISWAYTOOLONG1")).status).toBe(400);
    expect((await get("VTI,<script>")).status).toBe(400);
    expect((await get(Array.from({ length: 101 }, (_, i) => `S${i}`).join(","))).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  test("upper-cases, trims and de-duplicates", async () => {
    const r = await get(" vti , VTI,vti");
    expect(r.status).toBe(200);
    expect(Object.keys(r.json.prices)).toEqual(["VTI"]);
    expect(calls).toHaveLength(1);
  });

  test("foreign origin refused; no-store on success", async () => {
    expect((await get("VTI", "https://evil.example")).status).toBe(403);
    const r = await get("VTI");
    expect(r.headers.get("Cache-Control")).toBe("no-store");
    expect(r.headers.get("Access-Control-Allow-Origin")).toBe("https://lookthrough.example");
  });
});

describe("prices: providers", () => {
  test("passes on what Yahoo says a symbol is", async () => {
    route = () => yahoo(50, { instrumentType: "EQUITY" });
    const r = await get("ACME");
    expect(r.json.prices.ACME).toEqual({ price: 50, asOf: "2026-12-15", source: "yahoo", kind: "equity" });
  });

  test("routes by symbol shape: stock → Yahoo, crypto → CoinGecko, TSP → tsp.gov, money market → fixed", async () => {
    const r = await get("VTI,XMR-USD,TSP:G,SPAXX");
    expect(r.status).toBe(200);
    expect(r.json.missing).toEqual([]);
    expect(r.json.prices).toEqual({
      VTI: { price: 100, asOf: "2026-12-15", source: "yahoo" },
      "XMR-USD": { price: 210.5, asOf: "2026-12-15", source: "coingecko" },
      "TSP:G": { price: 19.02, asOf: "2026-12-12", source: "tsp" },
      SPAXX: { price: 1, asOf: "2026-12-15", source: "fixed" },
    });
    expect(hosts().sort()).toEqual(["api.coingecko.com", "query1.finance.yahoo.com", "www.tsp.gov"]);
    expect(calls.find((c) => c.url.includes("coingecko"))?.url).toContain("ids=monero&vs_currencies=usd");
    expect(calls.find((c) => c.url.includes("yahoo"))?.url).toBe(
      "https://query1.finance.yahoo.com/v8/finance/chart/VTI?range=5d&interval=1d",
    );
  });

  test("money market funds are priced at $1.00 without any upstream call", async () => {
    const r = await get("SPAXX,VMFXX,SWVXX,FDRXX");
    expect(calls).toHaveLength(0);
    for (const s of ["SPAXX", "VMFXX", "SWVXX", "FDRXX"])
      expect(r.json.prices[s]).toEqual({ price: 1, asOf: "2026-12-15", source: "fixed" });
  });

  test("sends an honest User-Agent, not a browser's", async () => {
    await get("VTI,BTC-USD,TSP:C");
    for (const c of calls) expect((c.init.headers as Record<string, string>)["User-Agent"]).toBe(USER_AGENT);
    expect(USER_AGENT).not.toMatch(/Mozilla|Chrome|Safari/);
  });

  test("BRK.B is asked of Yahoo as BRK-B but reported under the caller's symbol", async () => {
    const r = await get("BRK.B");
    expect(calls[0].url).toContain("/chart/BRK-B?");
    expect(r.json.prices["BRK.B"].source).toBe("yahoo");
    expect(toYahoo("VOD.L")).toBe("VOD.L");
    expect(toYahoo("^GSPC")).toBe("^GSPC");
    expect(toStooq("BRK.B")).toBe("brk-b.us");
    expect(toStooq("^GSPC")).toBeNull();
  });

  test("non-USD Yahoo quotes carry their currency", async () => {
    route = () => yahoo(1234, { currency: "GBp" });
    const r = await get("VOD.L");
    expect(r.json.prices["VOD.L"]).toEqual({ price: 1234, asOf: "2026-12-15", source: "yahoo", currency: "GBp" });
  });

  test("falls back to Stooq when Yahoo fails", async () => {
    const base = route;
    route = (u) => (u.hostname === "query1.finance.yahoo.com" ? new Response("rate limited", { status: 429 }) : base(u));
    const r = await get("VTI");
    expect(r.json.prices.VTI).toEqual({ price: 301.25, asOf: "2026-12-12", source: "stooq" });
    expect(calls.map((c) => c.url)).toEqual([
      "https://query1.finance.yahoo.com/v8/finance/chart/VTI?range=5d&interval=1d",
      "https://stooq.com/q/l/?s=vti.us&f=sd2t2c&h&e=csv",
    ]);
  });

  test("Yahoo network error and malformed JSON also fall back", async () => {
    const base = route;
    route = (u) => {
      if (u.hostname === "query1.finance.yahoo.com") throw new TypeError("network down");
      return base(u);
    };
    expect((await get("VTI")).json.prices.VTI.source).toBe("stooq");
    clearPriceCache();
    route = (u) => (u.hostname === "query1.finance.yahoo.com" ? new Response("{not json") : base(u));
    expect((await get("VTI")).json.prices.VTI.source).toBe("stooq");
  });

  test("when every provider fails the symbol lands in missing, never a 500", async () => {
    route = (u) =>
      u.hostname === "stooq.com" ? new Response("Symbol,Date,Time,Close\nZZZZ.US,N/D,N/D,N/D\n") : new Response("x", { status: 500 });
    const r = await get("ZZZZ,TSP:G,BTC-USD,VTI");
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ prices: {}, missing: ["ZZZZ", "TSP:G", "BTC-USD", "VTI"] });
  });

  test("unknown crypto codes skip CoinGecko and try Yahoo", async () => {
    const r = await get("FOO-USD");
    expect(hosts()).toEqual(["query1.finance.yahoo.com"]);
    expect(r.json.prices["FOO-USD"].source).toBe("yahoo");
  });

  test("CoinGecko down → Yahoo's crypto quote", async () => {
    const base = route;
    route = (u) => (u.hostname === "api.coingecko.com" ? new Response("x", { status: 429 }) : base(u));
    const r = await get("BTC-USD");
    expect(r.json.prices["BTC-USD"].source).toBe("yahoo");
  });

  test("TSP: newest dated row, L funds, latest non-blank value per fund, one download", async () => {
    const r = await get("TSP:C,TSP:LINCOME,TSP:L2030,TSP:L2075,TSP:I,TSP:X");
    expect(r.status).toBe(200);
    expect(r.json.prices).toEqual({
      "TSP:C": { price: 99.5, asOf: "2026-12-12", source: "tsp" },
      "TSP:LINCOME": { price: 26.2, asOf: "2026-12-12", source: "tsp" },
      "TSP:L2030": { price: 50.3, asOf: "2026-12-12", source: "tsp" },
      "TSP:L2075": { price: 10.5, asOf: "2026-12-10", source: "tsp" },
      "TSP:I": { price: 44.1, asOf: "2026-12-12", source: "tsp" },
    });
    expect(r.json.missing).toEqual(["TSP:X"]);
    expect(hosts()).toEqual(["www.tsp.gov"]);
  });

  test("TSP: US-style dates", async () => {
    route = () => new Response("Date,G Fund\n12/11/2026,19.01\n12/12/2026,19.02\n");
    expect((await get("TSP:G")).json.prices["TSP:G"]).toEqual({ price: 19.02, asOf: "2026-12-12", source: "tsp" });
  });

  test("caps upstream calls per request; the rest are reported missing", async () => {
    const symbols = Array.from({ length: 60 }, (_, i) => `T${i}`);
    route = () => yahoo(10);
    const r = await get(symbols.join(","));
    expect(r.status).toBe(200);
    expect(calls.length).toBeLessThanOrEqual(45);
    expect(Object.keys(r.json.prices).length + r.json.missing.length).toBe(60);
    expect(r.json.missing.length).toBeGreaterThan(0);
  });
});

describe("prices: cache", () => {
  test("second request within 15 minutes is served from isolate memory", async () => {
    await get("VTI,XMR-USD");
    expect(calls).toHaveLength(2);
    const r = await get("VTI,XMR-USD");
    expect(calls).toHaveLength(2);
    expect(r.json.prices.VTI.price).toBe(100);
  });

  test("entries expire after the TTL", async () => {
    await get("VTI");
    setClock(() => NOW + TTL_MS - 1);
    await get("VTI");
    expect(calls).toHaveLength(1);
    setClock(() => NOW + TTL_MS + 1);
    await get("VTI");
    expect(calls).toHaveLength(2);
  });

  test("misses are not cached", async () => {
    route = () => new Response("x", { status: 500 });
    await get("ZZZZ");
    const n = calls.length;
    await get("ZZZZ");
    expect(calls.length).toBe(2 * n);
  });

  test("Workers Cache API: written per symbol on a miss, read by a fresh isolate", async () => {
    const store = new Map<string, string>();
    const fake = {
      match: async (req: Request) => (store.has(req.url) ? new Response(store.get(req.url)) : undefined),
      put: async (req: Request, res: Response) => {
        expect(res.headers.get("Cache-Control")).toBe("max-age=900");
        store.set(req.url, await res.text());
      },
    };
    const g = globalThis as { caches?: unknown };
    const prev = g.caches;
    g.caches = { default: fake };
    try {
      await get("VTI,SPAXX");
      expect([...store.keys()]).toEqual(["http://localhost/__price-cache/v2/VTI"]); // fixed prices aren't cached
      clearPriceCache(); // new isolate: memory empty, edge cache warm
      const r = await get("VTI");
      expect(calls).toHaveLength(1);
      expect(r.json.prices.VTI).toEqual({ price: 100, asOf: "2026-12-15", source: "yahoo" });
    } finally {
      g.caches = prev;
    }
  });

  test("a broken Cache API never breaks the request", async () => {
    const g = globalThis as { caches?: unknown };
    const prev = g.caches;
    g.caches = {
      default: {
        match: async () => {
          throw new Error("boom");
        },
        put: async () => {
          throw new Error("boom");
        },
      },
    };
    try {
      const r = await get("VTI");
      expect(r.status).toBe(200);
      expect(r.json.prices.VTI.price).toBe(100);
    } finally {
      g.caches = prev;
    }
  });
});
