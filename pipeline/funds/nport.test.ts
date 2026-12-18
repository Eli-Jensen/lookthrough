import { describe, expect, test } from "bun:test";
import { parseNport } from "./nport";

const xml = `<?xml version="1.0"?><edgarSubmission><formData><genInfo><seriesName>EXAMPLE INDEX FUND</seriesName><repPdDate>2026-09-30</repPdDate></genInfo>
<fundInfo><totAssets>1000</totAssets><netAssets>990.5</netAssets></fundInfo>
<invstOrSecs>
<invstOrSec><name>McDonald&apos;s Corp</name><lei>N/A</lei><title>MCDONALDS CORP</title><cusip>580135101</cusip>
<identifiers><isin value="US5801351017"/></identifiers><pctVal>6.25</pctVal><assetCat>EC</assetCat><issuerCat>CORP</issuerCat><invCountry>US</invCountry></invstOrSec>
<invstOrSec><name>Cash Fund</name><cusip>000000000</cusip><pctVal>0.5</pctVal><assetCat>STIV</assetCat><issuerCat>RF</issuerCat></invstOrSec>
<invstOrSec><name>Swap</name><pctVal>0.01</pctVal><assetConditional assetCat="OTHER" description="swap"/><issuerConditional issuerCat="OTHER" description="x"/></invstOrSec>
</invstOrSecs></formData></edgarSubmission>`;

describe("N-PORT", () => {
  test("reads the header and each position", () => {
    const r = parseNport(xml);
    expect(r).toMatchObject({ seriesName: "EXAMPLE INDEX FUND", periodEnd: "2026-09-30", netAssets: 990.5 });
    expect(r.positions).toEqual([
      {
        name: "McDonald's Corp",
        title: "MCDONALDS CORP",
        cusip: "580135101",
        isin: "US5801351017",
        lei: undefined,
        pct: 6.25,
        assetCat: "EC",
        issuerCat: "CORP",
        country: "US",
      },
      {
        name: "Cash Fund",
        title: undefined,
        cusip: undefined,
        isin: undefined,
        lei: undefined,
        pct: 0.5,
        assetCat: "STIV",
        issuerCat: "RF",
        country: undefined,
      },
      {
        name: "Swap",
        title: undefined,
        cusip: undefined,
        isin: undefined,
        lei: undefined,
        pct: 0.01,
        assetCat: "OTHER",
        issuerCat: "OTHER",
        country: undefined,
      },
    ]);
  });
});
