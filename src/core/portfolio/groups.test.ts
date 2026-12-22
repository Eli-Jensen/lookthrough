import { describe, expect, test } from "bun:test";
import { emptyRules } from "./classify";
import { accountSorts, groupAccounts, hasHoldings, topHoldings } from "./groups";
import { summarize } from "./summary";
import type { Account, Position } from "./types";

const pos = (id: string, ticker: string | undefined, value: number): Position => ({ id, security: { ticker, name: ticker ?? id }, value });
const acct = (name: string, positions: Position[], extra: Partial<Account> = {}): Account => ({
  id: name.toLowerCase(),
  name,
  institution: "Test",
  source: "plaid",
  type: "investment",
  taxBucket: "brokerage",
  positions,
  asOf: "2026-12-14",
  ...extra,
});
const owed = (name: string, amount: number, extra: Partial<Account> = {}) => acct(name, [], { type: "credit", owed: amount, ...extra });

const BY_VALUE = [{ id: "value", dir: "desc" as const }];
const rules = emptyRules();
const sum = (accounts: Account[]) => summarize(accounts, rules, "2026-12-18");
const names = (g: { rows: { account: Account }[] }) => g.rows.map((r) => r.account.name);

describe("groupAccounts", () => {
  const s = sum([
    acct("beta", [pos("1", "VTI", 300)]),
    acct("Alpha", [pos("1", "VTI", 100)]),
    acct("Gamma", [pos("1", "VTI", 800)]),
    owed("Visa", 50),
    owed("Loan", 150, { type: "loan" }),
  ]);

  test("splits what you own from what you owe, and the shares add up to 100% of net worth", () => {
    const [a, l] = groupAccounts(s, BY_VALUE);
    expect([a.id, a.total, l.id, l.total]).toEqual(["assets", 1200, "liabilities", 200]);
    expect(a.share).toBeCloseTo(1.2);
    expect(l.share).toBeCloseTo(-0.2);
    expect(a.rows[0].share).toBeCloseTo(0.8);
    expect(l.rows[0]).toMatchObject({ amount: 150 });
    expect(l.rows[0].share).toBeCloseTo(-0.15);
  });

  test("sorts by value, largest first, or by name ignoring case", () => {
    expect(groupAccounts(s, BY_VALUE).map(names)).toEqual([
      ["Gamma", "beta", "Alpha"],
      ["Loan", "Visa"],
    ]);
    expect(groupAccounts(s, [{ id: "name", dir: "asc" }]).map(names)).toEqual([
      ["Alpha", "beta", "Gamma"],
      ["Loan", "Visa"],
    ]);
  });

  test("out-of-date accounts come first, oldest at the top, unless sorted by when they were updated", () => {
    const at: Record<string, string> = { beta: "2026-12-10", Alpha: "2026-12-05T09:00:00Z", Gamma: "2026-12-18" };
    const order = (id: string) =>
      names(
        groupAccounts(
          s,
          [{ id, dir: "desc" }],
          (a) => at[a.name],
          (a) => a.name !== "Gamma",
        )[0],
      );
    expect(order("value")).toEqual(["Alpha", "beta", "Gamma"]);
    expect(order("updated")).toEqual(["Gamma", "beta", "Alpha"]);
  });

  test("sorts by several columns, and by when each account was updated", () => {
    const by = (...ids: string[]) =>
      groupAccounts(
        s,
        ids.map((id) => ({ id, dir: id === "updated" ? "desc" : "asc" })),
        (a) => (a.name === "Alpha" ? "2026-12-22T10:00:00Z" : "2026-12-01"),
      ).map(names);
    expect(by("kind", "name")[1]).toEqual(["Visa", "Loan"]); // credit card, then loan
    expect(by("updated", "value")[0]).toEqual(["Alpha", "beta", "Gamma"]);
  });

  test("the saved sort: older single choices still work, unknown columns are ignored", () => {
    expect(accountSorts({ v: 1 })).toEqual(BY_VALUE);
    expect(accountSorts({ v: 1, accountSort: "name" })).toEqual([{ id: "name", dir: "asc" }]);
    expect(accountSorts({ v: 1, accountSort: "name", accountSorts: [{ id: "gone", dir: "asc" }, ...BY_VALUE] })).toEqual(BY_VALUE);
  });

  test("an account left out of totals is listed without a share", () => {
    const [a] = groupAccounts(sum([acct("In", [pos("1", "VTI", 100)]), acct("Out", [pos("1", "VTI", 900)], { excluded: true })]), BY_VALUE);
    expect(a.total).toBe(100);
    expect(a.share).toBe(1);
    expect(a.rows.map((r) => [r.account.name, r.amount, r.share])).toEqual([
      ["Out", 900, undefined],
      ["In", 100, 1],
    ]);
  });

  test("no shares when net worth isn't positive", () => {
    const [a, l] = groupAccounts(sum([acct("A", [pos("1", "VTI", 100)]), owed("Loan", 500)]), BY_VALUE);
    expect([a.share, a.rows[0].share, l.share, l.rows[0].share]).toEqual([undefined, undefined, undefined, undefined]);
  });
});

describe("topHoldings", () => {
  test("largest first as shares of the account, the rest summed up", () => {
    const a = acct(
      "A",
      [10, 40, 20, 5, 15, 7, 3].map((v, i) => pos(String(i), `T${v}`, v)),
    );
    const t = topHoldings(a, rules);
    expect(t.top.map((h) => [h.ticker, h.share])).toEqual([
      ["T40", 0.4],
      ["T20", 0.2],
      ["T15", 0.15],
      ["T10", 0.1],
      ["T7", 0.07],
    ]);
    expect(t).toMatchObject({ more: 2, moreValue: 8, moreShare: 0.08 });
  });

  test("the same security held twice counts once; empty positions are skipped", () => {
    const t = topHoldings(
      acct("A", [pos("roth", "TSP:C", 30), pos("trad", "TSP:C", 50), pos("g", "TSP:G", 20), pos("x", "TSP:F", 0)]),
      rules,
    );
    expect(t.top.map((h) => [h.ticker, h.value])).toEqual([
      ["TSP:C", 80],
      ["TSP:G", 20],
    ]);
    expect(t.more).toBe(0);
  });

  test("only investment accounts with known holdings can be opened", () => {
    expect(hasHoldings(acct("A", [pos("1", "VTI", 1)]))).toBe(true);
    expect(hasHoldings(acct("A", [pos("balance", undefined, 1)]))).toBe(false);
    expect(hasHoldings(acct("A", [pos("1", undefined, 1)], { type: "cash" }))).toBe(false);
    expect(hasHoldings(acct("A", []))).toBe(false);
  });
});
