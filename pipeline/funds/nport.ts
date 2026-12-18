// Read an N-PORT report (primary_doc.xml): the fund's header and every position. Regex
// extraction is enough for this flat, machine-written XML and is fast on 3 MB+ files.

export interface NportPosition {
  name: string;
  title?: string;
  cusip?: string;
  isin?: string;
  lei?: string;
  /** Percent of net assets as the report gives it (6.5 means 6.5%). */
  pct: number;
  /** EC common equity, EP preferred, DBT debt, STIV short-term vehicle, DE derivative, … */
  assetCat: string;
  issuerCat: string;
  country?: string;
}

export interface Nport {
  seriesName?: string;
  periodEnd?: string;
  netAssets?: number;
  positions: NportPosition[];
}

const tag = (xml: string, name: string) => {
  const m = xml.match(new RegExp(`<${name}>([^<]*)</${name}>`));
  return m ? decode(m[1].trim()) : undefined;
};
const attr = (xml: string, name: string, a = "value") => {
  const m = xml.match(new RegExp(`<${name}\\b[^>]*\\b${a}="([^"]*)"`));
  return m ? decode(m[1].trim()) : undefined;
};
function decode(s: string) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'");
}
const blank = (s?: string) => !s || /^(N\/A|0+|NONE)$/i.test(s);

export function parseNport(xml: string): Nport {
  const head = xml.slice(0, xml.indexOf("<invstOrSecs>") > 0 ? xml.indexOf("<invstOrSecs>") : 20_000);
  const positions: NportPosition[] = [];
  const re = /<invstOrSec>([\s\S]*?)<\/invstOrSec>/g;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    const b = m[1];
    const pct = Number(tag(b, "pctVal"));
    if (!Number.isFinite(pct)) continue;
    const cusip = tag(b, "cusip");
    const lei = tag(b, "lei");
    positions.push({
      name: tag(b, "name") ?? tag(b, "title") ?? "",
      title: tag(b, "title"),
      cusip: blank(cusip) ? undefined : cusip,
      isin: attr(b, "isin"),
      lei: blank(lei) ? undefined : lei,
      pct,
      assetCat: tag(b, "assetCat") ?? attr(b, "assetConditional", "assetCat") ?? "OTHER",
      issuerCat: tag(b, "issuerCat") ?? attr(b, "issuerConditional", "issuerCat") ?? "OTHER",
      country: tag(b, "invCountry"),
    });
  }
  const net = Number(tag(head, "netAssets"));
  return {
    seriesName: tag(head, "seriesName"),
    periodEnd: tag(head, "repPdDate"),
    netAssets: Number.isFinite(net) ? net : undefined,
    positions,
  };
}
