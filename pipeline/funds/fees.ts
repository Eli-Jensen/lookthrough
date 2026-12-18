// Expense ratios for every US mutual fund and ETF, from the SEC's prospectus fee-table data
// (Mutual Fund Prospectus Risk/Return Summary data sets), added to public/funds/index.json as
// ticker → yearly cost. Every fund is included, so the file says nothing about which you hold.
//
//   bun pipeline/funds/fees.ts
//
// Funds update their prospectus yearly, so the last five quarters (plus newer months) cover
// them all. Each data set is ~55 MB; only its fee rows are kept, in pipeline/funds/raw/fees/.

import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { $ } from "bun";
import type { FundsDoc } from "../../src/core/lookthrough/funds";
import { type FeeRow, latestFees, parseFeeRows } from "./fee-rows";
import { cached, get, getBytes, RAW, requireUserAgent } from "./sec";

const OUT = join(import.meta.dir, "../../public/funds/index.json");
const DIR = join(RAW, "fees");
const PAGE = "https://www.sec.gov/data-research/sec-markets-data/mutual-fund-prospectus-riskreturn-summary-data-sets";
const QUARTERS = 5;
/** Unit investment trusts file no fee table; these are the sponsors' published figures. */
const BY_HAND: Record<string, number> = { SPY: 0.000945, DIA: 0.0016 };

requireUserAgent();
await mkdir(DIR, { recursive: true });

const links = [...(await get(PAGE)).matchAll(/href="([^"]+_rr1\.zip)"/g)].map((m) => new URL(m[1], "https://www.sec.gov").href);
const quarters = links.filter((l) => /\d{4}q\d_rr1/.test(l)).slice(0, QUARTERS);
const months = links.filter((l) => /\d{4}-\d\d_rr1/.test(l));
if (!quarters.length) throw new Error("No data sets found on the SEC page; has it moved?");

async function rowsOf(url: string): Promise<FeeRow[]> {
  const name = url.split("/").at(-1)!.replace(".zip", "");
  const tsv = join(DIR, `${name}.tsv`);
  if (!(await Bun.file(tsv).exists())) {
    const zip = join(DIR, `${name}.zip`);
    await Bun.write(zip, await getBytes(url));
    const text = await $`unzip -p ${zip} num.tsv | awk -F'\t' 'NR==1 || $2=="ExpensesOverAssets" || $2=="NetExpensesOverAssets"'`.text();
    await Bun.write(tsv, text);
    await rm(zip);
  }
  return parseFeeRows(await Bun.file(tsv).text());
}

// Two downloads at a time is gentle on the SEC and fast enough.
const urls = [...months, ...quarters];
const rows: FeeRow[] = [];
for (let i = 0; i < urls.length; i += 2) for (const r of await Promise.all(urls.slice(i, i + 2).map(rowsOf))) rows.push(...r);
const byClass = latestFees(rows);

const mf = JSON.parse(await cached("company_tickers_mf.json", "https://www.sec.gov/files/company_tickers_mf.json", 30)) as {
  fields: string[];
  data: (string | number)[][];
};
const col = (f: string) => mf.fields.indexOf(f);
const fees: Record<string, number> = { ...BY_HAND };
for (const r of mf.data) {
  const fee = byClass.get(String(r[col("classId")]));
  const t = String(r[col("symbol")] ?? "").toUpperCase();
  if (t && fee !== undefined) fees[t] = fee;
}

const doc: FundsDoc = (await Bun.file(OUT).exists()) ? await Bun.file(OUT).json() : { v: 1, built: "", funds: {} };
doc.fees = Object.fromEntries(Object.entries(fees).sort(([a], [b]) => (a < b ? -1 : 1)));
await Bun.write(OUT, JSON.stringify(doc));
console.log(`${Object.keys(fees).length} of ${mf.data.length} fund tickers have an expense ratio.`);
for (const t of Object.keys(doc.funds))
  console.log(`${t}: ${doc.fees[t] === undefined ? "none found" : `${(doc.fees[t] * 100).toFixed(3)}%`}`);
