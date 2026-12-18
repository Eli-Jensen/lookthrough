import { defineConfig, devices } from "@playwright/test";

// Needs the Firebase emulators: `bun run test:e2e` starts them around the run.
const ci = !!process.env.CI;
// Locally use the installed Chrome (no browser download); CI installs Playwright's Chromium.
const chrome = ci ? {} : { channel: "chrome" as const };

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  reporter: ci ? [["github"], ["html", { open: "never" }]] : "list",
  use: { baseURL: "http://localhost:5209", trace: "retain-on-failure", screenshot: "only-on-failure" },
  webServer: { command: "bun run build && bun scripts/serve-dist.ts --port 5209", port: 5209, reuseExistingServer: !ci },
  projects: [
    { name: "phone", use: { ...devices["Pixel 7"], ...chrome } },
    { name: "desktop", use: { ...chrome, viewport: { width: 1280, height: 860 } } },
  ],
});
