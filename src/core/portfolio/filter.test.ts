import { describe, expect, test } from "bun:test";
import { emptyRules } from "./classify";
import { filterAccounts, noFilter, type PortfolioFilter } from "./filter";
import { summarize } from "./summary";
import type { Account, Position } from "./types";

const pos = (ticker: string, value: number, extra: Partial<Position> = {}): Position => ({
  id: ticker,
  security: { ticker, name: `${ticker} name` },
  value,
  ...extra,
});
const acct = (id: string, institution: string, positions: Position[], extra: Partial<Account> = {}): Account => ({
  id,
  name: id,
  institution,
  source: "plaid",
  type: "investment",
  taxBucket: "brokerage",
  positions,
  asOf: "2026-12-22",
  ...extra,
});
const accounts = [
  acct("a", "Acme", [pos("VTI", 100), pos("SGOV", 50)]),
  acct("b", "Acme", [pos("VTI", 30), pos("MIXD", 10, { fixedMix: { us_stocks: 0.6, bonds: 0.4 } })], { taxBucket: "roth" }),
  acct("c", "", [pos("TSP:C", 7), pos("TSP:G", 3, { taxBucket: "roth" })], { taxBucket: "traditional" }),
  acct("card", "Acme", [], { type: "credit", owed: 40, taxBucket: "none" }),
];
const total = (f: Partial<PortfolioFilter>) =>
  summarize(filterAccounts(accounts, emptyRules(), { ...noFilter(), ...f }), emptyRules(), "2026-12-22").assets;

describe("filterAccounts", () => {
  test("nothing chosen keeps everything, debts included", () => {
    expect(filterAccounts(accounts, emptyRules(), noFilter())).toEqual(accounts);
  });
  test("by account, by institution, and by institution left blank", () => {
    expect(total({ accounts: ["a"] })).toBe(150);
    expect(total({ institutions: ["Acme"] })).toBe(190);
    expect(total({ institutions: [""] })).toBe(10);
  });
  test("by class: a mixed fund is kept whole", () => {
    expect(total({ classes: ["bonds"] })).toBe(10);
    expect(total({ classes: ["cash"] })).toBeGreaterThanOrEqual(50);
  });
  test("by tax treatment, where part of an account can differ from the rest", () => {
    expect(total({ taxes: ["roth"] })).toBe(43);
    expect(total({ taxes: ["traditional"] })).toBe(7);
  });
  test("by text: ticker, name, or the ticker as it's shown", () => {
    expect(total({ text: " vti " })).toBe(130);
    expect(total({ text: "sgov name" })).toBe(50);
    expect(total({ text: "TSP C Fund" })).toBe(7);
  });
  test("choices in one list widen, lists together narrow; debts and emptied accounts drop out", () => {
    const f = { ...noFilter(), accounts: ["a", "b", "card"], taxes: ["roth" as const] };
    expect(filterAccounts(accounts, emptyRules(), f).map((a) => a.id)).toEqual(["b"]);
    expect(total({ accounts: ["a", "b"], text: "VTI" })).toBe(130);
  });
});
