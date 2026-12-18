import { describe, expect, test } from "bun:test";
import { emptyRules } from "../portfolio/classify";
import type { Account, Position } from "../portfolio/types";
import { lookThrough } from "./exposure";
import type { FundsDoc } from "./funds";

const doc: FundsDoc = {
  v: 1,
  built: "2026-12-17",
  funds: {
    GROW: {
      name: "Growth Fund",
      asOf: "2026-09-30",
      mix: { stocks: 1, bonds: 0, cash: 0, other: 0 },
      sectors: { tech: 0.6, health: 0.4 },
      top: [
        { n: "NVIDIA Corp", t: "NVDA", s: "tech", w: 0.1 },
        { n: "Eli Lilly & Co", t: "LLY", s: "health", i: "Pharmaceutical preparations", w: 0.05 },
      ],
      count: 100,
    },
    BALX: {
      name: "Balanced Fund",
      asOf: "2026-06-30",
      mix: { stocks: 0.5, bonds: 0.5, cash: 0, other: 0 },
      sectors: { financials: 1 },
      top: [{ n: "Acme Bank", s: "financials", w: 0.5 }],
      count: 2,
    },
    SPY: {
      name: "S&P 500",
      asOf: "2026-09-30",
      mix: { stocks: 1, bonds: 0, cash: 0, other: 0 },
      sectors: { tech: 1 },
      top: [{ n: "NVIDIA Corp", t: "NVDA", s: "tech", w: 0.08 }],
      count: 500,
    },
  },
  stocks: { LLY: { s: "health", i: "Pharmaceutical preparations" }, MCD: { s: "discretionary", i: "Eating places (retail)" } },
};

const pos = (ticker: string, value: number, security: Partial<Position["security"]> = {}): Position => ({
  id: ticker,
  security: { ticker, ...security },
  value,
});
const acct = (id: string, positions: Position[], extra: Partial<Account> = {}): Account => ({
  id,
  name: id,
  institution: "",
  source: "plaid",
  type: "investment",
  taxBucket: "brokerage",
  asOf: "2026-12-17",
  positions,
  ...extra,
});

describe("look-through", () => {
  test("funds by their sectors, stocks by Plaid's, companies merged across both", () => {
    const r = lookThrough(
      [
        acct("a", [
          pos("GROW", 1000, { plaidType: "etf" }),
          pos("NVDA", 500, { plaidType: "equity", plaidSector: "Electronic Technology", name: "NVIDIA Corp" }),
          pos("SPOT", 200, { plaidType: "equity", plaidSector: "Technology Services" }),
          pos("BALX", 400, { plaidType: "mutual fund" }),
        ]),
      ],
      emptyRules(),
      doc,
    );
    expect(r.bySector).toMatchObject({ tech: 1100, health: 400, communication: 200, financials: 200, unknown: 0 });
    expect(r.stocks).toBe(1900);
    const nvda = r.companies.find((c) => c.ticker === "NVDA")!;
    expect(nvda).toMatchObject({ value: 600, direct: 500, funds: { GROW: 100 } });
    expect(r.companies[0].ticker).toBe("NVDA");
    expect(r.oldestReport).toBe("2026-06-30");
  });

  test("stock funds not looked through count as not classified and are listed", () => {
    const rules = { ...emptyRules(), overrides: { "t:ZZZF": { mix: { us_stocks: 1 } } } };
    const r = lookThrough([acct("a", [pos("ZZZF", 300, { plaidType: "etf" })])], rules, doc);
    expect(r.bySector.unknown).toBe(300);
    expect(r.missing).toEqual({ ZZZF: 300 });
  });

  test("a TSP fund looks through its index-fund stand-in; excluded accounts and private stock stay out", () => {
    const r = lookThrough(
      [
        acct("tsp", [pos("TSP:C", 1000, { name: "TSP C Fund" })], { source: "manual" }),
        acct("hidden", [pos("GROW", 9999, { plaidType: "etf" })], { excluded: true }),
        acct("co", [{ id: "g", security: { name: "Acme Widgets Shares" }, value: 4000, fixedMix: { private: 1 }, illiquid: true }], {
          source: "manual",
        }),
      ],
      emptyRules(),
      doc,
    );
    expect(r.bySector.tech).toBe(1000);
    expect(r.stocks).toBe(1000);
    expect(r.privateValue).toBe(4000);
  });

  test("a stock synced before Plaid sectors takes the funds' sector; Plaid's industry name wins", () => {
    const r = lookThrough(
      [
        acct("direct", [
          pos("LLY", 300, { plaidType: "equity", name: "Eli Lilly and Company" }),
          pos("MCD", 100, { plaidType: "equity", name: "McDonald's Corp", plaidIndustry: "Restaurants" }),
        ]),
        acct("fund", [pos("GROW", 1000, { plaidType: "etf" })]),
      ],
      emptyRules(),
      doc,
    );
    expect(r.bySector.unknown).toBe(0);
    expect(r.bySector.discretionary).toBe(100);
    const lly = r.companies.find((c) => c.ticker === "LLY")!;
    expect(lly).toMatchObject({ sector: "health", industry: "Pharmaceutical preparations", direct: 300, value: 350 });
    expect(r.companies.find((c) => c.ticker === "MCD")).toMatchObject({ sector: "discretionary", industry: "Restaurants" });
  });
});
