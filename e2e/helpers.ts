import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

export const PROJECT = "demo-lookthrough";
export const PASS = "orchid lantern gravel mosaic thimble";
export const NEW_PASS = "violet harbor quilt summit pebble";

/** Fails the test on any CSP violation or uncaught error. Call before page.goto. */
// Google's sign-in loader sometimes pings apis.google.com/js/gen_204 (usage telemetry).
// Our CSP deliberately blocks it; sign-in works without it.
const EXPECTED = /apis\.google\.com\/js\/gen_204/;

export function watchForProblems(page: Page) {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error" && !EXPECTED.test(m.text())) problems.push(`console: ${m.text()}`);
  });
  page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => console.error(`CSP violation: ${e.violatedDirective} ${e.blockedURI}`));
  });
  return () => expect(problems).toEqual([]);
}

export async function axe(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

export async function createVault(page: Page, pass = PASS) {
  await expect(page.getByRole("heading", { name: "Create your vault passphrase" })).toBeVisible();
  await page.getByLabel("Passphrase", { exact: true }).fill(pass);
  await page.getByLabel("Type it again").fill(pass);
  await page.getByText("I understand that if I lose").click();
  await page.getByRole("button", { name: "Create vault" }).click();
  await expect(page.getByRole("heading", { name: "Save your recovery key" })).toBeVisible();
  return (await page.locator("#recovery-key").innerText()).trim();
}

export async function confirmSaved(page: Page) {
  await page.getByText("I've saved my recovery key").click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expectUnlocked(page);
}

/** The unlocked app is showing (its section navigation). */
export async function expectUnlocked(page: Page) {
  await expect(page.getByRole("navigation", { name: "Sections" })).toBeVisible();
}

/**
 * Stands in for the Worker's /prices endpoint with fixed test prices, so e2e runs never call
 * real quote sources. Symbols not in `book` come back as missing.
 */
export async function fakePrices(page: Page, book: Record<string, { price: number; kind?: string }>) {
  await page.route(
    (url) => url.port === "8787" && url.pathname === "/prices",
    (route) => {
      const symbols = (new URL(route.request().url()).searchParams.get("symbols") ?? "").split(",").filter(Boolean);
      const prices: Record<string, unknown> = {};
      const missing: string[] = [];
      for (const s of symbols) {
        const b = book[s];
        if (b) prices[s] = { price: b.price, asOf: "2026-12-14", source: "test", ...(b.kind ? { kind: b.kind } : {}) };
        else missing.push(s);
      }
      return route.fulfill({ json: { prices, missing }, headers: { "Access-Control-Allow-Origin": "*" } });
    },
  );
}

export async function unlock(page: Page, pass = PASS) {
  await page.getByLabel("Passphrase", { exact: true }).fill(pass);
  await page.getByRole("button", { name: "Unlock", exact: true }).click();
}

/** Google sign-in through the Auth emulator's popup, as a brand-new user. */
export async function signInNewUser(page: Page, email: string) {
  const popupP = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Continue with Google" }).click();
  const popup = await popupP;
  await popup.waitForLoadState();
  // The widget can render its button before its script is wired up; retry until the form opens.
  await expect(async () => {
    await popup.getByRole("button", { name: /add new account/i }).click({ timeout: 2000 });
    await expect(popup.getByRole("button", { name: "Auto-generate user information" })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15000 });
  // The emulator widget's labels aren't tied to their inputs; Email is the first field.
  await popup.getByRole("textbox").first().fill(email);
  await popup.getByRole("button", { name: /sign in with google/i }).click();
  await popup.waitForEvent("close");
}

/** Everything the server holds for this user, read like an admin would (rules bypassed). */
export async function serverDump(email: string): Promise<string> {
  const res = await fetch(`http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:query`, {
    method: "POST",
    headers: { Authorization: "Bearer owner", "Content-Type": "application/json" },
    body: "{}",
  });
  const accounts = await res.json();
  const uid = accounts.userInfo?.find((u: { email: string }) => u.email === email)?.localId;
  expect(uid, `no emulator user for ${email}`).toBeTruthy();
  const base = `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents/users/${uid}`;
  const get = async (path: string) => (await fetch(`${base}/${path}`, { headers: { Authorization: "Bearer owner" } })).text();
  return [await get("meta/vault"), await get("data"), await get("snapshots")].join("\n");
}

/** Stands in for the Worker's /history endpoint (daily closes) in e2e runs. */
export async function fakeHistory(page: Page, series: Record<string, [string, number][]>) {
  await page.route(
    (url) => url.port === "8787" && url.pathname === "/history",
    (route) => {
      const symbols = (new URL(route.request().url()).searchParams.get("symbols") ?? "").split(",").filter(Boolean);
      const history = Object.fromEntries(symbols.filter((s) => series[s]).map((s) => [s, series[s]]));
      return route.fulfill({
        json: { history, missing: symbols.filter((s) => !series[s]) },
        headers: { "Access-Control-Allow-Origin": "*" },
      });
    },
  );
}
