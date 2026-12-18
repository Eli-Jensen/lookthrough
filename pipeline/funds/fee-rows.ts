// Rows of the SEC's prospectus fee data (num.tsv): one number per fund share class and tag.

export interface FeeRow {
  adsh: string;
  /** True for the ratio after fee waivers, which is what holders pay. */
  net: boolean;
  /** Prospectus date, YYYYMMDD. */
  date: string;
  classId: string;
  value: number;
}

export function parseFeeRows(tsv: string): FeeRow[] {
  const [head, ...lines] = tsv.split("\n");
  const cols = head.split("\t");
  const at = (name: string) => {
    const i = cols.indexOf(name);
    if (i < 0) throw new Error(`The SEC's fee data has no "${name}" column any more`);
    return i;
  };
  const [adsh, tag, ddate, cls, value] = ["adsh", "tag", "ddate", "class", "value"].map(at);
  const rows: FeeRow[] = [];
  for (const l of lines) {
    const f = l.split("\t");
    if (f[tag] !== "ExpensesOverAssets" && f[tag] !== "NetExpensesOverAssets") continue;
    // An empty value isn't zero; a real 0 (Fidelity ZERO funds) is.
    if (!f[cls] || !f[value]?.trim()) continue;
    const v = Number(f[value]);
    if (!Number.isFinite(v) || v < 0 || v > 0.25) continue;
    rows.push({ adsh: f[adsh], net: f[tag].startsWith("Net"), date: f[ddate], classId: f[cls], value: v });
  }
  return rows;
}

/** Each share class's newest ratio, after waivers when the same prospectus gives one. */
export function latestFees(rows: readonly FeeRow[]): Map<string, number> {
  const best = new Map<string, FeeRow>();
  for (const r of rows) {
    const b = best.get(r.classId);
    const newer = !b || r.date > b.date || (r.date === b.date && r.adsh > b.adsh);
    if (newer || (r.date === b!.date && r.adsh === b!.adsh && r.net && !b!.net)) best.set(r.classId, r);
  }
  return new Map([...best].map(([k, r]) => [k, r.value]));
}
