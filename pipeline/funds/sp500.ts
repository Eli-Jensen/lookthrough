// Today's S&P 500 members, from Wikipedia's list. The index changes between fund reports, so an
// S&P 500 fund's last report can be months behind.

const URL = "https://en.wikipedia.org/w/index.php?title=List_of_S%26P_500_companies&action=raw";

/** Tickers in the page's members table (the page also lists past changes, which don't count). */
export function parseSp500(wiki: string): string[] {
  const start = wiki.indexOf('id="constituents"');
  if (start < 0) return [];
  const end = wiki.indexOf("\n|}", start);
  const table = wiki.slice(start, end < 0 ? undefined : end);
  const re = /\{\{\s*(?:NYSE|NASDAQ|CBOE|BZX)\w*(?: link)?\s*\|\s*([A-Z][A-Z.-]*)\s*[|}]/gi;
  return [...new Set([...table.matchAll(re)].map((m) => m[1].toUpperCase().replace(/-/g, ".")))];
}

/** The members, plus the other share classes of the same companies (BRK.A alongside BRK.B). */
export function withClasses(members: readonly string[], classes: ReadonlyMap<string, string[]>): string[] {
  return [...new Set(members.flatMap((t) => [t, ...(classes.get(t) ?? [])]))].sort();
}

export async function sp500(): Promise<string[]> {
  const res = await fetch(URL, { headers: { "User-Agent": "Mozilla/5.0 (compatible; index-list-reader/1.0)" } });
  if (!res.ok) throw new Error(`the S&P 500 list answered ${res.status}`);
  const members = parseSp500(await res.text());
  // 500 companies, a few with two share classes. Anything far off means the page changed shape.
  if (members.length < 495 || members.length > 515) throw new Error(`the S&P 500 list had ${members.length} tickers`);
  return members;
}
