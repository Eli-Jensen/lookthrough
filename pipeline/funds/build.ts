// Fund look-through: for each fund ticker, read its latest N-PORT report from the SEC and
// write what's inside (asset mix, sectors of its stocks, largest positions, every company held) to
// public/funds/index.json, which the app loads whole (so the host never learns which funds
// you look at).
//
//   bun pipeline/funds/build.ts VTI SCHD FZROX …
//
// Needs SEC_USER_AGENT in .env.local (see sec.ts). Downloads are cached in pipeline/funds/raw/.
// A company's sector comes from its SEC industry code (SIC), matched to the fund's position
// by company name; see src/core/lookthrough/sectors.ts. Foreign companies that don't file with
// the SEC are classified in foreign.ts.

import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { FundLook, FundsDoc, FundTop } from "../../src/core/lookthrough/funds";
import {
  industryLabel,
  nameKey,
  nameWordsKey,
  normalizeName,
  type Sector,
  sicSector,
  stockSector,
} from "../../src/core/lookthrough/sectors";
import { foreignSector } from "./foreign";
import { goneSince, heldBy, initialsKey, matchIsins, openFigi, shareClasses } from "./held";
import { type Nport, parseNport } from "./nport";
import { cached, get, head, RAW, requireUserAgent } from "./sec";
import { sp500, withClasses } from "./sp500";

const OUT = join(import.meta.dir, "../../public/funds/index.json");
/** Look up sectors for a fund's stocks down to this share of its stock weight (all of them, so
 *  any US stock you also hold directly is classified the same way). */
const COVER = 1;
const MAX_LOOKUPS_PER_FUND = 6000;
const TOP = 100;
/** Funds with no N-PORT of their own (unit investment trusts) and a twin that has one. */
const ALIASES: Record<string, string> = { SPY: "IVV", DIA: "IVV", QQQ: "QQQM" };

requireUserAgent();
const tickers = process.argv
  .slice(2)
  .map((t) => t.trim().toUpperCase())
  .filter(Boolean);
if (!tickers.length) {
  console.error("Usage: bun pipeline/funds/build.ts TICKER [TICKER …]");
  process.exit(1);
}

// ---- SEC reference files ----------------------------------------------------------------------
const mf = JSON.parse(await cached("company_tickers_mf.json", "https://www.sec.gov/files/company_tickers_mf.json", 30)) as {
  fields: string[];
  data: (string | number)[][];
};
const col = (f: string) => mf.fields.indexOf(f);
const fundsBySymbol = new Map(
  mf.data.map((r) => [String(r[col("symbol")]).toUpperCase(), { cik: Number(r[col("cik")]), series: String(r[col("seriesId")]) }]),
);

const companies = JSON.parse(await cached("company_tickers.json", "https://www.sec.gov/files/company_tickers.json", 30)) as Record<
  string,
  { cik_str: number; ticker: string; title: string }
>;
type Co = { cik: number; ticker: string };
const byKey = new Map<string, Co>();
const byWords = new Map<string, Co>();
const byInitials = new Map<string, Co>();
const cikByTicker = new Map<string, number>();
for (const c of Object.values(companies)) {
  // SEC writes share classes as BRK-B; the app uses BRK.B.
  const co = { cik: c.cik_str, ticker: c.ticker.toUpperCase().replace(/-/g, ".") };
  if (!byKey.has(nameKey(c.title))) byKey.set(nameKey(c.title), co);
  if (!byWords.has(nameWordsKey(c.title))) byWords.set(nameWordsKey(c.title), co);
  const initials = initialsKey(c.title);
  if (initials && !byInitials.has(initials)) byInitials.set(initials, co);
  cikByTicker.set(c.ticker.toUpperCase(), c.cik_str);
}
/** Names funds use that the SEC files under another. */
const ALIAS: Record<string, string> = {
  IBM: "International Business Machines",
  "GE AEROSPACE": "General Electric",
  "BLACKROCK FUNDING": "BlackRock",
};

/** A fund's name for a company → the company on file: exact, any word order, then minus a trailing word (OHIO). */
function findCompany(name: string): Co | undefined {
  const n = normalizeName(name);
  const alias = ALIAS[n];
  if (alias) return byKey.get(nameKey(alias));
  const hit = byKey.get(nameKey(name)) ?? byWords.get(nameWordsKey(name)) ?? byInitials.get(initialsKey(name) ?? "");
  if (hit) return hit;
  const words = n.split(" ");
  return words.length > 2 ? byKey.get(words.slice(0, -1).join("")) : undefined;
}

const sicPath = join(RAW, "sic.json");
const sicByCik: Record<string, string> = (await Bun.file(sicPath).exists()) ? await Bun.file(sicPath).json() : {};
/** SIC code → the SEC's name for it, from the same submissions files. */
const sicNamesPath = join(RAW, "sicnames.json");
const sicNames: Record<string, string> = (await Bun.file(sicNamesPath).exists()) ? await Bun.file(sicNamesPath).json() : {};
/** Every classified company, by ticker. */
const stocksSeen: Record<string, { s: Sector; i?: string }> = {};

// ---- find and read each fund's latest report ----------------------------------------------------
async function latestReport(ticker: string): Promise<{ cik: number; adsh: string } | null> {
  const f = fundsBySymbol.get(ticker);
  if (f) {
    const res = JSON.parse(await get(`https://efts.sec.gov/LATEST/search-index?q=%22${f.series}%22&forms=NPORT-P`)) as {
      hits?: { hits?: { _id: string; _source: { file_date: string } }[] };
    };
    // A bad search answer falls through to the company's own filings list.
    const best = (res.hits?.hits ?? []).sort((a, b) => b._source.file_date.localeCompare(a._source.file_date))[0];
    if (best) return { cik: f.cik, adsh: best._id.split(":")[0].replaceAll("-", "") };
  }
  // Single-series trusts missing from the fund list: newest N-PORT under the company's CIK.
  const cik = f?.cik ?? cikByTicker.get(ticker);
  if (!cik) return null;
  const subs = JSON.parse(await cached(`subs/${cik}.json`, `https://data.sec.gov/submissions/CIK${String(cik).padStart(10, "0")}.json`, 7));
  const { form, accessionNumber } = subs.filings.recent as { form: string[]; accessionNumber: string[] };
  const i = form.indexOf("NPORT-P");
  return i >= 0 ? { cik, adsh: accessionNumber[i].replaceAll("-", "") } : null;
}

async function report(ticker: string): Promise<Nport | null> {
  const at = await latestReport(ticker);
  if (!at) return null;
  const xml = await cached(`nport/${at.adsh}.xml`, `https://www.sec.gov/Archives/edgar/data/${at.cik}/${at.adsh}/primary_doc.xml`, 3650);
  return parseNport(xml);
}

// ---- sectors ---------------------------------------------------------------------------------
const STOCK = new Set(["EC", "EP"]);
const BOND = new Set(["DBT", "ABS-MBS", "ABS-CBDO", "ABS-O", "ABS-APCP", "LON", "SN"]);
const CASH = new Set(["STIV"]);

async function readSic(cik: string): Promise<string> {
  const text = await head(`https://data.sec.gov/submissions/CIK${cik.padStart(10, "0")}.json`, 1500).catch(() => "");
  const sic = text.match(/"sic":"(\d*)"/)?.[1] ?? "";
  const name = text.match(/"sicDescription":"([^"]*)"/)?.[1];
  if (sic && name) sicNames[sic] = name;
  return sic;
}

async function sicFor(cik: number): Promise<string | undefined> {
  const key = String(cik);
  if (!(key in sicByCik)) sicByCik[key] = await readSic(key);
  const sic = sicByCik[key] || undefined;
  // Codes cached before names were kept: read the name once from this company.
  if (sic && !(sic in sicNames)) {
    await readSic(key);
    sicNames[sic] ??= "";
  }
  return sic;
}

async function look(ticker: string, r: Nport): Promise<FundLook> {
  const mix = { stocks: 0, bonds: 0, cash: 0, other: 0 };
  for (const p of r.positions) {
    const w = p.pct / 100;
    if (STOCK.has(p.assetCat)) mix.stocks += w;
    else if (BOND.has(p.assetCat) || ["UST", "USGA", "USGSE", "MUN", "NUSS"].includes(p.issuerCat)) mix.bonds += w;
    else if (CASH.has(p.assetCat)) mix.cash += w;
    else mix.other += w;
  }

  // Merge share classes and duplicate lines by company name, then classify the largest.
  const merged = new Map<string, { n: string; w: number; country?: string }>();
  for (const p of r.positions) {
    if (!STOCK.has(p.assetCat)) continue;
    const k = normalizeName(p.name);
    const m = merged.get(k);
    if (m) m.w += p.pct / 100;
    else merged.set(k, { n: p.name, w: p.pct / 100, country: p.country });
  }
  const stocks = [...merged.entries()].sort((a, b) => b[1].w - a[1].w);
  const total = stocks.reduce((s, [, x]) => s + x.w, 0);
  const sectors: Partial<Record<Sector, number>> = {};
  const top: FundTop[] = [];
  let seen = 0;
  let looked = 0;
  for (const [, x] of stocks) {
    let s: Sector = "unknown";
    let t: string | undefined;
    let i: string | undefined;
    if (seen / (total || 1) < COVER && looked < MAX_LOOKUPS_PER_FUND) {
      const c = findCompany(x.n);
      if (c) {
        looked++;
        t = c.ticker;
        const sic = await sicFor(c.cik);
        s = stockSector(t, sicSector(sic));
        i = industryLabel(sic ? sicNames[sic] : undefined);
        if (s !== "unknown") stocksSeen[t] = { s, ...(i ? { i } : {}) };
      }
    }
    if (s === "unknown") s = foreignSector(x.n);
    seen += x.w;
    if (total > 0) sectors[s] = (sectors[s] ?? 0) + x.w / total;
    if (top.length < TOP) top.push({ n: x.n, ...(t ? { t } : {}), s, ...(i ? { i } : {}), w: round(x.w) });
  }
  for (const k of Object.keys(sectors) as Sector[]) sectors[k] = round(sectors[k]!);
  return {
    name: r.seriesName ?? ticker,
    asOf: r.periodEnd ?? "",
    mix: { stocks: round(mix.stocks), bonds: round(mix.bonds), cash: round(mix.cash), other: round(mix.other) },
    sectors,
    top,
    count: r.positions.length,
  };
}
const round = (n: number) => Math.round(n * 1e6) / 1e6;

// ---- run -------------------------------------------------------------------------------------
const doc: FundsDoc = (await Bun.file(OUT).exists()) ? await Bun.file(OUT).json() : { v: 1, built: "", funds: {} };
const reports = new Map<string, Nport>();
for (const t of tickers) {
  const source = ALIASES[t] && !fundsBySymbol.has(t) ? ALIASES[t] : t;
  try {
    let r = await report(source);
    if (!r?.positions.length && ALIASES[t]) r = await report(ALIASES[t]);
    if (!r?.positions.length) {
      console.log(`${t}: no N-PORT report found (not a US fund, or not on file)`);
      continue;
    }
    const f = await look(t, r);
    doc.funds[t] = f;
    reports.set(t, r);
    const known = 1 - (f.sectors.unknown ?? 0);
    console.log(
      `${t}: ${f.name}, ${f.asOf}, ${f.count} positions; stocks ${(f.mix.stocks * 100).toFixed(1)}%, bonds ${(f.mix.bonds * 100).toFixed(1)}%, cash ${(f.mix.cash * 100).toFixed(1)}%; sector known for ${(known * 100).toFixed(1)}% of stocks`,
    );
  } catch (e) {
    console.log(`${t}: failed (${(e as Error).message})`);
  }
  await Bun.write(sicPath, JSON.stringify(sicByCik));
  await Bun.write(sicNamesPath, JSON.stringify(sicNames));
}
// Companies from funds read before, plus the ones read now.
doc.stocks = { ...doc.stocks, ...stocksSeen };
const find = (name: string) => findCompany(name)?.ticker;
const figi = await openFigi(matchIsins(reports.values(), find).open);
const classes = shareClasses(Object.values(companies));
const names = { ...doc.names };
doc.held = heldBy(reports, find, figi, classes, doc.held, names);
doc.names = Object.fromEntries(Object.entries(names).filter(([k]) => doc.held?.[k]));
doc.gone = [...new Set([...(doc.gone ?? []), ...goneSince(reports.values(), doc.held, figi)])].filter((k) => doc.held?.[k]).sort();
try {
  const members = await sp500();
  doc.sp500 = { asOf: new Date().toISOString().slice(0, 10), tickers: withClasses(members, classes) };
  console.log(`S&P 500: ${members.length} tickers today`);
} catch (e) {
  console.log(`Kept the S&P 500 list from ${doc.sp500?.asOf ?? "the index fund's report"}: ${(e as Error).message}`);
}
doc.built = new Date().toISOString().slice(0, 10);
await mkdir(join(OUT, ".."), { recursive: true });
await Bun.write(OUT, JSON.stringify(doc));
console.log(`Wrote ${Object.keys(doc.funds).length} funds to public/funds/index.json`);
