import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { clearHistoryCache, setHistoryClock } from "./history";
import { app } from "./index";
import { setFetch } from "./outbound";

const env = { ALLOWED_ORIGINS: "https://lookthrough.example", FIREBASE_PROJECT_ID: "demo-lookthrough" };
const NOW = Date.UTC(2026, 11, 15, 18);
const day = (d: string) => Date.parse(`${d}T19:30:00Z`) / 1000; // 14:30 New York

let calls: string[];
beforeEach(() => {
  calls = [];
  clearHistoryCache();
  setHistoryClock(() => NOW);
  setFetch(async (url) => {
    calls.push(url);
    if (url.includes("NOPE")) return new Response("no", { status: 404 });
    return Response.json({
      chart: {
        result: [
          {
            meta: { gmtoffset: -18000 },
            timestamp: [day("2026-12-11"), day("2026-12-12"), day("2026-12-14"), day("2026-12-15")],
            indicators: { quote: [{ close: [100, 101.123456, null, 103] }] },
          },
        ],
      },
    });
  });
});
afterEach(() => {
  setFetch();
  setHistoryClock();
});

const get = async (symbols: string, origin: string | null = "https://lookthrough.example") => {
  const r = await app.request(`/history?symbols=${encodeURIComponent(symbols)}`, { headers: origin ? { Origin: origin } : {} }, env);
  return { status: r.status, json: (await r.json()) as { history: Record<string, [string, number][]>; missing: string[] } };
};

describe("history", () => {
  test("a year of daily closes per symbol, gaps dropped, money market skipped", async () => {
    const r = await get("VTI,brk.b,SPAXX,NOPE");
    expect(r.status).toBe(200);
    expect(r.json.history.VTI).toEqual([
      ["2026-12-11", 100],
      ["2026-12-12", 101.1235],
      ["2026-12-15", 103],
    ]);
    expect(r.json.history.SPAXX).toBeUndefined();
    expect(r.json.missing).toEqual(["NOPE"]);
    expect(calls.some((u) => u.includes("/chart/BRK-B?range=1y&interval=1d"))).toBe(true);
    expect(calls.some((u) => u.includes("SPAXX"))).toBe(false);
  });

  test("served from memory within six hours", async () => {
    await get("VTI");
    await get("VTI");
    expect(calls).toHaveLength(1);
  });

  test("needs an allowed Origin and sane symbols", async () => {
    expect((await get("VTI", null)).status).toBe(403);
    expect((await get("VTI", "https://evil.example")).status).toBe(403);
    expect((await get("TSP:G")).status).toBe(400);
    expect((await get("")).status).toBe(400);
  });
});
