import { describe, expect, test } from "bun:test";
import { industryLabel, nameKey, nameWordsKey, normalizeName, plaidSector, sicSector, stockSector } from "./sectors";

describe("sectors", () => {
  test("SIC codes map to market sectors, specific ranges first", () => {
    expect(sicSector("3571")).toBe("tech"); // computers
    expect(sicSector("3674")).toBe("tech"); // semiconductors
    expect(sicSector("2834")).toBe("health"); // pharma
    expect(sicSector("2840")).toBe("staples"); // soap
    expect(sicSector("2821")).toBe("materials"); // plastics
    expect(sicSector("3711")).toBe("discretionary"); // cars
    expect(sicSector("3721")).toBe("industrials"); // aircraft
    expect(sicSector("6798")).toBe("realestate"); // REITs
    expect(sicSector("6022")).toBe("financials"); // banks
    expect(sicSector("4911")).toBe("utilities");
    expect(sicSector("4922")).toBe("energy"); // pipelines
    expect(sicSector("5812")).toBe("discretionary"); // restaurants
    expect(sicSector("5331")).toBe("staples"); // variety stores
    expect(sicSector("")).toBe("unknown");
    expect(sicSector("9995")).toBe("unknown");
  });

  test("Plaid sector names and ticker exceptions", () => {
    expect(plaidSector("Technology Services")).toBe("tech");
    expect(plaidSector("Consumer Non-Durables")).toBe("staples");
    expect(plaidSector("Miscellaneous")).toBe("unknown");
    expect(plaidSector(null)).toBe("unknown");
    expect(stockSector("SPOT", plaidSector("Technology Services"))).toBe("communication");
    expect(stockSector("BSX", plaidSector("Health Technology"))).toBe("health");
  });

  test("company names from fund reports match SEC titles", () => {
    const same = (a: string, b: string) => expect(nameKey(a)).toBe(nameKey(b));
    same("Apple Inc", "Apple Inc.");
    same("McDonald's Corp", "MCDONALDS CORP");
    same("WW Grainger Inc", "W.W. GRAINGER, INC.");
    same("TJX Cos Inc/The", "TJX COMPANIES INC /DE/");
    same("Vertex Pharmaceuticals Inc", "VERTEX PHARMACEUTICALS INC / MA");
    same("Walt Disney Co/The", "The Walt Disney Company");
    same("JPMorgan Chase & Co", "JPMORGAN CHASE & CO");
    same("Amazon.com Inc", "AMAZON COM INC");
    same("O'Reilly Automotive Inc", "O REILLY AUTOMOTIVE INC");
    same("BERKSHIRE HATHAWAY INC DEL", "BERKSHIRE HATHAWAY INC");
    expect(nameWordsKey("Charles Schwab Corp/The")).toBe(nameWordsKey("SCHWAB CHARLES CORP"));
    expect(nameKey("Bank of America Corp")).not.toBe(nameKey("Bank of Hawaii Corp"));
    expect(normalizeName("Apple Inc.")).toBe("APPLE");
  });

  test("SEC industry names, tidied", () => {
    expect(industryLabel("Services-Prepackaged Software")).toBe("Prepackaged software");
    expect(industryLabel("RETAIL-EATING PLACES")).toBe("Eating places (retail)");
    expect(industryLabel("Services-Computer Programming, Data Processing, Etc.")).toBe("Computer programming, data processing");
    expect(industryLabel("Fire, Marine & Casualty Insurance")).toBe("Fire, marine & casualty insurance");
    expect(industryLabel("")).toBeUndefined();
  });
});
