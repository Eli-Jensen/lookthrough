// A table's sort as reactive state (see core/table/sort.ts for the rules).
import { type Column, firstDir, nextSort, type SortKey, sortRows } from "../core/table/sort";

const same = (a: readonly SortKey[], b: readonly SortKey[]) =>
  a.length === b.length && a.every((k, i) => k.id === b[i].id && k.dir === b[i].dir);

// biome-ignore lint/suspicious/noExplicitAny: headings and sort controls don't care about the row type
export type AnySort = TableSort<any>;

export class TableSort<R> {
  readonly columns: readonly Column<R>[];
  readonly #initial: readonly SortKey[];
  keys = $state.raw<readonly SortKey[]>([]);

  /** With no initial sort, rows keep the order they come in until a heading is chosen. */
  constructor(columns: readonly Column<R>[], initial: readonly SortKey[] = []) {
    this.columns = columns;
    this.#initial = initial;
    this.keys = initial;
  }
  changed = $derived.by(() => !same(this.keys, this.#initial));

  column = (id: string) => this.columns.find((c) => c.id === id)!;
  choose = (id: string, add: boolean) => {
    this.keys = nextSort(this.keys, this.column(id), add);
  };
  /** Put another column in this place, or flip the one that's there. */
  replace = (at: number, id: string) => {
    this.keys = this.keys.map((k, i) => (i === at ? { id, dir: firstDir(this.column(id)) } : k));
  };
  flip = (at: number) => {
    this.keys = this.keys.map((k, i) => (i === at ? { ...k, dir: k.dir === "asc" ? "desc" : "asc" } : k));
  };
  remove = (at: number) => {
    this.keys = this.keys.filter((_, i) => i !== at);
  };
  add = (id: string) => {
    this.keys = [...this.keys, { id, dir: firstDir(this.column(id)) }];
  };
  reset = () => {
    this.keys = this.#initial;
  };
  apply = (rows: readonly R[]) => sortRows(rows, this.keys, this.columns);
}
