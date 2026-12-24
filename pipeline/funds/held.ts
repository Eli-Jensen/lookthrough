// Which funds hold which companies, from the full list in each fund's report (the "top" list
// stops at 100, so it can't show that a stock is missing from a fund).
//
// A report names companies but rarely gives tickers. A position is matched by name first, then by
// the ISIN another fund's report gave a matched company, then by asking OpenFIGI (a free public
// lookup) for the ISIN's US ticker. What's left is kept by name.

import { join } from "node:path";
import { nameKey, normalizeName } from "../../src/core/lookthrough/sectors";
import type { Nport, NportPosition } from "./nport";
import { RAW } from "./sec";

export type Held = Record<string, Record<string, number>>;
/** Each company once: the key it's listed under in Held → its name. */
export type Names = Record<string, string>;

const STOCK = new Set(["EC", "EP"]);
/** Smaller stakes are leftovers (Vanguard's total market fund reports a few dollars of Novo Nordisk). */
const DUST = 1e-8;

/** A name with its initials moved to the end: "D.R. Horton" and "HORTON D R" agree. Undefined
 *  when there are no initials, or nothing else. */
export function initialsKey(name: string): string | undefined {
  const words = normalizeName(name).split(" ");
  const short = words.filter((w) => w.length <= 2);
  const long = words.filter((w) => w.length > 2);
  return short.length && long.length ? `${long.join("")}|${short.join("")}` : undefined;
}

/** Common shares of the same company, by ticker; preferreds, warrants, units and rights are left out. */
export function shareClasses(companies: { cik_str: number; ticker: string }[]): Map<string, string[]> {
  const byCik = new Map<number, string[]>();
  const out = new Map<string, string[]>();
  for (const c of companies) {
    if (/-(P|W|U|R)/.test(c.ticker.toUpperCase())) continue;
    const list = byCik.get(c.cik_str) ?? [];
    list.push(c.ticker.toUpperCase().replace(/-/g, "."));
    byCik.set(c.cik_str, list);
    for (const t of list) out.set(t, list);
  }
  return out;
}

export function heldBy(
  reports: ReadonlyMap<string, Nport>,
  find: (name: string) => string | undefined,
  tickerByIsin: Readonly<Record<string, string>>,
  classes: ReadonlyMap<string, string[]>,
  before: Held = {},
  /** Filled in with the companies read this time. */
  names: Names = {},
): Held {
  const held: Held = {};
  // Keep funds that weren't read this time.
  for (const [k, by] of Object.entries(before)) {
    const kept = Object.entries(by).filter(([f]) => !reports.has(f));
    if (kept.length) held[k] = Object.fromEntries(kept);
  }
  const { byIsin } = matchIsins(reports.values(), find);
  // Funds spell foreign names differently (TENCENT HLDGS, Tencent Holdings); the ISIN ties them.
  const nameByIsin = new Map<string, string>();
  for (const [fund, r] of reports) {
    const add = (k: string, w: number) => {
      held[k] ??= {};
      held[k][fund] = (held[k][fund] ?? 0) + w;
    };
    for (const p of r.positions) {
      if (!STOCK.has(p.assetCat) || !(p.pct / 100 > DUST)) continue;
      const t = find(p.name) ?? (p.isin ? (byIsin.get(p.isin) ?? tickerByIsin[p.isin]) : undefined);
      if (t) {
        const all = classes.get(t) ?? [t];
        for (const c of all) add(c, p.pct / 100);
        names[all[0]] ??= p.name;
        continue;
      }
      if (!nameKey(p.name)) continue;
      const k = (p.isin && nameByIsin.get(p.isin)) || `~${nameKey(p.name)}`;
      if (p.isin) nameByIsin.set(p.isin, k);
      add(k, p.pct / 100);
      names[k] ??= p.name;
    }
  }
  for (const by of Object.values(held)) for (const f of Object.keys(by)) by[f] = Number(by[f].toPrecision(3));
  return held;
}

/** ISINs of companies matched by name, and the US-listed positions still without a ticker. */
export function matchIsins(reports: Iterable<Nport>, find: (name: string) => string | undefined) {
  const byIsin = new Map<string, string>();
  const rest: NportPosition[] = [];
  for (const r of reports)
    for (const p of r.positions) {
      if (!STOCK.has(p.assetCat) || !p.isin) continue;
      const t = find(p.name);
      if (t) byIsin.set(p.isin, t);
      else if (p.isin.startsWith("US") || p.country === "US") rest.push(p);
    }
  return { byIsin, open: [...new Set(rest.map((p) => p.isin!))].filter((i) => !byIsin.has(i)) };
}

/** US tickers for ISINs from OpenFIGI, ten at a time within its 25 requests a minute. Cached,
 *  including the ones it doesn't know ("" = delisted or not traded). */
export async function openFigi(isins: string[]): Promise<Record<string, string>> {
  const path = join(RAW, "figi.json");
  const known: Record<string, string> = (await Bun.file(path).exists()) ? await Bun.file(path).json() : {};
  const ask = isins.filter((i) => !(i in known));
  for (let n = 0; n < ask.length; n += 10) {
    const batch = ask.slice(n, n + 10);
    const res = await fetch("https://api.openfigi.com/v3/mapping", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(batch.map((idValue) => ({ idType: "ID_ISIN", idValue, exchCode: "US" }))),
    });
    if (!res.ok) {
      console.log(`OpenFIGI answered ${res.status}; ${ask.length - n} companies are kept by name. Run again later to match them.`);
      break;
    }
    const answers = (await res.json()) as { data?: { ticker?: string }[] }[];
    batch.forEach((isin, i) => {
      known[isin] = answers[i]?.data?.[0]?.ticker?.toUpperCase().replace(/[/ -]/g, ".") ?? "";
    });
    await Bun.write(path, JSON.stringify(known));
    if (n + 10 < ask.length) await Bun.sleep(2600);
  }
  return known;
}

/** Keys of US companies OpenFIGI knows no ticker for: bought, delisted or otherwise gone since the report. */
export function goneSince(reports: Iterable<Nport>, held: Held, known: Readonly<Record<string, string>>): string[] {
  const gone = new Set<string>();
  for (const r of reports)
    for (const p of r.positions) {
      const k = `~${nameKey(p.name)}`;
      if (STOCK.has(p.assetCat) && p.isin?.startsWith("US") && known[p.isin] === "" && held[k]) gone.add(k);
    }
  return [...gone].sort();
}
