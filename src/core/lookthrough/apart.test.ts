import { describe, expect, test } from "bun:test";
import { emptyRules } from "../portfolio/classify";
import { tspPriceKey } from "../portfolio/manual";
import type { Account, Position } from "../portfolio/types";
import { canCompare, directStocks, isCovered } from "./apart";
import type { FundLook, FundsDoc } from "./funds";

const fund = (asOf: string): FundLook => ({
  name: "Example",
  asOf,
  mix: { stocks: 1, bonds: 0, cash: 0, other: 0 },
  sectors: { tech: 1 },
  top: [],
  count: 1,
});
const doc: FundsDoc = {
  v: 1,
  built: "2026-12-22",
  funds: { SPY: fund("2026-09-30"), VXF: fund("2026-08-31"), VXUS: fund("2026-07-31") },
  stocks: { BIGC: { s: "health" } },
  held: { BIGC: { SPY: 0.05 }, MIDC: { VXF: 0.01 }, "~FARAWAY": { VXUS: 0.02 } },
};
const stock = (ticker: string | undefined, value: number, name?: string): Position => ({
  id: ticker ?? name!,
  security: { ticker, name, plaidType: "equity" },
  value,
});
const etf = (ticker: string, value: number): Position => ({ id: ticker, security: { ticker, plaidType: "etf" }, value });
const acct = (id: string, positions: Position[], extra: Partial<Account> = {}): Account => ({
  id,
  name: id,
  institution: "",
  source: "plaid",
  type: "investment",
  taxBucket: "brokerage",
  asOf: "2026-12-22",
  positions,
  ...extra,
});
const run = (accounts: Account[], owned = accounts, rules = emptyRules()) => directStocks(accounts, owned, rules, doc);

describe("stocks outside funds", () => {
  test("by the S&P 500, the funds you own, or any fund on file", () => {
    const r = run([
      acct("a", [stock("BIGC", 100), stock("MIDC", 200), stock("ALONE", 300), etf("VXUS", 1000)]),
      acct("b", [stock("ALONE", 50), stock(undefined, 40, "Faraway Ltd.")]),
    ]);
    expect(r.stocks.map((s) => [s.key, s.value])).toEqual([
      ["ALONE", 350],
      ["MIDC", 200],
      ["BIGC", 100],
      ["~FARAWAY", 40],
    ]);
    expect(r.total).toBe(690);
    const outside = (by: Parameters<typeof isCovered>[1]) => r.stocks.filter((s) => !isCovered(s, by)).map((s) => s.key);
    expect(outside("mine")).toEqual(["ALONE", "MIDC"]);
    expect(outside("sp500")).toEqual(["ALONE", "MIDC", "~FARAWAY"]);
    expect(outside("all")).toEqual(["ALONE"]);
    expect(r.stocks[3]).toMatchObject({ mine: { VXUS: 20 }, through: 20, holders: ["VXUS"] });
    expect(r.stocks[2].sector).toBe("health");
    expect(r.oldestReport).toBe("2026-07-31");
  });

  test("a stock with a ticker is still found by name when the report's company had none", () => {
    expect(run([acct("a", [stock("FRWY", 10, "Faraway Ltd")])]).stocks[0].holders).toEqual(["VXUS"]);
  });

  test("TSP funds count through their stand-ins, and filtering stocks keeps every fund you own", () => {
    const tsp = acct("tsp", [etf(tspPriceKey("S"), 1000)]);
    const a = acct("a", [stock("MIDC", 200)]);
    const [s] = run([a], [a, tsp]).stocks;
    expect(s.through).toBe(10);
    expect(isCovered(s, "mine")).toBe(true);
  });

  test("excluded accounts stay out; stock funds not on file are named", () => {
    const rules = { ...emptyRules(), overrides: { "t:ZZZF": { mix: { us_stocks: 1 } } } };
    const r = run([acct("a", [etf("ZZZF", 5)]), acct("x", [stock("ALONE", 9), etf("VXF", 9)], { excluded: true })], undefined, rules);
    expect(r).toMatchObject({ stocks: [], total: 0, unchecked: ["ZZZF"] });
  });

  test("today's index list beats the index fund's last report", () => {
    const now = { ...doc, sp500: { asOf: "2026-12-24", tickers: ["MIDC"] } };
    const a = [acct("a", [stock("BIGC", 100), stock("MIDC", 200)])];
    expect(directStocks(a, a, emptyRules(), now).stocks.map((s) => [s.key, s.sp500])).toEqual([
      ["MIDC", true],
      ["BIGC", false],
    ]);
  });

  test("needs full lists and an S&P 500 fund", () => {
    expect(canCompare(doc)).toBe(true);
    expect(canCompare(null)).toBe(false);
    expect(canCompare({ ...doc, held: undefined })).toBe(false);
    expect(canCompare({ ...doc, funds: { VXF: doc.funds.VXF } })).toBe(false);
  });
});
