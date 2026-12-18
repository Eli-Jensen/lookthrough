import { expect, test } from "@playwright/test";
import { axe, confirmSaved, createVault, fakeHistory, fakePrices, unlock, watchForProblems } from "./helpers";

// M3: a point per visit; days in between are estimated from closing prices and marked.
const SHOTS = process.env.SHOTS_DIR;

test("history: a point per visit, skipped days estimated from prices", async ({ page }, info) => {
  const done = watchForProblems(page);
  await fakePrices(page, { VTI: { price: 300, kind: "etf" } });
  await fakeHistory(page, {
    VTI: [
      ["2026-12-01", 300],
      ["2026-12-02", 310],
      ["2026-12-03", 320],
      ["2026-12-04", 330],
    ],
  });

  // Day 1: add 10 VTI + $500 cash.
  await page.clock.setFixedTime(new Date("2026-12-01T15:00:00"));
  await page.goto("/");
  await page.getByRole("button", { name: "Try it without an account" }).click();
  await createVault(page);
  await confirmSaved(page);
  await page.getByRole("link", { name: "Add an account" }).click();
  await page.getByRole("button", { name: "Add by hand" }).click();
  await page.getByRole("button", { name: /^Investment account/ }).click();
  const dialog = page.getByRole("dialog", { name: "Add: Investment account" });
  await dialog.getByLabel("Ticker 1").fill("VTI");
  await dialog.getByLabel("Quantity 1").fill("10");
  await dialog.getByLabel(/Uninvested cash/).fill("500");
  await dialog.getByRole("button", { name: "Add account" }).click();
  await page.getByRole("link", { name: "History" }).click();
  await expect(page.getByText("History starts Dec 1, 2026")).toBeVisible({ timeout: 10_000 });
  await axe(page);

  // Day 5: come back. Dec 2-4 are estimated from VTI's closes; today is a real point.
  await page.clock.setFixedTime(new Date("2026-12-05T15:00:00"));
  await page.reload();
  await page.getByRole("button", { name: "Unlock this browser's vault" }).click();
  await unlock(page);
  await page.getByRole("link", { name: "History" }).click();
  const chart = page.getByRole("slider", { name: "Net worth over time" });
  await expect(chart).toBeVisible({ timeout: 10_000 });
  await page.getByText("Show as a table").click();
  const rows = page.getByRole("region", { name: "Net worth by day" }).getByRole("row");
  await expect(rows).toHaveText([
    /Date.*Net worth/,
    /Dec 5, 2026\s*\$3,500/,
    /Dec 4, 2026 \(est\.\)\s*\$3,800/,
    /Dec 3, 2026 \(est\.\)\s*\$3,700/,
    /Dec 2, 2026 \(est\.\)\s*\$3,600/,
    /Dec 1, 2026\s*\$3,500/,
  ]);
  await expect(page.getByText("Dashed stretches are estimates")).toBeVisible();

  // Keyboard: the chart is a slider; arrows walk the days.
  await chart.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(chart).toHaveAttribute("aria-valuetext", "Dec 4, 2026: $3,800 (estimated)");
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/history-${info.project.name}.png`, fullPage: true });

  // Target mix: 80% US stocks / 20% cash vs today's $3,000 VTI + $500 cash.
  await page.getByRole("link", { name: "Overview" }).click();
  await page.getByRole("button", { name: "Set a target mix" }).click();
  const targets = page.getByRole("dialog", { name: "Target mix" });
  await targets.getByLabel("US stocks").fill("80");
  await targets.getByRole("button", { name: "Save targets" }).click();
  await expect(targets.getByRole("alert")).toHaveText("Targets add up to 80%; they need to add up to 100%.");
  await targets.getByLabel("Cash & equivalents").fill("20");
  await targets.getByRole("button", { name: "Save targets" }).click();
  await expect(targets).toBeHidden();
  const mix = page.getByRole("table", { name: "Assets by class, against your target mix" });
  await expect(mix.getByRole("row", { name: /US stocks/ })).toContainText(/85\.7%\s*80\.0%\s*\+5\.7 pts\s*\+\$200/);
  await expect(mix.getByRole("row", { name: /Cash/ })).toContainText(/14\.3%\s*20\.0%\s*−5\.7 pts\s*−\$200/);
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/targets-${info.project.name}.png`, fullPage: true });
  done();
});
