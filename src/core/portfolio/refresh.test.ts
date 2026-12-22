import { describe, expect, test } from "bun:test";
import type { PlaidItem } from "./plaid";
import { autoPull, isOutdated, KEPT_FOR_BUTTON, logPull, oldestFirst, PULLS_PER_DAY, refreshState } from "./refresh";

const NOW = Date.parse("2026-12-22T18:00:00Z");
const MIN = 60_000;
const ago = (mins: number) => new Date(NOW - mins * MIN).toISOString();
const item = (extra: Partial<PlaidItem> = {}): PlaidItem => ({
  itemId: "i",
  accessToken: "access-sandbox-1",
  env: "sandbox",
  institution: "Test",
  createdAt: ago(9999),
  products: ["investments"],
  lastSync: ago(300),
  ...extra,
});

describe("refreshState", () => {
  test("an investment connection can get new numbers", () => {
    expect(refreshState(item(), NOW)).toEqual({ kind: "pull", canPull: true, pullsLeft: PULLS_PER_DAY });
  });
  test("a bank connection only reads what Plaid has", () => {
    expect(refreshState(item({ products: ["transactions"] }), NOW)).toMatchObject({ kind: "check", canPull: false });
  });
  test("after a pull: half an hour until the next, a check in between, nothing within a minute", () => {
    const it = item({ pulls: [ago(10)], lastSync: ago(10) });
    expect(refreshState(it, NOW)).toEqual({ kind: "check", canPull: true, pullsLeft: PULLS_PER_DAY - 1, nextPull: NOW + 20 * MIN });
    expect(refreshState({ ...it, lastSync: ago(0.5) }, NOW).kind).toBe("wait");
    expect(refreshState(item({ pulls: [ago(30)] }), NOW).kind).toBe("pull");
  });
  test("the daily allowance frees up as pulls pass 24 hours", () => {
    const pulls = [1400, 1200, 900, 600, 300, 100].map(ago);
    expect(refreshState(item({ pulls }), NOW)).toMatchObject({ kind: "check", pullsLeft: 0, nextPull: NOW + 40 * MIN });
    expect(refreshState(item({ pulls: [ago(1441), ...pulls.slice(1)] }), NOW)).toMatchObject({ kind: "pull", pullsLeft: 1 });
  });
  test("a refusal that won't change soon stops pulls for a day; a passing failure doesn't", () => {
    const at = ago(60);
    expect(refreshState(item({ pullError: { code: "CREDITS_EXHAUSTED", at } }), NOW)).toMatchObject({
      kind: "check",
      nextPull: NOW + 23 * 60 * MIN,
    });
    expect(refreshState(item({ pullError: { code: "INSTITUTION_DOWN", at } }), NOW).kind).toBe("pull");
  });
  test("logging a pull drops the ones older than a day", () => {
    expect(logPull(item({ pulls: [ago(2000), ago(60)] }), NOW).pulls).toEqual([ago(60), ago(0)]);
  });
});

describe("autoPull", () => {
  const HR = 60;
  test("pulls when the numbers are over four hours old", () => {
    expect(autoPull(item({ dataAsOf: ago(5 * HR) }), NOW)).toBe(true);
    expect(autoPull(item(), NOW)).toBe(true); // age unknown
    expect(autoPull(item({ dataAsOf: ago(3 * HR) }), NOW)).toBe(false);
  });
  test("a recent pull counts even if the institution's date didn't move", () => {
    expect(autoPull(item({ dataAsOf: ago(30 * HR), pulls: [ago(2 * HR)] }), NOW)).toBe(false);
  });
  test("never for a bank, and leaves some of the day's pulls for the button", () => {
    expect(autoPull(item({ products: ["transactions"], dataAsOf: ago(50 * HR) }), NOW)).toBe(false);
    const used = Array.from({ length: PULLS_PER_DAY - KEPT_FOR_BUTTON }, (_, i) => ago((20 - i) * HR));
    expect(autoPull(item({ dataAsOf: ago(20 * HR), pulls: used }), NOW)).toBe(false);
    expect(autoPull(item({ dataAsOf: ago(20 * HR), pulls: used.slice(1) }), NOW)).toBe(true);
  });
});

test("outdated: a day for investments, two for a bank, by the institution's date over our check", () => {
  expect(isOutdated(item({ dataAsOf: ago(25 * 60), lastSync: ago(1) }), NOW)).toBe(true);
  expect(isOutdated(item({ dataAsOf: ago(23 * 60) }), NOW)).toBe(false);
  const bank = { products: ["transactions"] };
  expect(isOutdated(item({ ...bank, dataAsOf: ago(47 * 60) }), NOW)).toBe(false);
  expect(isOutdated(item({ ...bank, dataAsOf: ago(49 * 60) }), NOW)).toBe(true);
});

test("connections needing a refresh come first, then the oldest", () => {
  const at = (itemId: string, hours: number, extra: Partial<PlaidItem> = {}) => item({ itemId, dataAsOf: ago(hours * 60), ...extra });
  const failed = { error: { code: "ITEM_LOGIN_REQUIRED", message: "Sign in again", at: ago(1) } } as Partial<PlaidItem>;
  const bank = { products: ["transactions"] };
  const items = [at("fresh", 1), at("bank", 40, bank), at("failed", 2, failed), at("old", 30), at("oldest", 90)];
  expect(oldestFirst(items, NOW).map((i) => i.itemId)).toEqual(["oldest", "old", "failed", "bank", "fresh"]);
});
