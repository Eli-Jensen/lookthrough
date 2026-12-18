// Deploys a hosted copy of lookthrough from your machine: the site and the API as two Cloudflare
// Workers (the site one only serves dist/, with its _headers). Settings come from .env.hosted.local
// (gitignored; see .env.example). Run through package.json so that file is loaded:
//
//   bun run deploy rules    Firestore rules → Firebase           (needs: bunx firebase login)
//   bun run deploy api      API Worker → Cloudflare Workers      (needs: bunx wrangler login)
//   bun run deploy funds    public/funds/index.json → Worker KV, served only to allowed sign-ins
//   bun run deploy site     build (hosted mode) → a Cloudflare Worker serving the files
//   bun run deploy all      all four, in that order
//   bun run build:hosted    just the hosted build, into dist/ (for moving a vault in from localhost)
//
// Who may sign in is NOT set here: the Firestore document config/access (Firebase console) and
// the Worker secret ALLOWED_EMAILS (bunx wrangler secret put ALLOWED_EMAILS --config worker/wrangler.toml).
import { rm } from "node:fs/promises";

const env = process.env;
const need = (k: string) => {
  const v = env[k]?.trim();
  if (!v) {
    console.error(`Missing ${k} in .env.hosted.local (see .env.example).`);
    process.exit(1);
  }
  return v;
};

async function run(cmd: string[], extraEnv: Record<string, string> = {}) {
  console.log(`\n$ ${cmd.join(" ")}`);
  const p = Bun.spawn(cmd, { stdio: ["inherit", "inherit", "inherit"], env: { ...env, ...extraEnv } });
  if ((await p.exited) !== 0) process.exit(1);
}

async function rules() {
  await run(["bunx", "firebase", "deploy", "--only", "firestore:rules", "--project", need("VITE_FIREBASE_PROJECT_ID")]);
}

async function api() {
  const project = need("VITE_FIREBASE_PROJECT_ID");
  const origins = [need("SITE_ORIGIN"), "http://localhost:5209"].join(",");
  // A deploy-only copy of wrangler.toml with this deployment's values (gitignored).
  let toml = await Bun.file("worker/wrangler.toml").text();
  toml = toml
    .replace(/^ALLOWED_ORIGINS = .*$/m, `ALLOWED_ORIGINS = ${JSON.stringify(origins)}`)
    .replace(/^FIREBASE_PROJECT_ID = .*$/m, `FIREBASE_PROJECT_ID = ${JSON.stringify(project)}`);
  // Pin the account, so commands run against this file (wrangler secret put …) land in it too.
  const account = env.CLOUDFLARE_ACCOUNT_ID?.trim();
  if (account) toml = `account_id = ${JSON.stringify(account)}\n${toml}`;
  toml += `\n[[kv_namespaces]]\nbinding = "DATA"\nid = ${JSON.stringify(need("KV_NAMESPACE_ID"))}\n`;
  await Bun.write("worker/wrangler.hosted.toml", toml);
  await run(["bunx", "wrangler", "deploy", "--config", "worker/wrangler.hosted.toml"]);
}

async function funds() {
  if (!(await Bun.file("public/funds/index.json").exists())) {
    console.error("No public/funds/index.json yet: run bun pipeline/funds/build.ts with your fund tickers first.");
    process.exit(1);
  }
  const id = need("KV_NAMESPACE_ID");
  await run(["bunx", "wrangler", "kv", "key", "put", "funds", "--path", "public/funds/index.json", "--namespace-id", id, "--remote"]);
}

/** The app built against the hosted project, into dist/ (also used locally to move a vault in). */
async function build() {
  for (const k of [
    "VITE_FIREBASE_API_KEY",
    "VITE_FIREBASE_AUTH_DOMAIN",
    "VITE_FIREBASE_PROJECT_ID",
    "VITE_FIREBASE_APP_ID",
    "VITE_API_ORIGIN",
  ])
    need(k);
  await run(["bunx", "vite", "build", "--mode", "hosted"]);
  await run(["bun", "scripts/write-headers.ts"]);
  // Never publish the fund list as a public file; the Worker serves it after sign-in.
  await rm("dist/funds", { recursive: true, force: true });
}

async function site() {
  await build();
  await run([
    "bunx",
    "wrangler",
    "deploy",
    "--name",
    env.SITE_WORKER?.trim() || "lookthrough",
    "--assets",
    "dist",
    "--compatibility-date",
    "2026-12-01",
  ]);
}

const steps: Record<string, () => Promise<void>> = { rules, api, funds, site };
const what = process.argv[2];
if (what === "build") await build();
else if (what === "all") for (const s of Object.values(steps)) await s();
else if (what && steps[what]) await steps[what]();
else {
  console.error("Usage: bun run deploy rules|api|funds|site|all");
  process.exit(1);
}
