import { describe, expect, test } from "bun:test";
import { classify, emptyRules, type Rules } from "./classify";
import { summarize } from "./summary";
import { type Account, displayTicker, type Position } from "./types";

const pos = (id: string, ticker: string | undefined, value: number, extra: Partial<Position> = {}): Position => ({
  ...extra,
  id,
  security: { ticker, name: ticker ?? id, ...extra.security },
  value,
});

const acct = (id: string, positions: Position[], extra: Partial<Account> = {}): Account => ({
  id,
  name: id,
  institution: "Test",
  source: "plaid",
  type: "investment",
  taxBucket: "brokerage",
  positions,
  asOf: "2026-12-14",
  ...extra,
});

describe("classify", () => {
  const r = emptyRules();
  test("defaults beat Plaid's flag (T-bill ETF Plaid doesn't call cash)", () => {
    expect(classify(pos("a", "SGOV", 1, { security: { plaidType: "etf", plaidCashEquivalent: false } }), r)).toMatchObject({
      mix: { cash: 1 },
      how: "default",
    });
  });
  test("Plaid type when there's no default", () => {
    expect(classify(pos("a", "ZZZZ", 1, { security: { plaidType: "equity" } }), r)).toMatchObject({ mix: { us_stocks: 1 }, how: "plaid" });
    expect(classify(pos("a", "ZZZY", 1, { security: { plaidType: "cash" } }), r).mix).toEqual({ cash: 1 });
  });
  test("unknown fund goes to review", () => {
    expect(classify(pos("a", "ZZZX", 1, { security: { plaidType: "mutual fund" } }), r).how).toBe("unknown");
  });
  test("override fixes a wrong ticker by Plaid security id, then defaults apply to the right one", () => {
    const rules: Rules = { ...emptyRules(), overrides: { "p:sec-1": { ticker: "SHLD" } } };
    const p = pos("a", "SHLDQ", 1, { security: { plaidSecurityId: "sec-1", plaidType: "etf" } });
    expect(classify(p, rules)).toMatchObject({ mix: { us_stocks: 1 }, how: "default" });
  });
  test("override mix wins; the user's cash list adds and removes", () => {
    const rules: Rules = { overrides: { "t:VTI": { mix: { us_stocks: 0.5, bonds: 0.5 } } }, cash: { add: ["JPST"], remove: ["SGOV"] } };
    expect(classify(pos("a", "VTI", 1), rules)).toMatchObject({ mix: { us_stocks: 0.5, bonds: 0.5 }, how: "override" });
    expect(classify(pos("a", "JPST", 1), rules)).toMatchObject({ mix: { cash: 1 }, how: "your-cash-list" });
    expect(classify(pos("a", "SGOV", 1, { security: { plaidType: "etf" } }), rules).how).toBe("unknown");
  });
  test("template mix applies to untickered positions", () => {
    expect(classify(pos("a", undefined, 1, { fixedMix: { private: 1 } }), emptyRules())).toMatchObject({
      mix: { private: 1 },
      how: "template",
    });
  });
});

describe("summarize", () => {
  test("net worth, cash, merged holdings, liabilities, exclusions, review", () => {
    const accounts: Account[] = [
      acct("brokerage", [pos("1", "VTI", 600), pos("2", "SGOV", 300), pos("3", "ZZZX", 100, { security: { plaidType: "mutual fund" } })]),
      acct("ira", [pos("1", "VTI", 400)], { taxBucket: "traditional" }),
      acct("card", [], { type: "credit", owed: 250, taxBucket: "none" }),
      acct("hidden", [pos("1", "VTI", 9999)], { excluded: true }),
    ];
    const s = summarize(accounts, emptyRules(), "2026-12-14");
    expect(s).toMatchObject({ assets: 1400, liabilities: 250, netWorth: 1150, cash: 300 });
    expect(s.byClass).toMatchObject({ us_stocks: 1000, cash: 300, other: 100 });
    expect(s.byTax).toMatchObject({ brokerage: 1000, traditional: 400 });
    const vti = s.holdings.find((h) => h.key === "VTI")!;
    expect(vti.value).toBe(1000);
    expect(vti.accounts.map((a) => a.id)).toEqual(["brokerage", "ira"]);
    expect(s.review.map((r) => r.reason)).toEqual(["unclassified"]);
  });

  test("illiquid value counts in assets and is reported", () => {
    const s = summarize(
      [acct("p", [pos("g", undefined, 5000, { fixedMix: { private: 1 }, illiquid: true })], { source: "manual" })],
      emptyRules(),
      "2026-12-14",
    );
    expect(s).toMatchObject({ assets: 5000, illiquid: 5000 });
    expect(s.byClass.private).toBe(5000);
  });
});

describe("linked accounts without holdings", () => {
  const linked = (id: string, value: number, plaid = {}) =>
    acct(id, [{ id: "balance", security: { name: `${id} balance`, plaidSecurityId: `balance-${id}` }, value }], {
      plaid: { itemId: "i", accountId: id, type: "investment", holdingsShared: true, ...plaid },
    });
  const review = (a: Account) => summarize([a], emptyRules(), "2026-12-22").review;

  test("an empty account isn't flagged", () => {
    expect(review(linked("old 401k", 0))).toEqual([]);
  });
  test("one with money is, with its institution and balance", () => {
    expect(review(linked("ira", 1110))).toMatchObject([{ reason: "no-holdings", label: "Test · ira: only a total balance", value: 1110 }]);
  });
  test("a balance that never arrived is still flagged", () => {
    const [r] = review(linked("ira", 0, { balanceMissing: true }));
    expect(r).toMatchObject({ reason: "no-holdings", label: "Test · ira: no balance or holdings" });
    expect(r.value).toBeUndefined();
  });
});

describe("cost basis", () => {
  test("adds up across accounts, and is dropped when any part lacks one", () => {
    const s = summarize(
      [
        acct("a", [pos("1", "VTI", 600, { costBasis: 500 }), pos("2", "SGOV", 300, { costBasis: 300 })]),
        acct("b", [pos("1", "VTI", 400, { costBasis: 350.004 }), pos("2", "SGOV", 100)]),
      ],
      emptyRules(),
      "2026-12-17",
    );
    expect(s.holdings.find((h) => h.key === "VTI")!.costBasis).toBe(850);
    expect(s.holdings.find((h) => h.key === "SGOV")!.costBasis).toBeUndefined();
  });
});

describe("display", () => {
  test("readable tickers", () => {
    expect(displayTicker("TSP:C")).toBe("TSP C Fund");
    expect(displayTicker("TSP:L2050")).toBe("TSP L2050");
    expect(displayTicker("TSP:LINCOME")).toBe("TSP L Income");
    expect(displayTicker("XMR-USD")).toBe("XMR");
    expect(displayTicker("BRK.B")).toBe("BRK.B");
  });
});

describe("classify by quote type", () => {
  test("a stock with no Plaid type uses the price source's type, after the defaults", () => {
    const r = emptyRules();
    expect(classify(pos("a", "ACME", 1, { security: { quoteType: "equity" } }), r)).toMatchObject({ mix: { us_stocks: 1 }, how: "quote" });
    expect(classify(pos("a", "TSM", 1, { security: { quoteType: "equity" } }), r)).toMatchObject({ mix: { intl_stocks: 1 } });
    expect(classify(pos("a", "ZZMMF", 1, { security: { quoteType: "moneymarket" } }), r)).toMatchObject({ mix: { cash: 1 }, how: "quote" });
    expect(classify(pos("a", "ZZETF", 1, { security: { quoteType: "etf" } }), r).how).toBe("unknown");
    expect(classify(pos("a", "VTI", 1, { security: { quoteType: "etf" } }), r).how).toBe("default");
  });
});
