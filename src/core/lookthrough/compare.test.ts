import { describe, expect, test } from "bun:test";
import { emptyRules } from "../portfolio/classify";
import { summarize } from "../portfolio/summary";
import type { Account, Position } from "../portfolio/types";
import { compare } from "./compare";
import { lookThrough } from "./exposure";
import { feeReport } from "./fees";
import type { FundsDoc } from "./funds";

const all = { stocks: 1, bonds: 0, cash: 0, other: 0 };
const doc: FundsDoc = {
  v: 1,
  built: "2026-12-18",
  funds: {
    VTI: {
      name: "US",
      asOf: "2026-09-30",
      mix: all,
      sectors: { tech: 0.4, health: 0.3, energy: 0.3 },
      top: [
        { n: "Acme Chips", t: "ACHP", s: "tech", w: 0.2 },
        { n: "Big Oil", t: "BOIL", s: "energy", w: 0.1 },
      ],
      count: 3000,
    },
    GROW: {
      name: "Growth",
      asOf: "2026-09-30",
      mix: all,
      sectors: { tech: 1 },
      top: [{ n: "Acme Chips", t: "ACHP", s: "tech", w: 0.5 }],
      count: 100,
    },
  },
  fees: { VTI: 0.0003, GROW: 0.005, FZROX: 0, SPAXX: 0.0042, DUP: 0.01 },
};
const pos = (ticker: string | undefined, value: number, security: Partial<Position["security"]> = {}): Position => ({
  id: ticker ?? "x",
  security: { ticker, ...security },
  value,
});
const acct = (positions: Position[], extra: Partial<Account> = {}): Account => ({
  id: "a",
  name: "A",
  institution: "",
  source: "plaid",
  type: "investment",
  taxBucket: "brokerage",
  asOf: "2026-12-18",
  positions,
  ...extra,
});
const rules = emptyRules();

describe("compare with one fund", () => {
  const run = (accounts: Account[]) =>
    compare(summarize(accounts, rules, "2026-12-18"), lookThrough(accounts, rules, doc, Number.POSITIVE_INFINITY), "VTI", doc.funds.VTI);

  test("sectors, companies and asset classes, yours minus the fund's", () => {
    // $1,000 in VTI, $1,000 in a tech fund, $2,000 cash.
    const c = run([acct([pos("VTI", 1000), pos("GROW", 1000, { plaidType: "equity" }), pos("SGOV", 2000)])]);
    const s = Object.fromEntries(c.sectors.map((x) => [x.key, x]));
    expect(s.tech.mine).toBeCloseTo(0.7);
    expect(s.tech.diff).toBeCloseTo(0.3);
    expect(s.health.diff).toBeCloseTo(-0.15);
    expect(c.sectors[0].key).toBe("tech");
    expect(c.moved).toBeCloseTo(0.3);
    expect(c.companies.map((x) => [x.key, Math.round(x.diff * 1000) / 1000])).toEqual([
      ["ACHP", 0.15],
      ["BOIL", -0.05],
    ]);
    const k = Object.fromEntries(c.classes.map((x) => [x.key, x]));
    expect(k.us_stocks).toMatchObject({ mine: 0.5, theirs: 1 });
    expect(k.cash).toMatchObject({ mine: 0.5, theirs: 0 });
  });

  test("holding only the fund is no difference at all", () => {
    const c = run([acct([pos("VTI", 1000)])]);
    expect(c.moved).toBeCloseTo(0);
    expect(c.companies).toEqual([]);
  });

  test("what a fund couldn't classify isn't counted as a difference", () => {
    const accounts = [acct([pos("VTI", 1000)])];
    const partly = { ...doc.funds.VTI, sectors: { tech: 0.32, health: 0.24, energy: 0.24, unknown: 0.2 } };
    const look = lookThrough(accounts, rules, doc, Number.POSITIVE_INFINITY);
    expect(compare(summarize(accounts, rules, "2026-12-18"), look, "VT", partly).moved).toBeCloseTo(0);
  });

  test("no stocks: nothing to move, no NaN", () => {
    const c = run([acct([pos("SGOV", 1000)])]);
    expect(c.moved).toBe(0);
    expect(c.sectors.every((x) => Number.isFinite(x.diff))).toBe(true);
  });
});

describe("fund fees", () => {
  test("ratio times value, merged across accounts, most expensive first", () => {
    const r = feeReport(
      [acct([pos("VTI", 10_000, { plaidType: "etf" }), pos("GROW", 1000, { plaidType: "etf" })]), acct([pos("VTI", 10_000)], { id: "b" })],
      rules,
      doc,
    );
    expect(r.rows.map((x) => [x.label, x.value, Math.round(x.cost * 100) / 100])).toEqual([
      ["VTI", 20_000, 6],
      ["GROW", 1000, 5],
    ]);
    expect(r.cost).toBeCloseTo(11);
    expect(r.ratio).toBeCloseTo(11 / 21_000);
  });

  test("a zero-fee fund counts, at zero; money market funds and TSP funds have fees too", () => {
    const r = feeReport(
      [acct([pos("FZROX", 1000, { plaidType: "mutual fund" }), pos("SPAXX", 1000, { plaidType: "cash" }), pos("TSP:C", 10_000)])],
      rules,
      doc,
    );
    expect(r.rows.map((x) => x.label)).toEqual(["SPAXX", "TSP C Fund", "FZROX"]);
    expect(r.rows[2].cost).toBe(0);
    expect(r.value).toBe(12_000);
  });

  test("stocks and left-out accounts don't count; a fund with no fee on file is reported", () => {
    const r = feeReport(
      [
        acct([pos("DUP", 1000, { plaidType: "equity" }), pos("NEWF", 500, { plaidType: "etf" }), pos("XMR-USD", 50), pos(undefined, 20)]),
        acct([pos("GROW", 1000)], { id: "b", excluded: true }),
      ],
      rules,
      doc,
    );
    expect(r.rows).toEqual([]);
    expect(r.unknown).toEqual([{ key: "NEWF", label: "NEWF", value: 500 }]);
    expect(r.ratio).toBe(0);
  });
});
