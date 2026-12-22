import { describe, expect, test } from "bun:test";
import {
  type HoldingsResponse,
  liveTickers,
  mapItem,
  PlaidApiError,
  type PlaidCall,
  type PlaidItem,
  repriceLive,
  syncAll,
  taxBucketFor,
} from "./plaid";
import type { Account, Position, PriceBook } from "./types";

// Synthetic responses in Plaid's shape. Values are made up.
const item: PlaidItem = {
  itemId: "item-1",
  accessToken: "access-sandbox-1",
  env: "sandbox",
  institution: "Test Brokerage",
  createdAt: "2026-12-01T00:00:00Z",
};
const pItem = { item_id: "item-1", institution_id: "ins_1", institution_name: "Test Brokerage", products: ["investments"] };
const ira = {
  account_id: "acc-ira",
  name: "IRA",
  official_name: "Rollover IRA",
  mask: "1234",
  type: "investment",
  subtype: "ira",
  balances: { current: 1110 },
};
const holdings: HoldingsResponse = {
  item: pItem,
  accounts: [ira],
  securities: [
    {
      security_id: "s-vti",
      ticker_symbol: "VTI",
      name: "Vanguard Total Stock Market ETF",
      type: "etf",
      subtype: "etf",
      is_cash_equivalent: false,
    },
    { security_id: "s-cash", ticker_symbol: "CUR:USD", name: "U S Dollar", type: "cash", is_cash_equivalent: true },
  ],
  holdings: [
    { account_id: "acc-ira", security_id: "s-vti", quantity: 3, institution_price: 300, institution_value: 900, cost_basis: 600 },
    { account_id: "acc-ira", security_id: "s-cash", quantity: 10, institution_price: 1, institution_value: 10 },
  ],
};

describe("mapping", () => {
  test("tax buckets from Plaid subtypes", () => {
    expect(taxBucketFor("investment", "401k")).toBe("traditional");
    expect(taxBucketFor("investment", "roth 401k")).toBe("roth");
    expect(taxBucketFor("investment", "hsa")).toBe("hsa");
    expect(taxBucketFor("investment", "brokerage")).toBe("brokerage");
    expect(taxBucketFor("investment", "529")).toBe("none");
    expect(taxBucketFor("depository", "checking")).toBe("cash");
    expect(taxBucketFor("credit", "credit card")).toBe("none");
  });

  test("holdings become positions; unreported cash becomes a cash line", () => {
    const [a] = mapItem({ item, accounts: [ira], holdings, on: "2026-12-14" });
    expect(a).toMatchObject({ id: "plaid-acc-ira", name: "Rollover IRA …1234", type: "investment", taxBucket: "traditional" });
    expect(a.positions.map((p) => [p.security.ticker ?? p.security.name, p.value])).toEqual([
      ["VTI", 900],
      ["Cash", 10],
      ["Cash (not itemized)", 200],
    ]);
    expect(a.positions[0].security).toMatchObject({ plaidSecurityId: "s-vti", plaidType: "etf" });
  });

  test("a balance the institution didn't send is marked, so 0 isn't read as empty", () => {
    const [empty, unknown] = [0, null].map(
      (current) => mapItem({ item, accounts: [{ ...ira, balances: { current } }], on: "2026-12-14" })[0],
    );
    expect(empty.plaid?.balanceMissing).toBeUndefined();
    expect(unknown.plaid?.balanceMissing).toBe(true);
  });

  test("bank balance is cash; card balance is owed with its APR", () => {
    const accounts = [
      { account_id: "chk", name: "Checking", mask: "0001", type: "depository", subtype: "checking", balances: { current: 50 } },
      { account_id: "card", name: "Card", mask: "0002", type: "credit", subtype: "credit card", balances: { current: 75.5 } },
    ];
    const [chk, card] = mapItem({
      item,
      accounts,
      liabilities: {
        item: pItem,
        accounts,
        liabilities: { credit: [{ account_id: "card", aprs: [{ apr_percentage: 24.9, apr_type: "purchase_apr" }] }] },
      },
      on: "2026-12-14",
    });
    expect(chk.positions).toEqual([{ id: "balance", security: { name: "Cash" }, value: 50, fixedMix: { cash: 1 } }]);
    expect(card).toMatchObject({ type: "credit", owed: 75.5, rate: 24.9, positions: [] });
  });
});

describe("sync", () => {
  test("calls only what each Item has, refreshes empty investments once, keeps going after a failure", async () => {
    const calls: string[] = [];
    const broken: PlaidItem = { ...item, itemId: "item-2", accessToken: "access-sandbox-2", institution: "Test Bank" };
    const call: PlaidCall = async <T>(op: string, body: Record<string, unknown>) => {
      calls.push(`${op}:${body.access_token}`);
      if (body.access_token === "access-sandbox-2") throw new PlaidApiError(400, "ITEM_LOGIN_REQUIRED", "login required");
      if (op === "accounts_get") return { item: pItem, accounts: [ira] } as T;
      if (op === "investments_holdings_get") return { ...holdings, holdings: [] } as T;
      return {} as T;
    };
    const previous = [{ ...mapItem({ item: broken, accounts: [ira], on: "2026-12-01" })[0], id: "kept" }];
    const r = await syncAll(call, [item, broken], previous, "2026-12-14");
    expect(calls).toEqual([
      "accounts_get:access-sandbox-1",
      "investments_holdings_get:access-sandbox-1",
      "investments_refresh:access-sandbox-1",
      "item_get:access-sandbox-1",
      "accounts_get:access-sandbox-2",
    ]);
    expect(r.items[0].refreshed).toBe(true);
    expect(r.items[0].pulls).toHaveLength(1); // counts toward the daily allowance
    expect(r.items[1].error?.code).toBe("ITEM_LOGIN_REQUIRED");
    expect(r.errors[0].message).toMatch(/sign in again/);
    expect(r.accounts.map((a) => a.id)).toEqual(["plaid-acc-ira", "kept"]);
    // Holdings not in yet: a single balance line stands in.
    expect(r.accounts[0].positions).toEqual([
      { id: "balance", security: { name: "Rollover IRA …1234 balance", plaidSecurityId: "balance-acc-ira" }, value: 1110 },
    ]);
    expect(r.accounts[0].plaid?.holdingsShared).toBe(true);
  });
});

describe("asking for new numbers", () => {
  const run = async (pull: string[], refresh: () => unknown = () => ({})) => {
    const calls: string[] = [];
    const call: PlaidCall = async <T>(op: string) => {
      calls.push(op);
      if (op === "investments_refresh") return refresh() as T;
      if (op === "accounts_get") return { item: pItem, accounts: [ira] } as T;
      if (op === "investments_holdings_get") return holdings as T;
      return { status: { investments: { last_successful_update: "2026-12-22T17:00:00Z" }, transactions: null } } as T;
    };
    return { calls, r: await syncAll(call, [item], [], "2026-12-22", new Set(pull)) };
  };

  test("only for the connections asked for, before reading; says how old the data is", async () => {
    const { calls, r } = await run(["item-1"]);
    expect(calls).toEqual(["investments_refresh", "accounts_get", "investments_holdings_get", "item_get"]);
    expect(r.items[0].dataAsOf).toBe("2026-12-22T17:00:00Z");
    expect((await run([])).calls).not.toContain("investments_refresh");
  });

  test("a refusal still reads what Plaid has, and is remembered", async () => {
    const { r } = await run(["item-1"], () => {
      throw new PlaidApiError(400, "CREDITS_EXHAUSTED", "no more");
    });
    expect(r.errors).toEqual([]);
    expect(r.accounts[0].positions.length).toBeGreaterThan(1);
    expect(r.items[0].pullError?.code).toBe("CREDITS_EXHAUSTED");
    expect(r.items[0].error).toBeUndefined();
  });
});

describe("live prices for linked holdings", () => {
  const pos = (ticker: string, quantity: number, price: number, extra: Partial<Position> = {}): Position => ({
    id: ticker,
    security: { ticker, plaidType: "etf" },
    quantity,
    price,
    priceAsOf: "2026-12-16",
    value: quantity * price,
    ...extra,
  });
  const account = (positions: Position[]): Account => ({
    id: "p1",
    name: "Brokerage",
    institution: "Test",
    source: "plaid",
    type: "investment",
    taxBucket: "brokerage",
    asOf: "2026-12-16",
    positions,
  });
  const book: PriceBook = {
    VTI: { price: 309, asOf: "2026-12-17", source: "t" },
    OLD: { price: 50, asOf: "2026-12-16", source: "t" },
    ODD: { price: 1, asOf: "2026-12-17", source: "t" },
    SPAXX: { price: 1, asOf: "2026-12-17", source: "t", kind: "moneymarket" },
  };

  test("a newer quote revalues the shares; same-day, far-off and cash ones don't", () => {
    const a = account([
      pos("VTI", 10, 300),
      pos("OLD", 10, 49),
      pos("ODD", 10, 40), // 40x away: a different security behind the ticker
      pos("SPAXX", 500, 1, { security: { ticker: "SPAXX", plaidType: "mutual fund" } }),
      pos("SGOV", 10, 100, { security: { ticker: "SGOV", plaidType: "etf", plaidCashEquivalent: true } }),
    ]);
    const r = repriceLive(a, book);
    expect(r.positions.map((p) => [p.id, p.value])).toEqual([
      ["VTI", 3090],
      ["OLD", 490],
      ["ODD", 400],
      ["SPAXX", 500],
      ["SGOV", 1000],
    ]);
    expect(r.positions[0].priceAsOf).toBe("2026-12-17");
    expect(liveTickers(a)).toEqual(["VTI", "OLD", "ODD", "SPAXX"]);
  });

  test("manual accounts and unchanged accounts come back as they were", () => {
    const a = account([pos("OLD", 1, 50)]);
    expect(repriceLive(a, book)).toBe(a);
    const m = { ...account([pos("VTI", 1, 300)]), source: "manual" as const };
    expect(repriceLive(m, book)).toBe(m);
  });
});
