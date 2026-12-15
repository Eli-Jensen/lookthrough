import { describe, expect, test } from "bun:test";
import { DEFAULT_TICKERS, DEFAULTS_AS_OF, FOREIGN_STOCKS, MIX_TICKERS, TICKER_LISTS, TSP_FUNDS } from "./defaults";
import { ASSET_CLASSES, type Mix, normalizeTicker } from "./types";

const VALID = new Set<string>(ASSET_CLASSES);
const stockShare = (m: Mix) => (m.us_stocks ?? 0) + (m.intl_stocks ?? 0);

function expectValidMix(name: string, m: Mix) {
  const entries = Object.entries(m);
  expect(entries.length, name).toBeGreaterThan(0);
  for (const [k, v] of entries) {
    expect(VALID.has(k), `${name}: ${k}`).toBe(true);
    expect(v, `${name}: ${k}`).toBeGreaterThan(0);
    expect(v, `${name}: ${k}`).toBeLessThanOrEqual(1);
  }
  const sum = entries.reduce((a, [, v]) => a + (v ?? 0), 0);
  expect(Math.abs(sum - 1), `${name} sums to ${sum}`).toBeLessThan(1e-9);
}

function expectNormalized(key: string) {
  expect(normalizeTicker(key), key).toBe(key);
  expect(key, key).toBe(key.toUpperCase());
  expect(key).not.toMatch(/[\s/*]/);
}

describe("defaults", () => {
  test("as-of date is a date", () => {
    expect(DEFAULTS_AS_OF).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  test("every mix sums to 1 with only valid classes", () => {
    for (const [k, v] of Object.entries(DEFAULT_TICKERS)) {
      if (typeof v === "string") expect(VALID.has(v), k).toBe(true);
      else expectValidMix(k, v);
    }
    for (const [k, m] of Object.entries(TSP_FUNDS)) expectValidMix(k, m);
  });

  test("every key is normalized", () => {
    for (const k of Object.keys(DEFAULT_TICKERS)) expectNormalized(k);
    for (const k of FOREIGN_STOCKS) expectNormalized(k);
    for (const k of Object.keys(TSP_FUNDS)) expect(k.startsWith("TSP:"), k).toBe(true);
  });

  test("no ticker appears in two categories", () => {
    const seen = new Map<string, string>();
    const add = (k: string, where: string) => {
      const prev = seen.get(k);
      expect(prev, `${k} in both ${prev} and ${where}`).toBeUndefined();
      seen.set(k, where);
    };
    for (const [cls, list] of Object.entries(TICKER_LISTS)) for (const k of list) add(k, cls);
    for (const k of Object.keys(MIX_TICKERS)) add(k, "mix");
    for (const k of FOREIGN_STOCKS) add(k, "FOREIGN_STOCKS");
    expect(Object.keys(DEFAULT_TICKERS).length).toBe(seen.size - FOREIGN_STOCKS.size);
  });

  test("spot checks", () => {
    const expected: Record<string, string> = {
      SPAXX: "cash",
      SGOV: "cash",
      BOXX: "cash",
      JPST: "bonds",
      BND: "bonds",
      BNDX: "bonds",
      VTI: "us_stocks",
      FZROX: "us_stocks",
      SCHD: "us_stocks",
      SHLD: "us_stocks",
      VXUS: "intl_stocks",
      FZILX: "intl_stocks",
      NORW: "intl_stocks",
      VNQ: "real_estate",
      VNQI: "real_estate",
      O: "real_estate",
      IBIT: "crypto",
      "XMR-USD": "crypto",
      GLD: "other",
    };
    for (const [k, cls] of Object.entries(expected)) expect(DEFAULT_TICKERS[k] as unknown, k).toBe(cls);
    expect(TSP_FUNDS["TSP:G"]).toEqual({ cash: 1 });
    expect(TSP_FUNDS["TSP:I"]).toEqual({ intl_stocks: 1 });
    expect(FOREIGN_STOCKS.has("TSM")).toBe(true);
    expect(FOREIGN_STOCKS.has("AAPL")).toBe(false);
  });

  test("global and balanced funds are mixes", () => {
    const vt = DEFAULT_TICKERS.VT as Mix;
    expect(vt.us_stocks).toBeGreaterThan(0.5);
    expect(vt.intl_stocks).toBeGreaterThan(0.3);
    expect(stockShare(DEFAULT_TICKERS.VBIAX as Mix)).toBeCloseTo(0.6, 9);
    expect(stockShare(DEFAULT_TICKERS.VTINX as Mix)).toBeLessThan(stockShare(DEFAULT_TICKERS.VFIFX as Mix));
  });

  test("TSP L funds get more conservative as the date nears", () => {
    const order = ["LINCOME", ...[2030, 2035, 2040, 2045, 2050, 2055, 2060, 2065, 2070, 2075].map((y) => `L${y}`)];
    const shares = order.map((name) => stockShare(TSP_FUNDS[`TSP:${name}`]!));
    for (let i = 1; i < shares.length; i++) expect(shares[i]!, order[i]).toBeGreaterThanOrEqual(shares[i - 1]!);
    const [income, l2030, l2075] = [shares[0]!, shares[1]!, shares[shares.length - 1]!];
    expect(l2075).toBeGreaterThan(l2030);
    expect(l2030).toBeGreaterThan(income);
  });
});
