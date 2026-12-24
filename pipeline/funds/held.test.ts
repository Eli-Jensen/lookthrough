import { expect, test } from "bun:test";
import { normalizeName } from "../../src/core/lookthrough/sectors";
import { goneSince, heldBy, initialsKey, matchIsins, shareClasses } from "./held";
import type { Nport, NportPosition } from "./nport";

const pos = (name: string, pct: number, isin?: string, extra: Partial<NportPosition> = {}): NportPosition => ({
  name,
  pct,
  isin,
  assetCat: "EC",
  issuerCat: "CORP",
  country: "US",
  ...extra,
});
const report = (...positions: NportPosition[]): Nport => ({ positions });
const find = (n: string) => ({ "Acme Corp": "ACME.A", "Beta Inc": "BETA" })[n];

test("initials match wherever they stand, but reordered letters don't", () => {
  expect(initialsKey("DR Horton Inc")).toBe(initialsKey("HORTON D R INC /DE/")!);
  expect(initialsKey("iA Financial Corp")).not.toBe(initialsKey("AI Financial Corp")!);
  expect(initialsKey("Roku Inc")).toBeUndefined();
  expect(normalizeName("Spotify Technology S.A.")).toBe(normalizeName("Spotify Technology SA"));
});

test("positions match by name, another fund's ISIN, then the lookup; the rest keep their name", () => {
  const reports = new Map([
    ["ONE", report(pos("Acme Corp", 5, "US1"), pos("Beta Inc", 1, "US2"), pos("Bond", 9, "US9", { assetCat: "DBT" }))],
    ["TWO", report(pos("ACME CP", 2, "US1"), pos("Gamma", 3, "US3"), pos("Delta Ltd", 1, "JP4", { country: "JP" }), pos("Beta Inc", 1e-9))],
  ]);
  expect(matchIsins(reports.values(), find).open).toEqual(["US3"]);
  const classes = shareClasses([
    { cik_str: 1, ticker: "ACME-A" },
    { cik_str: 1, ticker: "ACME-B" },
    { cik_str: 1, ticker: "ACME-PC" },
  ]);
  const before = { OLD: { ONE: 0.5 }, BETA: { ONE: 0.9, KEPT: 0.2 } };
  expect(heldBy(reports, find, { US3: "GAM" }, classes, before)).toEqual({
    "ACME.A": { ONE: 0.05, TWO: 0.02 },
    "ACME.B": { ONE: 0.05, TWO: 0.02 },
    BETA: { ONE: 0.01, KEPT: 0.2 },
    GAM: { TWO: 0.03 },
    "~DELTA": { TWO: 0.01 },
  });
});

test("each company is named once, foreign spellings meet by ISIN, and delisted ones are flagged", () => {
  const reports = new Map([
    ["ONE", report(pos("Acme Corp", 5, "US1"), pos("Tencent Holdings", 2, "KY1", { country: "CN" }), pos("Bought Co", 1, "US7"))],
    ["TWO", report(pos("TENCENT HLDGS", 3, "KY1", { country: "CN" }))],
  ]);
  const names = {};
  const held = heldBy(reports, find, { US7: "" }, new Map([["ACME.A", ["ACME.A", "ACME.B"]]]), {}, names);
  expect(names).toEqual({ "ACME.A": "Acme Corp", "~TENCENTHOLDINGS": "Tencent Holdings", "~BOUGHT": "Bought Co" });
  expect(held["~TENCENTHOLDINGS"]).toEqual({ ONE: 0.02, TWO: 0.03 });
  expect(goneSince(reports.values(), held, { US7: "" })).toEqual(["~BOUGHT"]);
});
