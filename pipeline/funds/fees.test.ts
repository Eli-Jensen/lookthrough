import { describe, expect, test } from "bun:test";
import { latestFees, parseFeeRows } from "./fee-rows";
import { foreignSector } from "./foreign";

const HEAD = "adsh\ttag\tversion\tddate\tqtrs\tuom\tseries\tclass\tmeasure\tdocument\totherdims\tiprx\tvalue";
const row = (adsh: string, tag: string, date: string, cls: string, value: string) =>
  [adsh, tag, "oef/2025", date, "0", "pure", "S1", cls, "", "", "", "0", value].join("\t");

describe("expense ratios", () => {
  const fees = (...rows: string[]) => Object.fromEntries(latestFees(parseFeeRows([HEAD, ...rows, ""].join("\n"))));

  test("the ratio after waivers wins within one prospectus, in either order", () => {
    const gross = row("a-1", "ExpensesOverAssets", "20260430", "C1", "0.0051");
    const net = row("a-1", "NetExpensesOverAssets", "20260430", "C1", "0.0035");
    expect(fees(gross, net)).toEqual({ C1: 0.0035 });
    expect(fees(net, gross)).toEqual({ C1: 0.0035 });
  });
  test("a newer prospectus replaces an older one, even when the waiver ended", () => {
    expect(
      fees(row("b-1", "ExpensesOverAssets", "20260430", "C1", "0.006"), row("a-1", "NetExpensesOverAssets", "20250430", "C1", "0.0035")),
    ).toEqual({ C1: 0.006 });
  });
  test("zero is a fee, blank isn't; other tags and nonsense are skipped", () => {
    expect(
      fees(
        row("a", "ExpensesOverAssets", "20260430", "C0", "0.0000"),
        row("a", "ExpensesOverAssets", "20260430", "C1", ""),
        row("a", "ManagementFeesOverAssets", "20260430", "C2", "0.01"),
        row("a", "ExpensesOverAssets", "20260430", "C3", "45"),
      ),
    ).toEqual({ C0: 0 });
  });
  test("a changed file layout is an error, not an empty result", () => {
    expect(() => parseFeeRows("adsh\tname\nx\ty")).toThrow("tag");
  });
});

describe("foreignSector", () => {
  test("large companies by name, whatever the legal form", () => {
    expect(foreignSector("Samsung Electronics Co Ltd")).toBe("tech");
    expect(foreignSector("L'Oreal SA")).toBe("staples");
    expect(foreignSector("UniCredit SpA")).toBe("financials");
    expect(foreignSector("DSV A/S")).toBe("industrials");
    expect(foreignSector("Fortis Inc/Canada")).toBe("utilities");
    expect(foreignSector("Norsk Hydro ASA")).toBe("materials");
    expect(foreignSector("Mitsui & Co Ltd")).toBe("industrials");
  });
  test("the rest by a telling word; conflicting words stay unclassified", () => {
    expect(foreignSector("Example Commercial Bank PCL")).toBe("financials");
    expect(foreignSector("Example Pharmaceutical Co Ltd")).toBe("health");
    expect(foreignSector("Example Steel Finance Ltd")).toBe("unknown");
    expect(foreignSector("Example Holdings Ltd")).toBe("unknown");
  });
});
