import { expect, type Page, test } from "@playwright/test";
import { newCode, openKeys, sealPart } from "../src/core/daily/daily";
import { axe, confirmSaved, createVault, fakeHistory, fakePrices, unlock, watchForProblems } from "./helpers";

// Refreshing linked accounts within limits, and sorting and filtering tables. Plaid is faked at
// our relay's address; names and amounts are made up.

const SHOTS = process.env.SHOTS;
const START = new Date("2026-12-22T15:00:00");

const sec = (id: string, ticker: string, type = "etf") => ({ security_id: id, ticker_symbol: ticker, name: `${ticker} Example`, type });
const hold = (account_id: string, security_id: string, value: number, cost: number) => ({
  account_id,
  security_id,
  quantity: value / 10,
  institution_price: 10,
  institution_value: value,
  cost_basis: cost,
});
const investAccounts = [
  { account_id: "tax", name: "Example Taxable", mask: "1111", type: "investment", subtype: "brokerage", balances: { current: 6000 } },
  { account_id: "roth", name: "Example Roth", mask: "2222", type: "investment", subtype: "roth", balances: { current: 3000 } },
  { account_id: "old", name: "Old 401k", mask: "3333", type: "investment", subtype: "401k", balances: { current: 0 } },
];
const bankAccounts = [
  { account_id: "chk", name: "Example Checking", mask: "4444", type: "depository", subtype: "checking", balances: { current: 1000 } },
  { account_id: "card", name: "Example Card", mask: "5555", type: "credit", subtype: "credit card", balances: { current: 200 } },
];

async function fakePlaid(page: Page) {
  const calls: string[] = [];
  const fake = { calls, dataAt: START.getTime() - 5 * 3600e3, hold: null as Promise<void> | null };
  await page.route(
    (url) => url.port === "8787" && url.pathname.startsWith("/plaid/"),
    async (route) => {
      const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
      const op = new URL(route.request().url()).pathname.split("/").at(-1)!;
      const invest = route.request().postDataJSON().access_token === "access-sandbox-invest";
      calls.push(`${invest ? "invest" : "bank"}:${op}`);
      const item = { item_id: invest ? "invest" : "bank", products: invest ? ["investments"] : ["transactions"] };
      const accounts = invest ? investAccounts : bankAccounts;
      const json: Record<string, unknown> = {
        accounts_get: { item, accounts },
        investments_holdings_get: {
          item,
          accounts,
          securities: [sec("s1", "VTI"), sec("s2", "VXUS"), sec("s3", "SGOV"), sec("s4", "ACHP", "equity")],
          holdings: [
            hold("tax", "s1", 3000, 2000),
            hold("tax", "s3", 1000, 1000),
            hold("tax", "s4", 2000, 2500),
            hold("roth", "s1", 1000, 900),
            hold("roth", "s2", 2000, 1500),
          ],
        },
        investments_refresh: {},
        item_get: {
          item,
          status: {
            [invest ? "investments" : "transactions"]: { last_successful_update: new Date(fake.dataAt).toISOString() },
          },
        },
      };
      if (op === "investments_refresh" && fake.hold) await fake.hold;
      return route.fulfill({ json: json[op] ?? {}, headers: cors });
    },
  );
  return fake;
}

async function openLinked(page: Page) {
  await page.clock.install({ time: START });
  await fakePrices(page, {});
  const fake = await fakePlaid(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Try it without an account" }).click();
  await createVault(page);
  await confirmSaved(page);
  await page.getByRole("link", { name: "Add an account" }).click();
  await page.getByLabel("Import connections from a file").setInputFiles({
    name: "c.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        env: "sandbox",
        client_id: "0123456789abcdef01234567",
        secret: "0123456789abcdef0123456789",
        items: [
          { item_id: "invest", access_token: "access-sandbox-invest", institution: "Example Invest" },
          { item_id: "bank", access_token: "access-sandbox-bank", institution: "Example Bank" },
        ],
      }),
    ),
  });
  await expect(page.getByRole("status").filter({ hasText: "Imported 2 connections" })).toBeVisible();
  return fake;
}

test("refresh: shows how old each account is, and keeps within the limits", async ({ page }, info) => {
  const done = watchForProblems(page);
  const { calls } = await openLinked(page);
  const pulls = () => calls.filter((c) => c.endsWith("investments_refresh"));
  const roth = page.getByRole("button", { name: /^Example Roth/ });
  await expect(roth).toContainText("Updated 5 hr ago · checked just now");
  expect(pulls()).toEqual([]); // reading on arrival never asks for new numbers

  // Just read: nothing to do for a minute, unless new numbers can be asked for.
  await expect(page.getByRole("button", { name: "Refresh Example Checking …4444 and 1 more at Example Bank" })).toBeDisabled();
  await page.getByRole("button", { name: "Refresh Example Roth …2222 and 2 more at Example Invest" }).click();
  await expect(page.getByRole("status").first()).toHaveText("Refreshed Example Invest.");
  expect(pulls()).toEqual(["invest:investments_refresh"]);
  await expect(page.getByText("5 of 6 on-demand updates left today, next one in 30 min")).toBeVisible();
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/accounts-${info.project.name}.png`, fullPage: true });

  // Two minutes on: everything can be read again, but new numbers have to wait.
  await page.clock.fastForward(2 * 60_000);
  calls.length = 0;
  await page.getByRole("button", { name: "Refresh all" }).click();
  await expect(page.getByRole("status").first()).toHaveText(
    /Refreshed Example Invest and Example Bank\. Example Invest can be asked for new numbers again in 28 min/,
  );
  expect(calls).toContain("bank:accounts_get");
  expect(calls).toContain("invest:accounts_get");
  expect(pulls()).toEqual([]);

  // Half an hour on, it can. (The vault has locked itself; the count of pulls is kept in it.)
  await page.clock.fastForward(30 * 60_000);
  await unlock(page);
  await page.getByRole("link", { name: "Accounts" }).click();
  // Unlocking read the latest, but left asking for new numbers to the button: the last pull was recent.
  await expect.poll(() => calls.filter((c) => c === "invest:accounts_get").length).toBe(2);
  expect(pulls()).toEqual([]);
  await page.getByRole("button", { name: "Refresh all" }).click();
  await expect(page.getByRole("status").first()).toContainText("Refreshed Example Invest");
  expect(pulls()).toEqual(["invest:investments_refresh"]);
  await expect(page.getByText("4 of 6 on-demand updates left today")).toBeVisible();

  // Accounts: hide the empty one, search, and sort by two columns.
  await page.getByLabel("Hide accounts at $0").check();
  await expect(page.getByRole("button", { name: /^Old 401k/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Assets/ })).toContainText("3 of 4");
  await page.getByLabel("Filter accounts").fill("example bank");
  await expect(page.getByRole("button", { name: /^Assets/ })).toContainText("$1,000.00");
  await page.getByLabel("Filter accounts").fill("");
  const sort = page.getByRole("group", { name: "Sort accounts" });
  await sort.getByLabel("Sort by").selectOption("institution");
  await sort.getByRole("button", { name: "Add a column" }).click();
  await expect(sort.getByLabel("Then by")).toHaveValue("value");
  await expect(page.locator("#group-assets > li button[class*=min-h-14]")).toHaveText([/Checking/, /Taxable/, /Roth/]);
  done();
});

test("unlocking asks for new numbers when they're old, and shows it on every page", async ({ page }, info) => {
  const done = watchForProblems(page);
  const fake = await openLinked(page);
  await page.getByRole("link", { name: "Overview" }).click();
  await expect(page.getByText("Some numbers are out of date")).toHaveCount(0);

  // Three days later: it locked itself, and Plaid hasn't heard from either institution since.
  let release = () => {};
  fake.hold = new Promise((r) => {
    release = r;
  });
  fake.calls.length = 0;
  await page.clock.fastForward(3 * 24 * 3600e3);
  await unlock(page);
  await expect(page.getByText(/^Refreshing Example Invest and Example Bank…/)).toBeVisible();
  await expect(page.locator("#nw + p")).toHaveText("$9,800"); // saved numbers show meanwhile
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/refreshing-overview-${info.project.name}.png` });
  await page.getByRole("link", { name: "Accounts" }).click();
  await expect(page.getByRole("button", { name: /^Example Roth/ })).toContainText("Refreshing…");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/refreshing-accounts-${info.project.name}.png` });
  release();

  // It read everything, but the numbers are still old: say so, by connection and by account.
  await expect(page.getByText("Some numbers are out of date")).toBeVisible();
  expect(fake.calls.filter((c) => c.endsWith("investments_refresh"))).toEqual(["invest:investments_refresh"]);
  await expect(page.getByRole("button", { name: /^Example Roth/ })).toContainText("Out of date");
  await expect(page.getByRole("button", { name: /^Assets/ })).toContainText("4 out of date");
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/outdated-accounts-${info.project.name}.png` });
  await page.getByRole("link", { name: "Holdings" }).click();
  await expect(page.getByText("Example Bank: numbers from 3 days ago.")).toBeVisible();

  // New numbers arrive: the warning goes.
  fake.dataAt = START.getTime() + 3 * 24 * 3600e3;
  await page.clock.fastForward(2 * 60_000);
  await page.getByRole("button", { name: "Refresh all" }).click();
  await expect(page.getByText("Some numbers are out of date")).toHaveCount(0);
  done();
});

test("holdings: sort by several columns, filter, and everything on the page follows", async ({ page }, info) => {
  const done = watchForProblems(page);
  await openLinked(page);
  await page.getByRole("link", { name: "Holdings" }).click();
  const table = page.getByRole("region", { name: "Holdings" }).last();
  const names = table.locator("tbody th button > span:first-child");
  await expect(names).toHaveText(["VTI", "ACHP", "VXUS", "SGOV", "Cash"]);

  // Two keys: class A to Z, then value smallest first.
  const sort = page.getByRole("group", { name: "Sort holdings" });
  await sort.getByLabel("Sort by").selectOption("class");
  await sort.getByRole("button", { name: "Add a column" }).click();
  await sort.getByLabel("Then by").selectOption("value");
  await sort.getByRole("button", { name: /^Largest first/ }).click();
  await expect(names).toHaveText([/^(SGOV|Cash)$/, /^(SGOV|Cash)$/, "VXUS", "ACHP", "VTI"]);
  if (info.project.name === "desktop") {
    // The headings do the same: click to sort, Shift-click to add.
    await table.getByRole("button", { name: "Gain %" }).click();
    await expect(names.first()).toHaveText("VTI");
    await expect(table.getByRole("columnheader", { name: "Gain %" })).toHaveAttribute("aria-sort", "descending");
    await table.getByRole("button", { name: "Holding" }).click({ modifiers: ["Shift"] });
    await expect(sort.getByLabel("Then by")).toHaveValue("name");
  }
  await sort.getByRole("button", { name: "Reset" }).click();
  await expect(names.first()).toHaveText("VTI");

  // Filter to the Roth account: total, gain, mix and rows all change.
  const filters = page.getByRole("group", { name: "Filters" });
  await filters.locator("summary", { hasText: "Account" }).click();
  await filters.getByLabel(/Example Roth/).check();
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/filter-open-${info.project.name}.png` });
  await page.keyboard.press("Escape");
  await expect(filters.getByLabel(/Example Roth/)).toBeHidden();
  await expect(names).toHaveText(["VXUS", "VTI"]);
  await expect(page.getByText("in 2 holdings, 30.0% of your assets")).toBeVisible();
  await expect(page.getByText("+$600.00 (+25.0%)")).toBeVisible();
  await expect(table.getByRole("row", { name: /VTI/ })).toContainText("33.3%");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/holdings-${info.project.name}.png`, fullPage: true });

  // It follows you to the Overview, where net worth stays whole.
  await page.getByRole("link", { name: "Overview" }).click();
  await expect(page.locator("#nw + p")).toHaveText("$9,800");
  await expect(page.getByText("Share of $3,000.00 in assets that match.")).toBeVisible();
  await expect(page.getByRole("table", { name: "Assets by tax treatment" }).getByRole("row")).toHaveCount(2);
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/overview-${info.project.name}.png`, fullPage: true });
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByText("Share of $10,000.00 in assets.")).toBeVisible();

  // Choosing a class in the mix, then text, narrows further.
  await page.getByRole("link", { name: "Holdings" }).click();
  await page
    .getByRole("group", { name: "Show one class" })
    .getByRole("button", { name: /^US stocks/ })
    .click();
  await expect(names).toHaveText(["VTI", "ACHP"]);
  await page.getByLabel("Filter by ticker or name").fill("ach");
  await expect(names).toHaveText(["ACHP"]);
  await expect(page.getByText("−$500.00 (−20.0%)")).toBeVisible();
  await page.getByLabel("Filter by ticker or name").fill("nothing");
  await expect(page.getByText("No holdings match.")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(names).toHaveCount(5);
  done();
});

test("sectors: choosing one narrows the companies, and the page follows the filter", async ({ page }, info) => {
  const done = watchForProblems(page);
  await page.route("**/funds/index.json", (route) =>
    route.fulfill({
      json: {
        v: 1,
        built: "2026-12-17",
        funds: {
          VTI: {
            name: "Example Total Market",
            asOf: "2026-09-30",
            mix: { stocks: 1, bonds: 0, cash: 0, other: 0 },
            sectors: { tech: 0.5, health: 0.5 },
            top: [
              { n: "Acme Chips Inc", t: "ACHP", s: "tech", w: 0.1 },
              { n: "Zeta Health Co", t: "ZHLT", s: "health", w: 0.05 },
            ],
            count: 3000,
          },
        },
        stocks: { ACHP: { s: "tech", i: "Semiconductors" } },
        fees: { VTI: 0.0003 },
      },
    }),
  );
  await openLinked(page);
  await page.getByRole("link", { name: "Sectors" }).click();
  const companies = page.getByRole("region", { name: "Companies you own" }).last().locator("tbody th > span:first-child");
  await expect(companies).toHaveText(["ACHP", "ZHLT"]); // $2,400 and $200
  await page
    .getByRole("group", { name: "Sort companies" })
    .getByRole("button", { name: /^Largest first/ })
    .click();
  await expect(companies).toHaveText(["ZHLT", "ACHP"]);
  await page.getByRole("table", { name: "Stocks by sector", exact: true }).getByRole("button", { name: "Health care" }).click();
  await expect(companies).toHaveText(["ZHLT"]);
  await axe(page);
  await page.getByRole("button", { name: "Remove filter: Health care" }).click();

  // Filter to the Roth: only VTI's share of each company is left, and VXUS isn't looked through.
  const filters = page.getByRole("group", { name: "Filters" });
  await filters.locator("summary", { hasText: "Account" }).click();
  await filters.getByLabel(/Example Roth/).check();
  await page.keyboard.press("Escape");
  await expect(page.getByText(/^\$3,000 in stocks/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Companies you own" }).last().getByRole("row", { name: /ACHP/ })).toContainText("$100");
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/sectors-${info.project.name}.png`, fullPage: true });
  done();
});

test("daily updates: nights the app was closed become real points, and a missed connection an estimate", async ({ page }, info) => {
  const done = watchForProblems(page);
  const code = newCode();
  const server = { keys: null as unknown, days: new Map<string, unknown>(), cleared: [] as string[] };
  await page.route(
    (url) => url.port === "8787" && url.pathname.startsWith("/daily"),
    async (route) => {
      const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      const op = new URL(route.request().url()).pathname.slice("/daily".length);
      const body = route.request().postDataJSON();
      if (op === "/keys") server.keys = body;
      if (op === "/off") server.keys = null;
      if (op === "/clear")
        for (const d of body.ids) {
          server.days.delete(d);
          server.cleared.push(d);
        }
      const status = server.cleared.length || server.days.size ? { at: "2026-12-25T03:30:00Z", ok: true } : null;
      const parts = [...server.days].map(([id, doc]) => ({ id, doc }));
      return route.fulfill({ json: op ? { ok: true } : { on: !!server.keys, status, parts, more: false }, headers });
    },
  );
  await fakeHistory(page, {});
  await openLinked(page);

  const panel = page.getByRole("region", { name: "Daily updates" });
  await panel.getByLabel("Code").fill("daily-nope");
  await panel.getByRole("button", { name: "Turn on" }).click();
  await expect(panel.getByRole("alert")).toContainText("That code doesn't look right");
  await axe(page);
  if (SHOTS) await panel.screenshot({ path: `${SHOTS}/daily-off-${info.project.name}.png` });
  await panel.getByLabel("Code").fill(code);
  await panel.getByRole("button", { name: "Turn on" }).click();
  await expect(panel.getByText("The first run is tonight.")).toBeVisible();
  const sent = await openKeys(code, server.keys as Parameters<typeof openKeys>[1]);
  expect(sent.items.map((i) => i.itemId)).toEqual(["invest", "bank"]);
  expect(JSON.stringify(server.keys)).not.toContain("access-sandbox");
  await page.waitForTimeout(100);
  await page.clock.runFor(3000); // today's own point is saved

  // Two nights pass. The bank couldn't be read on the second.
  const cash = (id: string, item: string, value: number) => ({
    id: `plaid-${id}`,
    name: id,
    institution: "",
    source: "plaid" as const,
    type: "cash" as const,
    taxBucket: "cash" as const,
    asOf: "2026-12-23",
    plaid: { itemId: item, accountId: id, type: "depository" },
    positions: [{ id: "balance", security: { name: "Cash" }, value, fixedMix: { cash: 1 } }],
  });
  const save = async (id: string, itemId: string, accounts: ReturnType<typeof cash>[] | null) =>
    server.days.set(id, await sealPart(code, id, { v: 1, d: id.slice(0, 10), itemId, accounts }));
  await save("2026-12-23-0", "invest", [cash("tax", "invest", 7000)]);
  await save("2026-12-23-1", "bank", [cash("chk", "bank", 500)]);
  await save("2026-12-24-0", "invest", [cash("tax", "invest", 7100)]);
  await save("2026-12-24-1", "bank", null);
  await page.clock.fastForward(3 * 24 * 3600e3);
  await unlock(page);
  await page.getByRole("link", { name: "History" }).click();
  await page.getByText("Show as a table").click();
  const rows = page.getByRole("region", { name: "Net worth by day" });
  await expect(rows.getByRole("row", { name: /Dec 23, 2026/ })).toHaveText(/Dec 23, 2026\s*\$7,500/);
  await expect(rows.getByRole("row", { name: /Dec 24, 2026/ })).toHaveText(/Dec 24, 2026 \(est\.\)\s*\$7,900/); // last known bank: $800
  expect(server.cleared).toHaveLength(4);

  await page.getByRole("link", { name: "Accounts", exact: true }).click();
  await expect(panel.getByText(/Last ran/)).toBeVisible();
  await axe(page);
  if (SHOTS) await panel.screenshot({ path: `${SHOTS}/daily-on-${info.project.name}.png` });
  await panel.getByRole("button", { name: "Turn off" }).click();
  await expect(panel.getByRole("button", { name: "Turn on" })).toBeVisible();
  expect(server.keys).toBeNull();
  done();
});

test("individual stocks: which ones no fund covers, and how much they are", async ({ page }, info) => {
  const done = watchForProblems(page);
  const fund = (name: string) => ({
    name,
    asOf: "2026-09-30",
    mix: { stocks: 1, bonds: 0, cash: 0, other: 0 },
    sectors: { tech: 1 },
    top: [],
    count: 500,
  });
  await page.route("**/funds/index.json", (route) =>
    route.fulfill({
      json: {
        v: 1,
        built: "2026-12-22",
        funds: { SPY: fund("Example 500"), VTI: fund("Example Total Market") },
        stocks: { ACHP: { s: "tech" } },
        held: { ACHP: { VTI: 0.001 } },
      },
    }),
  );
  await openLinked(page);
  await page.getByRole("link", { name: "Individual stocks" }).click();
  await expect(page.getByRole("heading", { name: "Individual stocks outside your funds" })).toBeVisible();

  // VTI, which is owned, holds it; the S&P 500 doesn't.
  await expect(page.getByText(/^Every individual stock you hold is also in the S&P 500 or any fund you own/)).toBeVisible();
  await expect(page.getByText("None: they're all covered.")).toBeVisible();
  await page.getByRole("button", { name: "S&P 500 only" }).click();
  await expect(page.getByText("of your assets: $2,000.00 in 1 stock")).toBeVisible();
  await expect(page.getByText("20.0%", { exact: true }).first()).toBeVisible();
  const row = page.getByRole("row", { name: /ACHP/ });
  await expect(row).toContainText("Technology");
  await expect(row).toContainText("$4.00"); // 0.1% of $4,000 in VTI
  await expect(page.getByText(/Not checked: VXUS/)).toBeVisible();
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/stocks-${info.project.name}.png`, fullPage: true });

  // Listing covered stocks as well marks nothing here as outside once VTI counts.
  await page.getByRole("button", { name: "S&P 500 or a fund I own" }).click();
  await page.getByLabel("Also list the covered stocks (1)").check();
  await expect(row).toBeVisible();
  await expect(row).not.toContainText("outside");
  await axe(page);
  done();
});

test("outside the S&P 500: direct and inside funds, added up", async ({ page }, info) => {
  const done = watchForProblems(page);
  await page.route("**/funds/index.json", (route) =>
    route.fulfill({
      json: {
        v: 1,
        built: "2026-12-24",
        funds: {
          VTI: {
            name: "Example Total Market",
            asOf: "2026-09-30",
            mix: { stocks: 1, bonds: 0, cash: 0, other: 0 },
            sectors: { tech: 1 },
            top: [],
            count: 3,
          },
        },
        stocks: { ACHP: { s: "tech" } },
        held: { ACHP: { VTI: 0.001 }, BIGC: { VTI: 0.5 }, "~FARAWAY": { VTI: 0.01 }, "~BOUGHT": { VTI: 0.002 } },
        names: { ACHP: "Example Chips", BIGC: "Big Co", "~FARAWAY": "Faraway Ltd", "~BOUGHT": "Bought Co" },
        gone: ["~BOUGHT"],
        sp500: { asOf: "2026-12-24", tickers: ["BIGC"] },
      },
    }),
  );
  await openLinked(page);
  await page.getByRole("link", { name: "Outside S&P 500" }).click();
  await expect(page.getByRole("heading", { name: "Stocks outside the S&P 500" })).toBeVisible();

  // $2,000 of ACHP directly, plus 0.1% + 1% of $4,000 in VTI.
  await expect(page.getByText("$2,044.00", { exact: true })).toBeVisible();
  await expect(page.getByText("of your assets, in 2 companies")).toBeVisible();
  await expect(page.getByRole("row", { name: /ACHP/ })).toContainText("$2,004.00");
  await expect(page.getByRole("row", { name: /Faraway Ltd/ })).toContainText("VTI $40.00");
  await expect(page.getByText("Big Co")).toHaveCount(0);
  await expect(page.getByText(/Wikipedia's list\. Fund holdings/)).toBeVisible();
  await expect(page.getByText(/Left out: \$8\.00/)).toBeVisible();
  await expect(page.getByText(/Not checked: VXUS/)).toBeVisible();
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/outside-${info.project.name}.png`, fullPage: true });

  await page.getByLabel("Find a company").fill("faraway");
  await expect(page.getByText(/^1 company found: \$40\.00/)).toBeVisible();
  await expect(page.getByRole("row", { name: /ACHP/ })).toHaveCount(0);

  const saved = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download all as CSV" }).click();
  expect((await saved).suggestedFilename()).toBe("outside-sp500.csv");
  done();
});
