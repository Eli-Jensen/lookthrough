import { describe, expect, test } from "bun:test";
import { inRange, moneyShort, nearest, niceTicks, segments } from "./chart";

describe("chart helpers", () => {
  test("nice ticks cover the range with round steps", () => {
    expect(niceTicks(103_000, 187_000)).toEqual([100_000, 125_000, 150_000, 175_000, 200_000]);
    expect(niceTicks(0, 1)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(niceTicks(500, 500).length).toBeGreaterThan(1);
  });

  test("estimated stretches become dashed runs; same-style segments join", () => {
    const s = segments([
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 2 },
      { x: 3, y: 3, est: true },
      { x: 4, y: 4, est: true },
      { x: 5, y: 5 },
    ]);
    expect(s.map((r) => r.est)).toEqual([false, true]);
    expect(s[0].d).toBe("M0.0,0.0 L1.0,1.0 L2.0,2.0");
    expect(s[1].d).toBe("M2.0,2.0 L3.0,3.0 L4.0,4.0 L5.0,5.0");
  });

  test("nearest point and ranges", () => {
    expect(nearest([0, 10, 20], 14)).toBe(1);
    expect(nearest([0, 10, 20], 16)).toBe(2);
    expect(nearest([], 3)).toBe(-1);
    const ps = [{ d: "2026-01-01" }, { d: "2026-11-20" }, { d: "2026-12-14" }];
    expect(inRange(ps, "2026-12-15", 30).map((p) => p.d)).toEqual(["2026-11-20", "2026-12-14"]);
    expect(inRange(ps, "2026-12-15", 0)).toHaveLength(3);
    expect(moneyShort(1_234_567)).toBe("$1.2M");
  });
});
