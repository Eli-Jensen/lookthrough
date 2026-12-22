import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { axe, confirmSaved, createVault, fakePrices, serverDump, signInNewUser, watchForProblems } from "./helpers";

// M2: accounts entered by hand and from a positions file, the dashboard, review and classify,
// and the "server holds only ciphertext" check for portfolio data. Plaid Link isn't covered here
// (it needs real or sandbox keys); its mapping and sync are unit-tested.

const FIDELITY = join(import.meta.dirname, "../fixtures/csv/fidelity-positions.csv");
const PRICES = { VTI: { price: 300, kind: "etf" } };

const netWorth = (page: Page) => page.locator("#nw + p");

async function addInvestmentAccount(page: Page) {
  await page.getByRole("button", { name: "Add by hand" }).click();
  await expect(page.getByRole("dialog", { name: "Add an account by hand" })).toBeVisible();
  await axe(page);
  await page.getByRole("button", { name: /^Investment account/ }).click();
  const dialog = page.getByRole("dialog", { name: "Add: Investment account" });
  await dialog.getByLabel("Name").fill("Brokerage");
  await dialog.getByLabel("Ticker 1").fill("vti");
  await dialog.getByLabel("Quantity 1").fill("10");
  await dialog.getByRole("button", { name: "Add a holding" }).click();
  await dialog.getByLabel("Ticker 2").fill("ZZZQ");
  await dialog.getByLabel("Quantity 2").fill("5");
  await dialog.getByLabel(/Uninvested cash/).fill("500");
  await axe(page);
  await dialog.getByRole("button", { name: "Add account" }).click();
  await expect(page.getByRole("status")).toHaveText("Account added.");
}

test("guest: add accounts by hand and from a file, see totals, review, classify, leave one out", async ({ page }) => {
  const done = watchForProblems(page);
  await fakePrices(page, PRICES);
  await page.goto("/");
  await page.getByRole("button", { name: "Try it without an account" }).click();
  await createVault(page);
  await confirmSaved(page);

  await expect(page.getByRole("heading", { name: "Add your first account" })).toBeVisible();
  await axe(page);
  await page.getByRole("link", { name: "Add an account" }).click();
  await expect(page.getByRole("heading", { name: "Accounts", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Linked with Plaid" })).toBeVisible();
  await axe(page);

  // By hand: 10 VTI at $300 + $500 cash; ZZZQ has no price and no class.
  await addInvestmentAccount(page);
  await expect(page.getByRole("button", { name: /Brokerage.*\$3,500\.00/ })).toBeVisible();

  // From a file (synthetic Fidelity export: two accounts).
  await page.getByRole("button", { name: "Upload a positions file" }).click();
  const upload = page.getByRole("dialog", { name: "Upload a positions file" });
  await upload.getByLabel("Positions file (.csv)").setInputFiles(FIDELITY);
  await expect(upload.getByText("4 holdings · $10,000.00")).toBeVisible();
  await expect(upload.getByLabel("Tax treatment").nth(1)).toHaveValue("roth"); // guessed from "ROTH IRA"
  await axe(page);
  await upload.getByRole("button", { name: "Import" }).click();
  await expect(page.getByRole("status")).toHaveText("Imported 2 accounts.");

  // Individual: $1,000 money market + 20 VTI at $300 + file values for the rest = $11,000.
  // Roth IRA: file values, $10,495 (the T-bill is quoted per $100 and stays $995).
  await page.getByRole("link", { name: "Overview" }).click();
  await expect(page.getByText("Imported 2 accounts.")).toHaveCount(0); // moving on clears the old message
  await expect(netWorth(page)).toHaveText("$24,995");
  await expect(page.getByRole("heading", { name: "What you own" })).toBeVisible();
  await axe(page);

  await page.getByRole("link", { name: "Holdings" }).click();
  const holdings = page.getByRole("region", { name: "Holdings" });
  await expect(holdings.getByRole("row", { name: /VTI/ })).toContainText("$9,000.00"); // 30 shares across two accounts
  await expect(holdings.getByRole("row", { name: /VTI/ })).toContainText("2 accounts");
  await axe(page);

  // Review lists what's unclassified or unpriced; classify ZZZQ as bonds.
  await page.getByRole("link", { name: /^Review/ }).click();
  await expect(page.getByText("ZZZQ isn't classified")).toBeVisible();
  await axe(page);
  await page.getByRole("listitem").filter({ hasText: "ZZZQ isn't classified" }).getByRole("button", { name: "Classify" }).click();
  const classify = page.getByRole("dialog", { name: /Classify/ });
  await axe(page);
  await classify.getByLabel("Asset class", { exact: true }).selectOption("bonds");
  await classify.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("ZZZQ isn't classified")).toHaveCount(0);

  // Leave the Roth IRA out of the totals.
  await page.getByRole("link", { name: "Accounts" }).click();
  await page.getByRole("button", { name: /^ROTH IRA/ }).click();
  await page.getByRole("button", { name: /^Edit account ROTH IRA/ }).click();
  const edit = page.getByRole("dialog", { name: /ROTH IRA/ });
  await axe(page);
  await edit.getByText("Leave out of totals").click();
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("button", { name: /^ROTH IRA/ })).toContainText("left out of totals");
  await page.getByRole("link", { name: "Overview" }).click();
  await expect(netWorth(page)).toHaveText("$14,500");

  // Everything survives a reload (it's in the encrypted store, not just memory).
  await page.reload();
  await page.getByRole("button", { name: "Unlock this browser's vault" }).click();
  await page.getByLabel("Passphrase", { exact: true }).fill("orchid lantern gravel mosaic thimble");
  await page.getByRole("button", { name: "Unlock", exact: true }).click();
  await expect(netWorth(page)).toHaveText("$14,500");
  done();
});

test("account: portfolio data in Firestore is ciphertext only", async ({ page }) => {
  const done = watchForProblems(page);
  await fakePrices(page, PRICES);
  const email = `m2-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
  await page.goto("/");
  await signInNewUser(page, email);
  await createVault(page);
  await confirmSaved(page);
  await page.getByRole("link", { name: "Add an account" }).click();
  await page.getByRole("button", { name: "Add by hand" }).click();
  await page.getByRole("button", { name: /^Cash balance/ }).click();
  const dialog = page.getByRole("dialog", { name: "Add: Cash balance" });
  await dialog.getByLabel("Name").fill("Acme Widgets Credit Union");
  await dialog.getByLabel("Balance").fill("12,345.67");
  await dialog.getByRole("button", { name: "Add account" }).click();
  await expect(page.getByRole("button", { name: /Acme Widgets Credit Union.*\$12,345\.67/ })).toBeVisible();

  const server = await serverDump(email);
  expect(server).toContain("accounts"); // the encrypted accounts doc exists
  for (const secret of ["Acme Widgets", "12345.67", "12,345", "Credit Union"]) expect(server).not.toContain(secret);
  done();
});

test("guest: a holding entered as a dollar value", async ({ page }) => {
  const done = watchForProblems(page);
  await fakePrices(page, PRICES);
  await page.goto("/");
  await page.getByRole("button", { name: "Try it without an account" }).click();
  await createVault(page);
  await confirmSaved(page);
  await page.getByRole("link", { name: "Add an account" }).click();
  await page.getByRole("button", { name: "Add by hand" }).click();
  await page.getByRole("button", { name: /^Investment account/ }).click();
  const dialog = page.getByRole("dialog", { name: "Add: Investment account" });
  await dialog.getByLabel("Name").fill("Health savings");
  await dialog.getByLabel("Ticker 1").fill("VTI");
  await dialog.getByLabel("Enter holding 1 in").selectOption("dollars");
  await dialog.getByLabel("Dollar value 1").fill("5,432.10");
  await expect(dialog.getByText("A dollar value moves with the ticker's price")).toBeVisible();
  await axe(page);
  await dialog.getByRole("button", { name: "Add account" }).click();
  await expect(page.getByRole("status")).toHaveText("Account added.");
  await expect(page.getByRole("button", { name: /Health savings.*\$5,432\.10/ })).toBeVisible();

  // Editing shows the dollar value it was entered as.
  await page.getByRole("button", { name: /^Health savings/ }).click();
  await page.getByRole("button", { name: "Edit account Health savings" }).click();
  const edit = page.getByRole("dialog", { name: /Health savings/ });
  await edit.getByRole("button", { name: "Update values" }).click();
  await expect(edit.getByLabel("Enter holding 1 in")).toHaveValue("dollars");
  await expect(edit.getByLabel("Dollar value 1")).toHaveValue("5432.1");
  done();
});

test("guest: private shares you own, with what you paid", async ({ page }) => {
  const done = watchForProblems(page);
  await fakePrices(page, PRICES);
  await page.goto("/");
  await page.getByRole("button", { name: "Try it without an account" }).click();
  await createVault(page);
  await confirmSaved(page);
  await page.getByRole("link", { name: "Add an account" }).click();
  await page.getByRole("button", { name: "Add by hand" }).click();
  await page.getByRole("button", { name: /^Private company stock/ }).click();
  const dialog = page.getByRole("dialog", { name: "Add: Private company stock" });
  await dialog.getByLabel("Company").fill("Acme Widgets");
  await dialog.getByLabel("FMV per share").fill("4");
  await expect(dialog.getByLabel("Type")).toHaveValue("shares");
  await expect(dialog.getByLabel("Vesting start")).toHaveCount(0); // owned shares don't vest
  await dialog.getByLabel("Number of shares").fill("1000");
  await dialog.getByLabel(/Total cost/).fill("2,500");
  await axe(page);
  await dialog.getByRole("button", { name: "Add account" }).click();
  await expect(page.getByRole("status")).toHaveText("Account added.");
  await expect(page.getByRole("button", { name: /Acme Widgets.*\$4,000\.00/ })).toBeVisible();

  await page.getByRole("link", { name: "Holdings" }).click();
  const row = page.getByRole("region", { name: "Holdings" }).getByRole("row", { name: /Acme Widgets/ });
  await expect(row).toContainText("$2,500.00");
  await expect(row).toContainText("+$1,500.00");
  await expect(row).toContainText("+60.0%");
  await axe(page);
  done();
});

test("guest: stocks by sector, looking through a fund", async ({ page }) => {
  const done = watchForProblems(page);
  await fakePrices(page, PRICES);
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
            sectors: { tech: 0.75, health: 0.25 },
            top: [{ n: "Acme Chips Inc", t: "ACHP", s: "tech", w: 0.1 }],
            count: 3000,
          },
          VT: {
            name: "Example World",
            asOf: "2026-07-31",
            mix: { stocks: 1, bonds: 0, cash: 0, other: 0 },
            sectors: { tech: 0.25, health: 0.25, financials: 0.5 },
            top: [{ n: "Acme Chips Inc", t: "ACHP", s: "tech", w: 0.04 }],
            count: 10000,
          },
        },
        fees: { VTI: 0.0003, VT: 0.0006 },
      },
    }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Try it without an account" }).click();
  await createVault(page);
  await confirmSaved(page);
  await page.getByRole("link", { name: "Add an account" }).click();
  await page.getByRole("button", { name: "Add by hand" }).click();
  await page.getByRole("button", { name: /^Investment account/ }).click();
  const dialog = page.getByRole("dialog", { name: "Add: Investment account" });
  await dialog.getByLabel("Name").fill("Brokerage");
  await dialog.getByLabel("Ticker 1").fill("VTI");
  await dialog.getByLabel("Quantity 1").fill("10"); // $3,000
  await dialog.getByRole("button", { name: "Add account" }).click();
  await expect(page.getByRole("status")).toHaveText("Account added.");

  await page.getByRole("link", { name: "Sectors" }).click();
  await expect(page.getByRole("heading", { name: "Stocks by sector" })).toBeVisible();
  const sectors = page.getByRole("table", { name: "Stocks by sector", exact: true });
  await expect(sectors.getByRole("row", { name: /Technology/ })).toContainText("$2,250");
  await expect(sectors.getByRole("row", { name: /Health care/ })).toContainText("25.0%");
  await expect(page.getByRole("region", { name: "Companies you own" }).last().getByRole("row", { name: /ACHP/ })).toContainText("VTI $300");

  // Against VT and hold: 75% tech vs 25%, and half of VT is in financials.
  const vs = page.getByRole("table", { name: "Your stocks by sector compared with VT" });
  await expect(vs.getByRole("row", { name: /Technology/ })).toContainText("+50.0");
  await expect(vs.getByRole("row", { name: /Financial/ })).toContainText("−50.0");
  await expect(page.getByText(/would have to move to a different sector/)).toContainText("50.0%");
  await expect(page.getByRole("table", { name: /Companies whose share differs/ }).getByRole("row", { name: /ACHP/ })).toContainText("+6.0");
  await axe(page);
  // VTI is all they hold, so there's nothing to change.
  await page.getByRole("button", { name: /^VTI/ }).click();
  await expect(page.getByText("your stocks are nearly the same as VTI")).toBeVisible();

  // Yearly fund fees on the Overview: $3,000 at 0.03%.
  await page.getByRole("link", { name: "Overview" }).click();
  const fees = page.getByRole("region", { name: "What your funds charge" });
  await expect(fees).toContainText("$1 a year, 0.03% of the $3,000");
  await expect(fees).toContainText("VT $2");
  await fees.getByText("Show each fund").click();
  await expect(fees.getByRole("row", { name: /VTI/ })).toContainText("$0.90");
  await axe(page);
  done();
});

test("guest: accounts under assets and liabilities, sorted, with shares and top holdings", async ({ page }) => {
  const done = watchForProblems(page);
  await fakePrices(page, PRICES);
  await page.goto("/");
  await page.getByRole("button", { name: "Try it without an account" }).click();
  await createVault(page);
  await confirmSaved(page);
  await page.getByRole("link", { name: "Add an account" }).click();

  // $3,500 in a brokerage (VTI $3,000, cash $500), $500 at a bank, $1,500 owed: net worth $2,500.
  await addInvestmentAccount(page);
  await page.getByRole("button", { name: "Add by hand" }).click();
  await page.getByRole("button", { name: /^Cash balance/ }).click();
  const cash = page.getByRole("dialog", { name: "Add: Cash balance" });
  await cash.getByLabel("Name").fill("Acme Credit Union");
  await cash.getByLabel("Balance").fill("500");
  await cash.getByRole("button", { name: "Add account" }).click();
  await page.getByRole("button", { name: "Add by hand" }).click();
  await page.getByRole("button", { name: /^Loan or card balance/ }).click();
  const debt = page.getByRole("dialog", { name: "Add: Loan or card balance" });
  await debt.getByLabel("Name").fill("Car loan");
  await debt.getByLabel("Amount owed").fill("1500");
  await debt.getByRole("button", { name: "Add account" }).click();

  const assets = page.getByRole("button", { name: /^Assets/ });
  await expect(assets).toContainText("$4,000.00");
  await expect(assets).toContainText("160.0%");
  await expect(page.getByRole("button", { name: /^Liabilities/ })).toContainText("−60.0%");
  await expect(page.getByRole("button", { name: /^Car loan/ })).toContainText("−$1,500.00");

  // Largest first by default; A to Z is remembered after a reload.
  const names = page.locator("#group-assets > li button[class*=min-h-14]");
  await expect(names).toHaveText([/Brokerage/, /Acme Credit Union/]);
  const sort = page.getByRole("group", { name: "Sort accounts" });
  await sort.getByLabel("Sort by").selectOption("name");
  await expect(names).toHaveText([/Acme Credit Union/, /Brokerage/]);

  // An investment account opens to its largest holdings.
  const brokerage = page.getByRole("button", { name: /^Brokerage/ });
  await expect(brokerage).toHaveAttribute("aria-expanded", "false");
  await brokerage.click();
  const top = page.getByRole("table", { name: /by share of this account/ });
  await expect(top.getByRole("row", { name: /VTI/ })).toContainText("85.7%");
  await expect(top.getByRole("row", { name: /Cash/ })).toContainText("14.3%");
  await axe(page);

  // Dropdowns close.
  await assets.click();
  await expect(brokerage).toBeHidden();

  await page.reload();
  await page.getByRole("button", { name: "Unlock this browser's vault" }).click();
  await page.getByLabel("Passphrase", { exact: true }).fill("orchid lantern gravel mosaic thimble");
  await page.getByRole("button", { name: "Unlock", exact: true }).click();
  await expect(sort.getByLabel("Sort by")).toHaveValue("name");
  await expect(names).toHaveText([/Acme Credit Union/, /Brokerage/]);
  done();
});
