import { describe, expect, test } from "bun:test";
import type { Account } from "../portfolio/types";
import {
  bookAt,
  closeOn,
  compact,
  gapDays,
  historySymbols,
  type Point,
  pointFrom,
  repriceLinked,
  type Series,
  samePoint,
  upsert,
} from "./history";

const pt = (d: string, nw: number, extra: Partial<Point> = {}): Point => ({ d, nw, a: nw, l: 0, c: { us_stocks: nw }, ...extra });

describe("points", () => {
  test("from a summary, rounded to the dollar, zero classes left out", () => {
    const p = pointFrom(
      {
        netWorth: 1234.56,
        assets: 1500.4,
        liabilities: 265.84,
        byClass: { cash: 500.4, us_stocks: 1000, intl_stocks: 0, bonds: 0, real_estate: 0, crypto: 0, private: 0, other: 0 },
      },
      "2026-12-15",
    );
    expect(p).toEqual({ d: "2026-12-15", nw: 1235, a: 1500, l: 266, c: { cash: 500, us_stocks: 1000 } });
    expect(samePoint(p, { ...p, c: { ...p.c } })).toBe(true);
    expect(samePoint(p, { ...p, nw: 1236 })).toBe(false);
  });

  test("upsert replaces the day, keeps order, and never lets an estimate replace a real point", () => {
    let ps = upsert([], pt("2026-12-10", 1));
    ps = upsert(ps, pt("2026-12-08", 2));
    ps = upsert(ps, pt("2026-12-10", 3));
    expect(ps.map((p) => [p.d, p.nw])).toEqual([
      ["2026-12-08", 2],
      ["2026-12-10", 3],
    ]);
    expect(upsert(ps, pt("2026-12-10", 9, { est: true }))[1].nw).toBe(3);
    expect(upsert([pt("2026-12-10", 9, { est: true })], pt("2026-12-10", 4))[0]).toEqual(pt("2026-12-10", 4));
  });
});

describe("prices on a day", () => {
  const s: Series = [
    ["2026-12-08", 100],
    ["2026-12-09", 102],
    ["2026-12-11", 99],
  ];

  test("last close on or before the day", () => {
    expect(closeOn(s, "2026-12-07")).toBeUndefined();
    expect(closeOn(s, "2026-12-08")).toBe(100);
    expect(closeOn(s, "2026-12-10")).toBe(102); // market closed: carry the last close
    expect(closeOn(s, "2026-12-31")).toBe(99);
  });

  test("gap days are trading days strictly between two visits", () => {
    expect(gapDays({ VTI: s, BND: [["2026-12-10", 70]] }, "2026-12-08", "2026-12-11")).toEqual(["2026-12-09", "2026-12-10"]);
  });

  test("the day's book overrides only symbols with history", () => {
    const base = {
      VTI: { price: 300, asOf: "2026-12-15", source: "yahoo", kind: "etf" as const },
      SPAXX: { price: 1, asOf: "2026-12-15", source: "fixed" },
    };
    const b = bookAt(base, { VTI: s }, "2026-12-09");
    expect(b.VTI).toEqual({ price: 102, asOf: "2026-12-09", source: "yahoo", kind: "etf" });
    expect(b.SPAXX).toBe(base.SPAXX);
  });

  test("linked positions move with their ticker since they were last valued", () => {
    const acc: Account = {
      id: "plaid-1",
      name: "Brokerage",
      institution: "",
      source: "plaid",
      type: "investment",
      taxBucket: "brokerage",
      asOf: "2026-12-11",
      positions: [
        { id: "a", security: { ticker: "VTI" }, quantity: 10, value: 990 },
        { id: "b", security: { name: "Cash" }, value: 50 },
      ],
    };
    const [moved] = repriceLinked([acc], { VTI: s }, "2026-12-11", "2026-12-09");
    expect(moved.positions.map((p) => p.value)).toEqual([1020, 50]);
    const manual = { ...acc, source: "manual" as const };
    expect(repriceLinked([manual], { VTI: s }, "2026-12-11", "2026-12-09")[0]).toBe(manual);
  });
});

describe("compaction", () => {
  test("daily for a year, weekly to five years, monthly beyond; last point of each bucket wins", () => {
    const ps = [
      pt("2019-03-01", 1),
      pt("2019-03-20", 2), // same month, > 5y: keeps 03-20
      pt("2023-06-05", 3), // Monday
      pt("2023-06-09", 4), // same week, 1-5y: keeps 06-09
      pt("2026-12-01", 5),
      pt("2026-12-02", 6), // < 1y: both kept
    ];
    expect(compact(ps, "2026-12-15").map((p) => p.d)).toEqual(["2019-03-20", "2023-06-09", "2026-12-01", "2026-12-02"]);
  });
});

test("history symbols: no TSP prices (no history feed), no junk", () => {
  expect(historySymbols(["VTI", "TSP:C", "XMR-USD", "BRK.B", "VTI", "bad symbol"])).toEqual(["VTI", "XMR-USD", "BRK.B"]);
});
