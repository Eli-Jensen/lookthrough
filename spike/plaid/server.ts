// M0a Plaid spike: a LOCAL-ONLY page for linking real accounts with your own Plaid keys.
//
//   bun spike/plaid/server.ts      → http://localhost:5208
//
// - Listens on 127.0.0.1 only; rejects requests whose Host/Origin isn't this page
//   (blocks other websites and DNS-rebinding from reaching it).
// - Client ID, secrets and access tokens live in the macOS Keychain (Bun.secrets,
//   service "lookthrough-plaid-spike"), never in files, logs or responses.
// - Raw Plaid responses (minus access tokens) are written to spike-output/ (gitignored).
// - Talks to Plaid with plain fetch, like the future Cloudflare Worker relay will.

import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { secrets } from "bun";
import page from "./index.html";

const PORT = 5208;
const SERVICE = "lookthrough-plaid-spike";
const ORIGINS = new Set([`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`]);
const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const OUT = join(import.meta.dir, "../../spike-output");

type Env = "sandbox" | "production";
const BASE: Record<Env, string> = { sandbox: "https://sandbox.plaid.com", production: "https://production.plaid.com" };
type Mode = "investments" | "bank";
type Item = { item_id: string; access_token: string; institution: string; mode: Mode; created_at: string };

// ---- Keychain ------------------------------------------------------------------------
const kget = (name: string) => secrets.get({ service: SERVICE, name });
const kset = (name: string, value: string) => secrets.set({ service: SERVICE, name, value });
const kdel = (name: string) => secrets.delete({ service: SERVICE, name });

async function creds(env: Env) {
  const client_id = await kget("client_id");
  const secret = await kget(`secret_${env}`);
  if (!client_id || !secret) throw new HttpError(400, `Missing Client ID or ${env} secret. Enter them first.`);
  return { client_id, secret };
}
async function items(env: Env): Promise<Item[]> {
  return JSON.parse((await kget(`items_${env}`)) ?? "[]");
}
async function saveItems(env: Env, list: Item[]) {
  await kset(`items_${env}`, JSON.stringify(list));
}
async function createdCount(env: Env): Promise<number> {
  return Number((await kget(`items_created_${env}`)) ?? "0");
}

// ---- Plaid ---------------------------------------------------------------------------
class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public detail?: unknown,
  ) {
    super(message);
  }
}

async function plaid(env: Env, path: string, body: Record<string, unknown>) {
  const res = await fetch(BASE[env] + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Plaid-Version": "2020-09-14" },
    body: JSON.stringify({ ...(await creds(env)), ...body }),
  });
  const json = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    // Plaid error bodies never echo credentials; pass the useful fields through.
    const { error_type, error_code, error_message, display_message, request_id } = json;
    throw new HttpError(502, `Plaid ${path}: ${error_code ?? res.status}`, {
      error_type,
      error_code,
      error_message,
      display_message,
      request_id,
    });
  }
  return json;
}

function linkProducts(mode: Mode) {
  // Investments: brokerages, IRAs/401(k)s, HSAs with investments.
  // Bank: checking/savings/credit cards. Plaid needs at least one product; Transactions is the most
  // widely supported, asked for only 30 days, and we never call /transactions/*. Liabilities (cards,
  // loans) is optional so it doesn't hide banks that lack it.
  return mode === "investments"
    ? { products: ["investments"] }
    : { products: ["transactions"], optional_products: ["liabilities"], transactions: { days_requested: 30 } };
}

const strip = (o: unknown): unknown => JSON.parse(JSON.stringify(o, (k, v) => (k === "access_token" ? undefined : v)));

async function writeOut(env: Env, label: string, data: unknown) {
  await mkdir(OUT, { recursive: true });
  const file = join(OUT, `${env}-${label}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  await Bun.write(file, JSON.stringify(strip(data), null, 2));
  return file;
}

// ---- Handlers ------------------------------------------------------------------------
async function status() {
  const out: Record<string, unknown> = { hasClientId: !!(await kget("client_id")) };
  for (const env of ["sandbox", "production"] as Env[]) {
    out[env] = {
      hasSecret: !!(await kget(`secret_${env}`)),
      itemsCreated: await createdCount(env),
      items: (await items(env)).map(({ item_id, institution, mode, created_at }) => ({ item_id, institution, mode, created_at })),
    };
  }
  return out;
}

async function saveKeys(b: { client_id?: string; secret_sandbox?: string; secret_production?: string }) {
  const clean = (s?: string) => (typeof s === "string" ? s.trim() : "");
  for (const k of ["client_id", "secret_sandbox", "secret_production"] as const) {
    const v = clean(b[k]);
    if (!v) continue;
    if (!/^[A-Za-z0-9]{16,64}$/.test(v)) throw new HttpError(400, `${k} doesn't look right (expected letters and digits).`);
    await kset(k, v);
  }
  return status();
}

async function linkToken(b: { env: Env; mode: Mode; item_id?: string }) {
  const body: Record<string, unknown> = {
    client_name: "lookthrough (local test)",
    user: { client_user_id: "lookthrough-local-spike" },
    country_codes: ["US"],
    language: "en",
  };
  if (b.item_id) {
    // Update mode: repair a broken connection WITHOUT creating a new Item (saves a Trial slot).
    const it = (await items(b.env)).find((i) => i.item_id === b.item_id);
    if (!it) throw new HttpError(404, "unknown item");
    body.access_token = it.access_token;
  } else {
    Object.assign(body, linkProducts(b.mode));
  }
  const r = await plaid(b.env, "/link/token/create", body);
  return { link_token: r.link_token, expiration: r.expiration };
}

async function exchange(b: { env: Env; mode: Mode; public_token: string; institution?: string }) {
  const r = await plaid(b.env, "/item/public_token/exchange", { public_token: b.public_token });
  const list = await items(b.env);
  list.push({
    item_id: String(r.item_id),
    access_token: String(r.access_token),
    institution: b.institution ?? "?",
    mode: b.mode,
    created_at: new Date().toISOString(),
  });
  await saveItems(b.env, list);
  await kset(`items_created_${b.env}`, String((await createdCount(b.env)) + 1));
  return status();
}

async function sandboxQuick(b: { mode: Mode }) {
  // Sandbox only: create an Item without the Link UI, to test plumbing. Never touches real data.
  const ins = "ins_109508"; // First Platypus Bank (Plaid sandbox)
  const r = await plaid("sandbox", "/sandbox/public_token/create", {
    institution_id: ins,
    initial_products: linkProducts(b.mode).products,
  });
  return exchange({ env: "sandbox", mode: b.mode, public_token: String(r.public_token), institution: "First Platypus Bank (sandbox)" });
}

async function sync(b: { env: Env }) {
  const results: Record<string, unknown>[] = [];
  for (const it of await items(b.env)) {
    const entry: Record<string, unknown> = { institution: it.institution, item_id: it.item_id, mode: it.mode };
    const tryCall = async (key: string, path: string) => {
      try {
        entry[key] = await plaid(b.env, path, { access_token: it.access_token });
      } catch (e) {
        entry[`${key}_error`] = e instanceof HttpError ? (e.detail ?? e.message) : String(e);
      }
    };
    if (it.mode === "investments") await tryCall("holdings", "/investments/holdings/get");
    await tryCall("balances", "/accounts/balance/get");
    if (it.mode === "bank") await tryCall("liabilities", "/liabilities/get");
    results.push(entry);
  }
  const file = await writeOut(b.env, "sync", { env: b.env, at: new Date().toISOString(), results });
  return { file, summary: summarize(results) };
}

// Debug: ask Plaid to re-extract investments now (free on Trial; per-request fee on paid plans).
async function investmentsRefresh(b: { env: Env; item_id: string }) {
  const it = (await items(b.env)).find((i) => i.item_id === b.item_id);
  if (!it) throw new HttpError(404, "unknown item");
  return plaid(b.env, "/investments/refresh", { access_token: it.access_token });
}

// A compact view for the page: every holding with the fields we care about for M0a.
function summarize(results: Record<string, unknown>[]) {
  const rows: Record<string, unknown>[] = [];
  for (const r of results) {
    const h = r.holdings as any;
    const bal = r.balances as any;
    const accounts = new Map<string, any>((h?.accounts ?? bal?.accounts ?? []).map((a: any) => [a.account_id, a]));
    const secs = new Map<string, any>((h?.securities ?? []).map((s: any) => [s.security_id, s]));
    for (const x of h?.holdings ?? []) {
      const s = secs.get(x.security_id) ?? {};
      const a = accounts.get(x.account_id) ?? {};
      rows.push({
        institution: r.institution,
        account: `${a.name ?? "?"} ${a.mask ? `…${a.mask}` : ""}`.trim(),
        ticker: s.ticker_symbol ?? null,
        name: s.name ?? null,
        cusip: s.cusip ?? null,
        type: s.type ?? null,
        subtype: s.subtype ?? null,
        is_cash_equivalent: s.is_cash_equivalent ?? null,
        quantity: x.quantity,
        value: x.institution_value,
      });
    }
    if (!h) {
      for (const a of accounts.values()) {
        rows.push({
          institution: r.institution,
          account: `${a.name ?? "?"} ${a.mask ? `…${a.mask}` : ""}`.trim(),
          ticker: null,
          name: `${a.type}/${a.subtype} balance`,
          cusip: null,
          type: a.type,
          subtype: a.subtype,
          is_cash_equivalent: null,
          quantity: null,
          value: a.balances?.current ?? null,
        });
      }
    }
    for (const k of ["holdings_error", "balances_error", "liabilities_error"]) {
      if (r[k]) rows.push({ institution: r.institution, account: "ERROR", name: k, detail: r[k] });
    }
  }
  return rows;
}

// ---- Server --------------------------------------------------------------------------
function guard(req: Request) {
  const host = req.headers.get("host") ?? "";
  if (!HOSTS.has(host)) throw new HttpError(403, "bad host");
  if (req.method !== "GET") {
    const origin = req.headers.get("origin") ?? "";
    if (!ORIGINS.has(origin)) throw new HttpError(403, "bad origin");
  }
}

const isEnv = (e: unknown): e is Env => e === "sandbox" || e === "production";
const isMode = (m: unknown): m is Mode => m === "investments" || m === "bank";

function api(fn: (body: any) => Promise<unknown>) {
  return async (req: Request) => {
    try {
      guard(req);
      const body = req.method === "GET" ? {} : await req.json();
      if ("env" in body && !isEnv(body.env)) throw new HttpError(400, "bad env");
      if ("mode" in body && !isMode(body.mode)) throw new HttpError(400, "bad mode");
      return Response.json(await fn(body));
    } catch (e) {
      const he = e instanceof HttpError ? e : new HttpError(500, "internal error");
      if (!(e instanceof HttpError)) console.error("internal error:", (e as Error)?.name); // never log bodies
      return Response.json({ error: he.message, detail: he.detail }, { status: he.status });
    }
  };
}

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: PORT,
  development: false,
  routes: {
    "/": page,
    "/api/status": { GET: api(status) },
    "/api/keys": {
      POST: api(saveKeys),
      DELETE: api(async () => {
        for (const n of ["client_id", "secret_sandbox", "secret_production"]) await kdel(n);
        return status();
      }),
    },
    "/api/link-token": { POST: api(linkToken) },
    "/api/exchange": { POST: api(exchange) },
    "/api/sandbox-quick": { POST: api(sandboxQuick) },
    "/api/sync": { POST: api(sync) },
    "/api/investments-refresh": { POST: api(investmentsRefresh) },
  },
  fetch() {
    return new Response("not found", { status: 404 });
  },
});
console.log(`lookthrough Plaid spike: http://localhost:${server.port}  (local only; keys go to the macOS Keychain)`);
