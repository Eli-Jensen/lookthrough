// Sorting by one or more columns, shared by every table.

export type Dir = "asc" | "desc";
export interface SortKey {
  id: string;
  dir: Dir;
}

export interface Column<R> {
  id: string;
  label: string;
  /** Text sorts A to Z first; numbers and dates (ISO strings) sort largest or newest first. */
  kind: "text" | "number" | "date";
  /** Undefined (unknown) always sorts last, whichever way the column runs. */
  get: (row: R) => string | number | undefined;
}

const flip = (d: Dir): Dir => (d === "asc" ? "desc" : "asc");
export const firstDir = (c: Pick<Column<never>, "kind">): Dir => (c.kind === "text" ? "asc" : "desc");

const DIR_LABELS = {
  text: { asc: "A to Z", desc: "Z to A" },
  number: { asc: "Smallest first", desc: "Largest first" },
  date: { asc: "Oldest first", desc: "Newest first" },
} as const;
export const dirLabel = (c: Pick<Column<never>, "kind">, d: Dir): string => DIR_LABELS[c.kind][d];

/**
 * What choosing a heading does. Alone: sort by just this column, or reverse it if it already is
 * the only one. Adding (Shift): append the column, then reverse it, then take it out again.
 */
export function nextSort(keys: readonly SortKey[], c: Pick<Column<never>, "id" | "kind">, add: boolean): SortKey[] {
  const first = firstDir(c);
  const at = keys.findIndex((k) => k.id === c.id);
  if (!add) return [{ id: c.id, dir: keys.length === 1 && at === 0 ? flip(keys[0].dir) : first }];
  if (at < 0) return [...keys, { id: c.id, dir: first }];
  if (keys[at].dir === first || keys.length === 1) return keys.map((k, i) => (i === at ? { ...k, dir: flip(k.dir) } : k));
  return keys.filter((_, i) => i !== at);
}

const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });
const missing = (v: string | number | undefined) => v === undefined || v === "" || (typeof v === "number" && Number.isNaN(v));

/** A sorted copy. Rows equal on every key keep the order they came in. */
export function sortRows<R>(rows: readonly R[], keys: readonly SortKey[], columns: readonly Column<R>[]): R[] {
  const by = keys.flatMap((k) => {
    const c = columns.find((x) => x.id === k.id);
    return c ? [{ get: c.get, sign: k.dir === "asc" ? 1 : -1 }] : [];
  });
  return [...rows].sort((x, y) => {
    for (const { get, sign } of by) {
      const a = get(x);
      const b = get(y);
      const ma = missing(a);
      const mb = missing(b);
      if (ma || mb) {
        if (ma && mb) continue;
        return ma ? 1 : -1;
      }
      const d = typeof a === "number" && typeof b === "number" ? a - b : collator.compare(String(a), String(b));
      if (d) return d * sign;
    }
    return 0;
  });
}
