import { describe, expect, test } from "bun:test";
import { type Column, nextSort, type SortKey, sortRows } from "./sort";

interface Row {
  n: string;
  c: string;
  v?: number;
}
const cols: Column<Row>[] = [
  { id: "n", label: "Name", kind: "text", get: (r) => r.n },
  { id: "c", label: "Class", kind: "text", get: (r) => r.c },
  { id: "v", label: "Value", kind: "number", get: (r) => r.v },
];
const [name, , value] = cols;
const rows: Row[] = [
  { n: "b", c: "Stocks", v: 5 },
  { n: "A", c: "Cash", v: 1 },
  { n: "d", c: "Stocks" },
  { n: "c", c: "Cash", v: 9 },
  { n: "e", c: "Stocks", v: 7 },
];
const order = (keys: SortKey[]) =>
  sortRows(rows, keys, cols)
    .map((r) => r.n)
    .join("");

describe("sortRows", () => {
  test("by one column, ignoring case; unknown values last in both directions", () => {
    expect(order([{ id: "n", dir: "asc" }])).toBe("Abcde");
    expect(order([{ id: "v", dir: "desc" }])).toBe("cebAd");
    expect(order([{ id: "v", dir: "asc" }])).toBe("Abecd");
  });
  test("by several columns, each with its own direction", () => {
    expect(
      order([
        { id: "c", dir: "asc" },
        { id: "v", dir: "desc" },
      ]),
    ).toBe("cAebd");
    expect(
      order([
        { id: "c", dir: "desc" },
        { id: "v", dir: "asc" },
      ]),
    ).toBe("bedAc");
  });
  test("no keys, or a column that's gone, keeps the order; the input isn't changed", () => {
    expect(order([])).toBe("bAdce");
    expect(order([{ id: "gone", dir: "asc" }])).toBe("bAdce");
    expect(rows[0].n).toBe("b");
  });
});

describe("nextSort", () => {
  test("a plain choice replaces the sort, then reverses it", () => {
    const one = nextSort([{ id: "n", dir: "asc" }], value, false);
    expect(one).toEqual([{ id: "v", dir: "desc" }]);
    expect(nextSort(one, value, false)).toEqual([{ id: "v", dir: "asc" }]);
  });
  test("adding appends, reverses, then removes; the last column can't be removed", () => {
    const a = nextSort([{ id: "v", dir: "desc" }], name, true);
    expect(a).toEqual([
      { id: "v", dir: "desc" },
      { id: "n", dir: "asc" },
    ]);
    const b = nextSort(a, name, true);
    expect(b[1]).toEqual({ id: "n", dir: "desc" });
    expect(nextSort(b, name, true)).toEqual([{ id: "v", dir: "desc" }]);
    expect(nextSort([{ id: "v", dir: "asc" }], value, true)).toEqual([{ id: "v", dir: "desc" }]);
  });
});
