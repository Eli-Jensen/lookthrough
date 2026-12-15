import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type CsvAccount, guessTaxBucket, parseAmount, parseCsv, parsePositionsCsv } from "./csv";

const fixture = (name: string) => readFileSync(join(import.meta.dir, "../../../fixtures/csv", name), "utf8");
const total = (a: CsvAccount) => Math.round(a.positions.reduce((s, p) => s + p.value, 0) * 100) / 100;
const byTicker = (a: CsvAccount, t: string) => a.positions.find((p) => p.security.ticker === t);
const BOM = String.fromCharCode(0xfeff);

describe("parseCsv", () => {
  test("quoted fields with commas, escaped quotes and newlines", () => {
    expect(parseCsv('a,"b, c","say ""hi""","line1\nline2"\n1,2,3,4')).toEqual([
      ["a", "b, c", 'say "hi"', "line1\nline2"],
      ["1", "2", "3", "4"],
    ]);
  });

  test("BOM, CRLF, lone CR and trailing blank lines", () => {
    expect(parseCsv(`${BOM}a,b\r\n1,2\r3,4\r\n\r\n\n`)).toEqual([
      ["a", "b"],
      ["1", "2"],
      ["3", "4"],
    ]);
  });

  test("keeps empty fields and interior blank lines", () => {
    expect(parseCsv("a,,c,\n\nx")).toEqual([["a", "", "c", ""], [""], ["x"]]);
  });

  test("lenient with stray quotes and unterminated quotes", () => {
    expect(parseCsv('5" pipe,x')).toEqual([['5" pipe', "x"]]);
    expect(parseCsv('a,"open')).toEqual([["a", "open"]]);
    expect(parseCsv("")).toEqual([]);
  });
});

describe("parseAmount", () => {
  test("money formats", () => {
    expect(parseAmount("$1,234.56")).toBe(1234.56);
    expect(parseAmount("(12.30)")).toBe(-12.3);
    expect(parseAmount("($1,000.00)")).toBe(-1000);
    expect(parseAmount("-$50.00")).toBe(-50);
    expect(parseAmount("$-50.00")).toBe(-50);
    expect(parseAmount("+$1.00")).toBe(1);
    expect(parseAmount(" 10.000 ")).toBe(10);
    expect(parseAmount(".5")).toBe(0.5);
    expect(parseAmount("USD 100")).toBe(100);
  });

  test("non-amounts are undefined", () => {
    for (const s of ["", " ", "-", "--", "n/a", "N/A", "+1.2%", "0.40%", "Cash", "1.2.3", "$", "()"])
      expect(parseAmount(s)).toBeUndefined();
  });
});

describe("Fidelity Portfolio_Positions", () => {
  const r = parsePositionsCsv(fixture("fidelity-positions.csv"));

  test("format, columns and accounts", () => {
    expect(r.format).toBe("fidelity");
    expect(r.headerLine).toBe(1);
    expect(r.columns).toMatchObject({ account: 0, accountName: 1, ticker: 2, name: 3, quantity: 4, price: 5, value: 7, costBasis: 13 });
    expect(r.columns.costPerShare).toBe(14);
    expect(r.accounts.map((a) => a.label)).toEqual(["Individual …5678", "ROTH IRA …4321"]);
    expect(r.accounts.map((a) => a.positions.length)).toEqual([4, 4]);
    expect(r.accounts.map(total)).toEqual([10000, 10495]);
    expect(r.asOf).toBe("2026-12-14");
    expect(r.warnings).toEqual([]);
  });

  test("core money market keeps its ticker without the **", () => {
    const spaxx = byTicker(r.accounts[0], "SPAXX")!;
    expect(spaxx).toMatchObject({ id: "csv-SPAXX", value: 1000, security: { ticker: "SPAXX", name: "HELD IN MONEY MARKET" } });
    expect(spaxx.quantity).toBeUndefined();
    expect(spaxx.fixedMix).toBeUndefined();
  });

  test("specific positions", () => {
    expect(byTicker(r.accounts[0], "BRK.B")).toMatchObject({ id: "csv-BRK.B", quantity: 5, price: 400, value: 2000, costBasis: 1500 });
    expect(byTicker(r.accounts[0], "BRK.B")!.priceAsOf).toBe("2026-12-14");
    expect(byTicker(r.accounts[1], "FZROX")!.security.name).toBe("FIDELITY ZERO TOTAL MARKET INDEX FUND, SYNTHETIC");
    expect(byTicker(r.accounts[1], "912828ZZ9")).toMatchObject({ quantity: 1000, price: 99.5, value: 995 });
  });

  test("Pending Activity, blank and footer lines are skipped", () => {
    const reasons = r.skipped.map((s) => s.reason);
    expect(r.skipped.find((s) => s.reason === "pending activity")?.line).toBe(6);
    expect(reasons.filter((x) => x === "text line")).toHaveLength(3);
    expect(reasons).toContain("blank row");
  });
});

describe("E*TRADE portfolio download", () => {
  const r = parsePositionsCsv(fixture("etrade-positions.csv"));

  test("format, label from the account summary, totals", () => {
    expect(r.format).toBe("etrade");
    expect(r.headerLine).toBe(6);
    expect(r.accounts).toHaveLength(1);
    expect(r.accounts[0].label).toBe("Individual Brokerage …1234");
    expect(r.accounts[0].positions).toHaveLength(5);
    expect(total(r.accounts[0])).toBe(15000);
    expect(r.skipped.find((s) => s.reason === "total row")?.line).toBe(12);
    expect(r.warnings).toEqual([]);
    expect(r.asOf).toBe("2026-12-14");
  });

  test("CASH row is plain cash; cost basis from Price Paid × Quantity", () => {
    const cash = r.accounts[0].positions.find((p) => p.id === "csv-cash")!;
    expect(cash).toEqual({ id: "csv-cash", security: { name: "Cash" }, value: 1000, fixedMix: { cash: 1 } });
    expect(byTicker(r.accounts[0], "VTI")).toMatchObject({ quantity: 20, price: 250, value: 5000, costBasis: 4000 });
    expect(byTicker(r.accounts[0], "BND")).toMatchObject({ quantity: 14.2857, value: 1000, costBasis: 1028.57 });
  });
});

describe("Schwab positions", () => {
  const r = parsePositionsCsv(fixture("schwab-positions.csv"));

  test("one account per section, labels masked", () => {
    expect(r.format).toBe("schwab");
    expect(r.columns).toMatchObject({ ticker: 0, name: 1, quantity: 2, price: 3, value: 6, costBasis: 9 });
    expect(r.accounts.map((a) => a.label)).toEqual(["Individual …123", "Roth IRA …456"]);
    expect(r.accounts.map((a) => a.positions.length)).toEqual([3, 2]);
    expect(r.accounts.map(total)).toEqual([5000, 2500]);
    expect(r.skipped.filter((s) => s.reason === "total row")).toHaveLength(2);
    expect(r.asOf).toBe("2026-12-14");
    expect(r.warnings).toEqual([]);
  });

  test("Cash & Cash Investments is plain cash", () => {
    const cash = r.accounts[0].positions.find((p) => !p.security.ticker)!;
    expect(cash).toEqual({ id: "csv-cash", security: { name: "Cash" }, value: 1500, fixedMix: { cash: 1 } });
    expect(byTicker(r.accounts[0], "SWTSX")).toMatchObject({ quantity: 50, price: 20, value: 1000, costBasis: 1100 });
  });

  test("older single-account layout with 'Positions for account …' preamble", () => {
    const csv = [
      '"Positions for account Individual XXXX-1234 as of 10:00 AM ET, 2026/12/14"',
      '""',
      '"Symbol","Description","Quantity","Price","Price Change $","Price Change %","Market Value","Day Change $","Day Change %","Cost Basis","Gain/Loss $","Gain/Loss %","Security Type"',
      '"SCHX","SCHWAB US LARGE-CAP ETF","10","$20.00","$0.10","0.5%","$200.00","$1.00","0.5%","$150.00","$50.00","33%","ETFs & Closed End Funds"',
      '"Cash & Money Market","--","--","--","--","--","$100.00","--","--","--","--","--","Cash and Money Market"',
      '"Account Total","--","--","--","--","--","$300.00","--","--","$150.00","$50.00","--",""',
    ].join("\r\n");
    const s = parsePositionsCsv(csv);
    expect(s.format).toBe("schwab");
    expect(s.accounts.map((a) => a.label)).toEqual(["Individual …1234"]);
    expect(s.accounts[0].positions.map((p) => p.id)).toEqual(["csv-SCHX", "csv-cash"]);
    expect(s.asOf).toBe("2026-12-14");
    expect(s.warnings).toEqual([]);
  });
});

describe("Vanguard download", () => {
  const r = parsePositionsCsv(fixture("vanguard-positions.csv"));

  test("accounts by Account Number; stops before the transactions table", () => {
    expect(r.format).toBe("vanguard");
    expect(r.accounts.map((a) => a.label)).toEqual(["Account …2222", "Account …4444"]);
    expect(r.accounts.map((a) => a.positions.length)).toEqual([3, 2]);
    expect(r.accounts.map(total)).toEqual([9000, 10250]);
    expect(r.skipped.at(-1)).toEqual({ line: 10, reason: "start of another table" });
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain("line 10");
  });

  test("specific positions", () => {
    expect(byTicker(r.accounts[0], "VMFXX")).toMatchObject({ id: "csv-VMFXX", quantity: 1000, price: 1, value: 1000 });
    expect(byTicker(r.accounts[1], "VFIFX")).toMatchObject({ quantity: 200, price: 50, value: 10000 });
    expect(byTicker(r.accounts[1], "VFIFX")!.security.name).toBe("VANGUARD TARGET RETIREMENT 2050 FUND");
  });
});

describe("generic files", () => {
  test("HSA-style table after title lines", () => {
    const r = parsePositionsCsv(fixture("generic-hsa-positions.csv"));
    expect(r.format).toBe("generic");
    expect(r.headerLine).toBe(4);
    expect(r.columns).toEqual({ name: 0, ticker: 1, quantity: 2, price: 3, value: 4 });
    expect(r.accounts).toHaveLength(1);
    expect(r.accounts[0].label).toBe("Imported account");
    expect(r.accounts[0].positions.map((p) => p.id)).toEqual(["csv-ABCDX", "csv-EFGHX", "csv-cash"]);
    expect(byTicker(r.accounts[0], "EFGHX")!.security.name).toBe("Example Bond Fund, Institutional");
    expect(total(r.accounts[0])).toBe(2750);
    expect(r.asOf).toBe("2026-12-14");
    expect(r.warnings).toEqual([]);
  });

  test("BOM + CRLF + quoted commas + parentheses negatives", () => {
    const r = parsePositionsCsv(
      `${BOM}"Symbol","Name","Shares","Market Value"\r\nXYZ,"Short, Inc.",-10,"($500.00)"\r\nABC,ABC Corp,3,"$1,234.50"\r\n\r\n`,
    );
    const [a] = r.accounts;
    expect(a.positions).toEqual([
      { id: "csv-XYZ", security: { ticker: "XYZ", name: "Short, Inc." }, quantity: -10, value: -500 },
      { id: "csv-ABC", security: { ticker: "ABC", name: "ABC Corp" }, quantity: 3, value: 1234.5 },
    ]);
  });

  test("value falls back to quantity × price, rounded to cents", () => {
    const r = parsePositionsCsv("Ticker,Qty,Price\nAAA,3,33.3333\nBBB,0.1,0.07\n");
    expect(r.accounts[0].positions.map((p) => p.value)).toEqual([100, 0.01]);
  });

  test("fund row with value but no quantity keeps value only", () => {
    const r = parsePositionsCsv("Symbol,Description,Quantity,Value\n,Stable Value Fund,,1000.00\n");
    expect(r.accounts[0].positions).toEqual([{ id: "csv-stable-value-fund", security: { name: "Stable Value Fund" }, value: 1000 }]);
  });

  test("duplicate tickers in one account get suffixed ids", () => {
    const r = parsePositionsCsv("Symbol,Quantity,Value\nVTI,1,250\nVTI,2,500\nVTI,3,750\n");
    expect(r.accounts[0].positions.map((p) => p.id)).toEqual(["csv-VTI", "csv-VTI-2", "csv-VTI-3"]);
  });

  test("prefers the most specific value column", () => {
    const r = parsePositionsCsv("Symbol,Quantity,Today's Gain/Loss Dollar,Value,Current Value\nVTI,1,5,1,250\n");
    expect(r.columns.value).toBe(4);
    expect(r.accounts[0].positions[0].value).toBe(250);
  });

  test("rows with neither quantity nor value are skipped; quantity-only rows warn", () => {
    const r = parsePositionsCsv("Symbol,Quantity,Value\nAAA,--,--\nBBB,5,\n");
    expect(r.skipped).toEqual([{ line: 2, reason: "no quantity or value" }]);
    expect(r.accounts[0].positions).toEqual([{ id: "csv-BBB", security: { ticker: "BBB" }, quantity: 5, value: 0 }]);
    expect(r.warnings[0]).toContain("BBB");
  });

  test("a total row that disagrees with the positions warns", () => {
    const r = parsePositionsCsv("Symbol,Quantity,Value\nAAA,1,100\nTotal,,500\n");
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain("$500.00");
  });

  test("a fund named 'Total …' is not a total row", () => {
    const r = parsePositionsCsv("Description,Symbol,Shares,Value\nTotal Bond Market Index,BND,10,700\n");
    expect(r.accounts[0].positions[0].security).toEqual({ ticker: "BND", name: "Total Bond Market Index" });
  });
});

describe("manual column override", () => {
  const csv = "Col A,Col B,Col C,Col D\nVTI,Total market,10,2500\nVXUS,Intl,20,1200\n";

  test("unrecognized headers find nothing on their own", () => {
    const r = parsePositionsCsv(csv);
    expect(r.accounts).toEqual([]);
    expect(r.warnings[0]).toContain("No header row found");
  });

  test("the user's mapping reads the rows; the header line is skipped", () => {
    const r = parsePositionsCsv(csv, { columns: { ticker: 0, name: 1, quantity: 2, value: 3 } });
    expect(r.columns).toEqual({ ticker: 0, name: 1, quantity: 2, value: 3 });
    expect(r.skipped).toEqual([{ line: 1, reason: "no quantity or value" }]);
    expect(r.accounts[0].positions.map((p) => [p.id, p.quantity, p.value])).toEqual([
      ["csv-VTI", 10, 2500],
      ["csv-VXUS", 20, 1200],
    ]);
  });

  test("overrides a detected mapping", () => {
    const r = parsePositionsCsv("Symbol,Quantity,Value,Other\nVTI,1,250,999\n", { columns: { ticker: 0, quantity: 1, value: 3 } });
    expect(r.headerLine).toBe(1);
    expect(r.accounts[0].positions[0].value).toBe(999);
  });
});

describe("never throws", () => {
  test("no header row", () => {
    const r = parsePositionsCsv("hello\nworld\n1,2,3\n");
    expect(r).toMatchObject({ format: "generic", accounts: [], header: [] });
    expect(r.warnings).toHaveLength(1);
  });

  test("empty and odd input", () => {
    for (const input of ["", BOM, "\n\n\n", '"""', ",,,,\n,,,", "\u0000\u0001\u0002", "Symbol,Quantity\n"]) {
      const r = parsePositionsCsv(input);
      expect(r.accounts).toEqual([]);
      expect(r.warnings.length).toBeGreaterThan(0);
    }
    expect(parsePositionsCsv(undefined as unknown as string).warnings).toEqual(["The file is empty."]);
    expect(parsePositionsCsv("a,b", { columns: { ticker: -1, value: 1.5 } }).accounts).toEqual([]);
  });

  test("header beyond the first 30 lines is not found", () => {
    const r = parsePositionsCsv(`${"note\n".repeat(30)}Symbol,Quantity\nVTI,1\n`);
    expect(r.accounts).toEqual([]);
  });
});

describe("guessTaxBucket", () => {
  test("reads common account names", () => {
    expect(guessTaxBucket("ROTH IRA …4321")).toBe("roth");
    expect(guessTaxBucket("Rollover IRA")).toBe("traditional");
    expect(guessTaxBucket("401(k) Plan")).toBe("traditional");
    expect(guessTaxBucket("Health Savings Account")).toBe("hsa");
    expect(guessTaxBucket("Individual …5678")).toBe("brokerage");
    expect(guessTaxBucket("Bird watching fund")).toBe("brokerage");
  });
});
