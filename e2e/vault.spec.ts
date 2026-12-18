import { expect, test } from "@playwright/test";
import {
  axe,
  confirmSaved,
  createVault,
  expectUnlocked,
  NEW_PASS,
  PASS,
  serverDump,
  signInNewUser,
  unlock,
  watchForProblems,
} from "./helpers";

const uniqueEmail = (tag: string) => `${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;

test("guest: create, lock, unlock, reload, recover with the recovery key", async ({ page }) => {
  const done = watchForProblems(page);
  await page.goto("/");
  await axe(page);
  await page.getByRole("button", { name: "Try it without an account" }).click();

  // A weak passphrase can't be used.
  await page.getByLabel("Passphrase", { exact: true }).fill("password1234");
  await expect(page.locator("#pw-meter-text")).toContainText(/weak/i);
  await expect(page.getByRole("button", { name: "Create vault" })).toBeDisabled();
  await axe(page);

  const key = await createVault(page);
  expect(key.replace(/[\s-]/g, "")).toHaveLength(56);
  // Nothing on screen lets you walk away from the one-time key.
  await expect(page.getByRole("button", { name: "Lock" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Leave guest mode" })).toHaveCount(0);
  await axe(page);
  await confirmSaved(page);
  await axe(page);

  await page.getByRole("button", { name: "Lock" }).click();
  await unlock(page, "orchid lantern gravel mosaic thimbles");
  await expect(page.getByRole("alert")).toContainText("didn't unlock");
  await unlock(page);
  await expectUnlocked(page);

  // The vault survives a reload, and the welcome page knows it's here.
  await page.reload();
  await page.getByRole("button", { name: "Unlock this browser's vault" }).click();
  await axe(page);
  await page.getByRole("button", { name: "Forgot your passphrase?" }).click();
  await page.getByLabel("Recovery key").fill(`${key.slice(0, -1)}${key.endsWith("0") ? "1" : "0"}`);
  await page.getByLabel("Passphrase", { exact: true }).fill(NEW_PASS);
  await page.getByLabel("Type it again").fill(NEW_PASS);
  await page.getByRole("button", { name: "Set new passphrase" }).click();
  await expect(page.getByRole("alert")).toContainText(/typo/);
  await axe(page);

  await page.getByLabel("Recovery key").fill(key.toLowerCase().replace(/-/g, " "));
  await page.getByRole("button", { name: "Set new passphrase" }).click();
  await expect(page.getByText("Passphrase changed")).toBeVisible();

  await page.getByRole("button", { name: "Lock" }).click();
  await unlock(page, PASS);
  await expect(page.getByRole("alert")).toContainText("didn't unlock");
  await unlock(page, NEW_PASS);
  await expectUnlocked(page);
  done();
});

test("account: Google sign-in, vault in Firestore holds no plaintext, unlock after signing back in", async ({ page }) => {
  const done = watchForProblems(page);
  const email = uniqueEmail("acct");
  await page.goto("/");
  await signInNewUser(page, email);
  await createVault(page);
  await confirmSaved(page);

  const server = await serverDump(email);
  expect(server).toContain('"wraps"');
  for (const secret of [email, PASS, "orchid"]) expect(server).not.toContain(secret);

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  // Signing back in as the same user lands on Unlock (the emulator popup lists the account).
  const popupP = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Continue with Google" }).click();
  const popup = await popupP;
  await popup.getByText(email).click();
  await expect(page.getByRole("heading", { name: "Unlock your vault" })).toBeVisible();
  await axe(page);
  await unlock(page);
  await expectUnlocked(page);
  done();
});

test("an account the site hasn't let in sees that it's private, and nothing is stored", async ({ page }) => {
  // Stand in for the rules refusing an account that isn't on config/access (the rules
  // themselves are tested against the emulator in tests/emulator).
  await page.route("**/documents:batchGet*", (r) =>
    r.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({ error: { code: 403, message: "Missing or insufficient permissions.", status: "PERMISSION_DENIED" } }),
    }),
  );
  const email = uniqueEmail("outsider");
  await page.goto("/");
  await signInNewUser(page, email);
  await expect(page.getByRole("heading", { name: "This site is private for now" })).toBeVisible();
  await expect(page.getByText(`You're signed in as ${email}`)).toBeVisible();
  await expect(page.getByText(/insufficient permissions/i)).toHaveCount(0);
  await axe(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
});

test("guest vault moves into a new account, still encrypted, same passphrase", async ({ page }) => {
  const done = watchForProblems(page);
  const email = uniqueEmail("move");
  await page.goto("/");
  await page.getByRole("button", { name: "Try it without an account" }).click();
  await createVault(page);
  await confirmSaved(page);
  await page.getByRole("button", { name: "Leave guest mode" }).click();

  await signInNewUser(page, email);
  await expect(page.getByRole("heading", { name: "Bring your guest vault along?" })).toBeVisible();
  await axe(page);
  await page.getByRole("button", { name: "Move it into my account" }).click();
  await expect(page.getByText("Moved this browser's vault")).toBeVisible();
  await unlock(page);
  await expectUnlocked(page);

  // The guest copy is gone from this browser.
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Try it without an account" })).toBeVisible();
  expect(await serverDump(email)).not.toContain(PASS);
  done();
});
