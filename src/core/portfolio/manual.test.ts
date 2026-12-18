import { describe, expect, test } from "bun:test";
import {
  type Grant,
  latest,
  type ManualSpec,
  materialize,
  monthsBetween,
  priceKeys,
  staleness,
  unstampedValueTickers,
  vestedQuantity,
} from "./manual";

const prices = {
  VTI: { price: 300, asOf: "2026-12-14", source: "test" },
  "TSP:C": { price: 100, asOf: "2026-12-14", source: "test" },
  "TSP:G": { price: 20, asOf: "2026-12-14", source: "test" },
  "XMR-USD": { price: 150, asOf: "2026-12-14", source: "test" },
};

describe("history", () => {
  test("latest picks the newest entry on or before a date", () => {
    const h = [{ date: "2026-01-01" }, { date: "2026-06-01" }, { date: "2026-03-01" }];
    expect(latest(h)?.date).toBe("2026-06-01");
    expect(latest(h, "2026-04-15")?.date).toBe("2026-03-01");
    expect(latest(h, "2025-12-31")).toBeUndefined();
  });
  test("staleness uses the template's cadence", () => {
    const spec: ManualSpec = { template: "cash", history: [{ date: "2026-10-01", balance: 10 }] };
    expect(staleness(spec, "2026-10-20").stale).toBe(false);
    expect(staleness(spec, "2026-12-14")).toEqual({ days: 74, stale: true });
  });
});

describe("templates", () => {
  test("cash balance is cash", () => {
    const m = materialize({ template: "cash", history: [{ date: "2026-12-01", balance: 1234.567 }] }, {});
    expect(m.positions).toEqual([{ id: "cash", security: { name: "Cash" }, value: 1234.57, fixedMix: { cash: 1 } }]);
    expect(m.asOf).toBe("2026-12-01");
  });

  test("investment holdings use live prices, then stored ones", () => {
    const m = materialize(
      {
        template: "investment",
        history: [
          {
            date: "2026-12-01",
            holdings: [
              { ticker: "vti", quantity: 10, price: 250 },
              { ticker: "ZZZZ", quantity: 2, price: 5 },
              { name: "Stable value fund", value: 500 },
            ],
            cash: 12.5,
          },
        ],
      },
      prices,
    );
    expect(m.positions.map((p) => [p.security.ticker ?? p.security.name, p.value])).toEqual([
      ["VTI", 3000],
      ["ZZZZ", 10],
      ["Stable value fund", 500],
      ["Cash", 12.5],
    ]);
    expect(m.unpriced).toEqual(["ZZZZ"]);
  });

  test("TSP splits traditional and Roth and prices shares", () => {
    const m = materialize(
      { template: "tsp", history: [{ date: "2026-12-01", funds: { C: { shares: 10 }, G: { balance: 400 } }, rothPercent: 25 }] },
      prices,
    );
    const by = Object.fromEntries(m.positions.map((p) => [p.id, [p.value, p.taxBucket]]));
    expect(by).toEqual({
      "tsp-G": [300, "traditional"],
      "tsp-G-roth": [100, "roth"],
      "tsp-C": [750, "traditional"],
      "tsp-C-roth": [250, "roth"],
    });
    expect(priceKeys({ template: "tsp", history: [{ date: "2026-12-01", funds: { C: { shares: 1 }, G: { balance: 1 } } }] })).toEqual([
      "TSP:C",
    ]);
  });

  test("crypto quantity × live price, falling back to an entered price", () => {
    expect(
      materialize({ template: "crypto", history: [{ date: "2026-12-01", coin: "xmr", quantity: 2 }] }, prices).positions[0].value,
    ).toBe(300);
    const m = materialize({ template: "crypto", history: [{ date: "2026-12-01", coin: "ABC", quantity: 3, price: 2 }] }, prices);
    expect(m.positions[0].value).toBe(6);
    expect(m.unpriced).toEqual(["ABC-USD"]);
  });

  test("home is real estate and illiquid; a loan is owed", () => {
    const home = materialize({ template: "real", kind: "home", history: [{ date: "2026-01-01", value: 400000 }] }, {});
    expect(home.positions[0]).toMatchObject({ value: 400000, fixedMix: { real_estate: 1 }, illiquid: true });
    const loan = materialize({ template: "liability", kind: "loan", history: [{ date: "2026-01-01", balance: 9000, rate: 5 }] }, {});
    expect(loan).toMatchObject({ positions: [], owed: 9000, rate: 5 });
  });
});

describe("private company stock", () => {
  const g = (over: Partial<Grant>): Grant => ({
    id: "a",
    type: "rsu",
    quantity: 4800,
    vestStart: "2024-01-15",
    cliffMonths: 12,
    vestMonths: 48,
    ...over,
  });

  test("monthsBetween counts whole months", () => {
    expect(monthsBetween("2024-01-15", "2025-01-14")).toBe(11);
    expect(monthsBetween("2024-01-15", "2025-01-15")).toBe(12);
    expect(monthsBetween("2024-01-31", "2024-02-29")).toBe(0);
  });

  test("cliff then monthly vesting, capped at the grant", () => {
    expect(vestedQuantity(g({}), "2025-01-14")).toBe(0);
    expect(vestedQuantity(g({}), "2025-01-15")).toBe(1200);
    expect(vestedQuantity(g({}), "2026-01-20")).toBe(2400);
    expect(vestedQuantity(g({}), "2030-01-01")).toBe(4800);
    expect(vestedQuantity(g({ vestMonths: 0 }), "2020-01-01")).toBe(4800);
  });

  test("vested value counts (illiquid); unvested is reported, not counted; options are the spread", () => {
    const spec: ManualSpec = {
      template: "private",
      company: "Acme Widgets",
      grants: [g({ id: "r" }), g({ id: "o", type: "iso", quantity: 1000, strike: 4, vestMonths: 0 })],
      history: [
        { date: "2025-06-01", fmv: 5, source: "409a" },
        { date: "2026-06-01", fmv: 10, source: "409a" },
      ],
    };
    const m = materialize(spec, {}, "2026-01-20");
    // On 2026-01-20 the newest FMV on or before that date is $5.
    expect(m.positions.map((p) => [p.id, p.quantity, p.value, p.illiquid])).toEqual([
      ["grant-r", 2400, 12000, true],
      ["grant-o", 1000, 1000, true],
    ]);
    expect(m.unvestedValue).toBe(12000);
    expect(m.positions[0].fixedMix).toEqual({ private: 1 });
  });

  test("underwater options are worth zero, not negative", () => {
    const m = materialize(
      {
        template: "private",
        company: "Acme Widgets",
        grants: [g({ type: "nso", strike: 20, vestMonths: 0 })],
        history: [{ date: "2026-01-01", fmv: 10, source: "409a" }],
      },
      {},
    );
    expect(m.positions[0].value).toBe(0);
  });
});

describe("TSP balances without TSP share prices", () => {
  test("each fund moves with its index fund since the entry; G stays flat; L funds blend", () => {
    const now = {
      SPY: { price: 110, asOf: "2026-12-14", source: "t" },
      AGG: { price: 99, asOf: "2026-12-14", source: "t" },
      VTI: { price: 120, asOf: "2026-12-14", source: "t" },
      VXUS: { price: 100, asOf: "2026-12-14", source: "t" },
      AGGX: { price: 1, asOf: "2026-12-14", source: "t" },
    };
    const m = materialize(
      {
        template: "tsp",
        history: [
          {
            date: "2026-11-01",
            funds: { G: { balance: 1000 }, C: { balance: 1000 }, F: { balance: 1000 }, L2050: { balance: 1000 } },
            proxyPrices: { SPY: 100, AGG: 100, VTI: 100, VXUS: 100 },
          },
        ],
      },
      now,
    );
    const v = Object.fromEntries(m.positions.map((p) => [p.id, [p.value, !!p.estimated]]));
    expect(v["tsp-G"]).toEqual([1000, false]);
    expect(v["tsp-C"]).toEqual([1100, true]);
    expect(v["tsp-F"]).toEqual([990, true]);
    expect(v["tsp-L2050"][0]).toBeGreaterThan(1000);
    expect(v["tsp-L2050"][0]).toBeLessThan(1200);
    expect(m.unpriced).toEqual([]);
  });

  test("without saved index prices the balance stays as entered", () => {
    const m = materialize({ template: "tsp", history: [{ date: "2026-11-01", funds: { C: { balance: 500 } } }] }, {});
    expect(m.positions[0]).toMatchObject({ value: 500 });
    expect(m.positions[0].estimated).toBeUndefined();
    expect(priceKeys({ template: "tsp", history: [{ date: "2026-11-01", funds: { C: { balance: 500 }, I: { balance: 1 } } }] })).toEqual([
      "SPY",
      "VXUS",
    ]);
  });
});

describe("investment entries", () => {
  test("bonds quoted per $100 and CUSIPs keep the file's value", () => {
    const m = materialize(
      {
        template: "investment",
        history: [
          {
            date: "2026-12-14",
            holdings: [
              { ticker: "912828ZZ9", name: "US T-bill", quantity: 1000, price: 99.5, value: 995 },
              { ticker: "VTI", quantity: 20, price: 250, value: 5000 },
            ],
          },
        ],
      },
      { VTI: { price: 300, asOf: "2026-12-15", source: "t" }, "912828ZZ9": { price: 50, asOf: "2026-12-15", source: "t" } },
    );
    expect(m.positions.map((p) => p.value)).toEqual([995, 6000]);
    expect(m.unpriced).toEqual([]);
    expect(
      priceKeys({ template: "investment", history: [{ date: "2026-12-14", holdings: [{ ticker: "912828ZZ9", quantity: 1, value: 1 }] }] }),
    ).toEqual([]);
  });
});

describe("holdings entered as a dollar value", () => {
  const spec = (h: Record<string, unknown>): ManualSpec => ({
    template: "investment",
    history: [{ date: "2026-12-14", holdings: [{ ticker: "VTI", ...h }] }],
  });

  test("move with the ticker from the price they were entered at", () => {
    const m = materialize(spec({ value: 1000, valuePrice: 250 }), prices);
    expect(m.positions[0].value).toBe(1200); // VTI went 250 → 300
    expect(m.positions[0].price).toBe(300);
    expect(m.unpriced).toEqual([]);
  });

  test("stay as entered until they have an entry price", () => {
    expect(materialize(spec({ value: 1000 }), prices).positions[0].value).toBe(1000);
  });

  test("stay as entered and are flagged when the ticker has no price today", () => {
    const m = materialize(spec({ value: 1000, valuePrice: 250 }), {});
    expect(m.positions[0].value).toBe(1000);
    expect(m.unpriced).toEqual(["VTI"]);
  });

  test("need a stamp only when they have a quoted ticker and no entry price yet", () => {
    expect(unstampedValueTickers(spec({ value: 1000 }))).toEqual(["VTI"]);
    expect(unstampedValueTickers(spec({ value: 1000, valuePrice: 250 }))).toEqual([]);
    expect(unstampedValueTickers(spec({ quantity: 3 }))).toEqual([]);
    expect(
      unstampedValueTickers({ template: "investment", history: [{ date: "2026-12-14", holdings: [{ ticker: "912828ZZ9", value: 1 }] }] }),
    ).toEqual([]);
  });
});

describe("private shares you own", () => {
  test("count in full at the FMV and carry their total cost", () => {
    const spec: ManualSpec = {
      template: "private",
      company: "Acme Widgets",
      grants: [{ id: "s", type: "shares", quantity: 1000, vestStart: "2026-12-17", cliffMonths: 0, vestMonths: 0, cost: 2500 }],
      history: [{ date: "2026-12-17", fmv: 4, source: "409a" }],
    };
    const m = materialize(spec, {}, "2026-12-17");
    expect(m.positions.map((p) => [p.quantity, p.value, p.costBasis])).toEqual([[1000, 4000, 2500]]);
    expect(m.unvestedValue).toBe(0);
  });

  test("RSUs still vesting don't get a cost basis", () => {
    const spec: ManualSpec = {
      template: "private",
      company: "Acme Widgets",
      grants: [{ id: "r", type: "rsu", quantity: 4800, vestStart: "2024-01-15", cliffMonths: 12, vestMonths: 48, cost: 1 }],
      history: [{ date: "2026-01-01", fmv: 5, source: "409a" }],
    };
    expect(materialize(spec, {}, "2026-01-20").positions[0].costBasis).toBeUndefined();
  });
});
