import { describe, expect, test } from "bun:test";
import { checkTargets, drift, hasTargets, targetTotal } from "./targets";

const byClass = { cash: 1000, us_stocks: 6000, intl_stocks: 3000, bonds: 0, real_estate: 0, crypto: 0, private: 0, other: 0 };

describe("targets", () => {
  test("must add up to 100, each 0-100", () => {
    expect(checkTargets({ us_stocks: 60, intl_stocks: 30, bonds: 10 })).toBeNull();
    expect(checkTargets({ us_stocks: 60, intl_stocks: 30 })).toBe("Targets add up to 90%; they need to add up to 100%.");
    expect(checkTargets({ us_stocks: 120, cash: -20 })).toBe("Each target is a percent from 0 to 100.");
    expect(targetTotal({ us_stocks: 33.33, intl_stocks: 33.33, bonds: 33.34 })).toBe(100);
    expect(hasTargets({ v: 1, pct: { cash: 50 } })).toBe(false);
  });

  test("drift: points and dollars off target, including targeted classes you don't hold yet", () => {
    const rows = drift(byClass, 10_000, { us_stocks: 60, intl_stocks: 30, bonds: 10 });
    expect(rows.map((r) => [r.c, r.actual, r.target, Math.round(r.diff), Math.round(r.dollars)])).toEqual([
      ["cash", 10, 0, 10, 1000],
      ["us_stocks", 60, 60, 0, 0],
      ["intl_stocks", 30, 30, 0, 0],
      ["bonds", 0, 10, -10, -1000],
    ]);
  });
});
