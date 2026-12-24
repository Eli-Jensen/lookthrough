import { describe, expect, test } from "bun:test";
import { emptyRules } from "../portfolio/classify";
import { tspPriceKey } from "../portfolio/manual";
import type { Account, Position } from "../portfolio/types";
import type { FundLook, FundsDoc } from "./funds";
import { canList, outsideCsv, outsideIndex } from "./outside";

const fund = (asOf: string, stocks = 1): FundLook => ({
  name: "Example",
  asOf,
  mix: { stocks, bonds: 1 - stocks, cash: 0, other: 0 },
  sectors: {},
  top: [],
  count: 1,
});
const doc = {
  v: 1,
  built: "2026-12-24",
  funds: { ONE: fund("2026-09-30"), VXF: fund("2026-08-31"), BND: fund("2026-01-31", 0) },
  stocks: { MIDC: { s: "health" } },
  // SMLA and SMLB are two share classes of one company.
  held: {
    BIGC: { ONE: 0.5 },
    MIDC: { ONE: 0.01, VXF: 0.1 },
    SMLA: { ONE: 0.02 },
    SMLB: { ONE: 0.02 },
    "~FARAWAY": { ONE: 0.03 },
    "~BOUGHT": { ONE: 0.04 },
  },
  names: { BIGC: "Big Co", MIDC: "Mid Co", SMLA: "=Small, Inc", "~FARAWAY": "Faraway Ltd", "~BOUGHT": "Bought Co" },
  gone: ["~BOUGHT"],
  sp500: { asOf: "2026-12-24", tickers: ["BIGC", "BIGC.B"] },
} satisfies FundsDoc;
const pos = (ticker: string, value: number, plaidType = "equity", name = ticker): Position => ({
  id: ticker,
  security: { ticker, name, plaidType },
  value,
});
const acct = (positions: Position[], extra: Partial<Account> = {}): Account => ({
  id: "a",
  name: "a",
  institution: "",
  source: "plaid",
  type: "investment",
  taxBucket: "brokerage",
  asOf: "2026-12-24",
  positions,
  ...extra,
});

describe("outside the S&P 500", () => {
  const o = outsideIndex(
    [
      acct([pos("ONE", 1000, "etf"), pos("MIDC", 200), pos("BIGC", 900), pos("BIGC.B", 900), pos("BND", 500, "etf")]),
      acct([pos("ONE", 1000, "etf"), pos("FRWY", 5, "equity", "Faraway Limited"), pos(tspPriceKey("S"), 100, "etf")], { id: "b" }),
      acct([pos("ALONE", 7777)], { id: "x", excluded: true }),
    ],
    emptyRules(),
    doc,
  );

  test("adds direct holdings to each fund's share, once per company, leaving out members and delisted ones", () => {
    expect(o.rows.map((r) => [r.key, r.value, r.direct])).toEqual([
      ["MIDC", 230, 200],
      ["~FARAWAY", 65, 5],
      ["SMLA", 40, 0],
    ]);
    expect(o.rows[0]).toMatchObject({ sector: "health", funds: { ONE: 20, "TSP S Fund": 10 } });
    expect(o.rows[1].ticker).toBe("FRWY");
    expect(o).toMatchObject({ total: 335, direct: 205, throughFunds: 130, gone: 80, unchecked: {}, oldestReport: "2026-08-31" });
    expect(o.byFund).toEqual([
      { via: "ONE", value: 2000, outside: 120, companies: 3 },
      { via: "TSP S Fund", value: 100, outside: 10, companies: 1 },
    ]);
    expect(o.byFund.reduce((t, f) => t + f.outside, 0)).toBe(o.throughFunds);
  });

  test("names stock funds with no list on file", () => {
    const rules = { ...emptyRules(), overrides: { "t:ZZZF": { mix: { us_stocks: 1 } } } };
    expect(outsideIndex([acct([pos("ZZZF", 50, "etf")])], rules, doc)).toMatchObject({ total: 0, unchecked: { ZZZF: 50 } });
  });

  test("the CSV quotes names, defuses formulas and totals each column", () => {
    const lines = outsideCsv(o, 1000).split("\n");
    expect(lines[0]).toBe("Ticker,Company,Total $,% of assets,Held directly $,Through ONE $,Through TSP S Fund $");
    expect(lines[3]).toBe(`SMLA,"'=Small, Inc",40.00,4.0000,0,40.00,0`);
    expect(lines.at(-1)).toBe(",Total,335.00,33.5000,205.00,120.00,10.00");
  });

  test("needs names and an index list", () => {
    expect(canList(doc)).toBe(true);
    expect(canList({ ...doc, names: undefined })).toBe(false);
    expect(canList({ ...doc, sp500: undefined })).toBe(false);
    expect(canList(null)).toBe(false);
  });
});
