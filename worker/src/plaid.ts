// Stateless Plaid relay. Users bring their OWN Plaid keys: the browser keeps client_id,
// secret and access tokens in its end-to-end-encrypted vault and sends them with each call.
// The relay exists only because Plaid can't be called from a browser (no CORS) and creating
// a Link token needs the secret.
//
// What this file guarantees:
// - Only allowlisted operations, and only allowlisted parameters of each, reach Plaid.
// - Nothing is stored (no KV, D1, cache) and nothing is logged.
// - client_id and secret never appear in a response or an error message; bad input gets a
//   generic message naming at most the field, never its value.
// - Requests without an allowed Origin are refused, so non-browser clients can't use this
//   deployment as an open proxy. Self-hosters run their own Worker.
import { Hono } from "hono";
import { allowedOrigins, type Env } from "./env";
import { outbound } from "./outbound";

type PlaidEnv = "sandbox" | "production";
const BASE: Record<PlaidEnv, string> = { sandbox: "https://sandbox.plaid.com", production: "https://production.plaid.com" };
const PLAID_VERSION = "2020-09-14";
export const MAX_BODY_BYTES = 32 * 1024;

const KEY_RE = /^[A-Za-z0-9]{16,64}$/;
const ACCESS_TOKEN_RE = /^access-(sandbox|production)-[A-Za-z0-9-]{1,100}$/;
const PUBLIC_TOKEN_RE = /^public-(sandbox|production)-[A-Za-z0-9-]{1,100}$/;
const ACCOUNT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SUBTYPE_RE = /^[a-z0-9 _-]{1,40}$/;
// Products lookthrough uses: holdings, bank accounts (Transactions is the most widely supported
// "door" product; we never call /transactions/*), and cards/loans.
const PRODUCTS = new Set(["investments", "transactions", "liabilities"]);
const ACCOUNT_FILTER_TYPES = new Set(["depository", "credit", "loan", "investment"]);

class Invalid extends Error {
  constructor(readonly field: string) {
    super("invalid");
  }
}

type Ctx = { env: PlaidEnv; requestOrigin: string; allowed: Set<string> };
type Body = Record<string, unknown>;
type Sanitize = (body: Body, ctx: Ctx) => Body;

const isObj = (v: unknown): v is Body => typeof v === "object" && v !== null && !Array.isArray(v);
const present = (b: Body, k: string) => Object.hasOwn(b, k) && b[k] !== undefined;

function str(v: unknown, field: string, re: RegExp): string {
  if (typeof v !== "string" || !re.test(v)) throw new Invalid(field);
  return v;
}

function bool(v: unknown, field: string): boolean {
  if (typeof v !== "boolean") throw new Invalid(field);
  return v;
}

function strArray(v: unknown, field: string, ok: (s: string) => boolean, max: number): string[] {
  if (!Array.isArray(v) || v.length > max || !v.every((s) => typeof s === "string" && ok(s))) throw new Invalid(field);
  return [...new Set(v as string[])];
}

function accessToken(v: unknown, ctx: Ctx): string {
  const m = typeof v === "string" ? ACCESS_TOKEN_RE.exec(v) : null;
  if (!m || m[1] !== ctx.env) throw new Invalid("access_token");
  return v as string;
}

function publicToken(v: unknown, ctx: Ctx): string {
  const m = typeof v === "string" ? PUBLIC_TOKEN_RE.exec(v) : null;
  if (!m || m[1] !== ctx.env) throw new Invalid("public_token");
  return v as string;
}

const products = (v: unknown, field: string) => strArray(v, field, (s) => PRODUCTS.has(s), PRODUCTS.size);

const isLocalhost = (origin: string) => {
  try {
    const h = new URL(origin).hostname;
    return h === "localhost" || h === "127.0.0.1";
  } catch {
    return false;
  }
};

// OAuth redirect: https on one of our own origins, or http://localhost:* while developing locally.
// Forwarded only in canonical form, so what we checked is exactly what Plaid sees.
function redirectUri(v: unknown, ctx: Ctx): string {
  if (typeof v !== "string" || v.length > 2048) throw new Invalid("redirect_uri");
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    throw new Invalid("redirect_uri");
  }
  const canonical = u.href === v || (u.pathname === "/" && v === u.origin);
  if (!canonical || u.username || u.password || u.search || u.hash) throw new Invalid("redirect_uri");
  if (u.protocol === "https:" && ctx.allowed.has(u.origin)) return v;
  if (u.protocol === "http:" && u.hostname === "localhost" && isLocalhost(ctx.requestOrigin)) return v;
  throw new Invalid("redirect_uri");
}

/** `options` for read endpoints that accept a list of account ids (accounts, holdings, liabilities). */
function accountIdOptions(b: Body, out: Body) {
  if (!present(b, "options")) return;
  if (!isObj(b.options)) throw new Invalid("options");
  if (present(b.options, "account_ids")) {
    out.options = { account_ids: strArray(b.options.account_ids, "options.account_ids", (s) => ACCOUNT_ID_RE.test(s), 100) };
  }
}

function accountFilters(v: unknown): Body {
  if (!isObj(v)) throw new Invalid("account_filters");
  const out: Body = {};
  for (const [type, f] of Object.entries(v)) {
    if (!ACCOUNT_FILTER_TYPES.has(type) || !isObj(f)) throw new Invalid("account_filters");
    out[type] = { account_subtypes: strArray(f.account_subtypes, "account_filters", (s) => SUBTYPE_RE.test(s), 50) };
  }
  return out;
}

const linkTokenCreate: Sanitize = (b, ctx) => {
  if (!isObj(b.user)) throw new Invalid("user");
  const id = b.user.client_user_id;
  if (typeof id !== "string" || id.length < 1 || id.length > 64) throw new Invalid("user.client_user_id");
  const out: Body = { client_name: "lookthrough", user: { client_user_id: id } };

  for (const k of ["products", "optional_products", "required_if_supported_products", "additional_consented_products"]) {
    if (present(b, k)) out[k] = products(b[k], k);
  }
  if (present(b, "country_codes")) out.country_codes = strArray(b.country_codes, "country_codes", (s) => /^[A-Z]{2}$/.test(s), 20);
  if (present(b, "language")) out.language = str(b.language, "language", /^[a-z]{2}$/);
  if (present(b, "access_token")) out.access_token = accessToken(b.access_token, ctx); // update mode
  if (present(b, "redirect_uri")) out.redirect_uri = redirectUri(b.redirect_uri, ctx); // OAuth institutions
  if (present(b, "account_filters")) out.account_filters = accountFilters(b.account_filters);
  if (present(b, "transactions")) {
    const t = b.transactions;
    const d = isObj(t) ? t.days_requested : undefined;
    if (!Number.isInteger(d) || (d as number) < 1 || (d as number) > 730) throw new Invalid("transactions.days_requested");
    out.transactions = { days_requested: d };
  }
  if (present(b, "investments")) {
    if (!isObj(b.investments)) throw new Invalid("investments");
    const inv: Body = {};
    for (const k of ["allow_unverified_crypto_wallets", "allow_manual_entry"]) {
      if (present(b.investments, k)) inv[k] = bool(b.investments[k], `investments.${k}`);
    }
    out.investments = inv;
  }
  if (present(b, "update")) {
    if (!isObj(b.update)) throw new Invalid("update");
    const up: Body = {};
    if (present(b.update, "account_selection_enabled")) {
      up.account_selection_enabled = bool(b.update.account_selection_enabled, "update.account_selection_enabled");
    }
    out.update = up;
  }
  return out;
};

const withAccessToken: Sanitize = (b, ctx) => ({ access_token: accessToken(b.access_token, ctx) });

const withAccessTokenAndAccountIds: Sanitize = (b, ctx) => {
  const out = withAccessToken(b, ctx);
  accountIdOptions(b, out);
  return out;
};

const sandboxPublicTokenCreate: Sanitize = (b) => {
  const out: Body = {
    institution_id: str(b.institution_id, "institution_id", /^ins_[0-9]{1,12}$/),
    initial_products: products(b.initial_products, "initial_products"),
  };
  if (present(b, "options")) {
    if (!isObj(b.options)) throw new Invalid("options");
    const o: Body = {};
    // Sandbox test users (user_good, custom_*). Never real credentials: this op is sandbox-only.
    for (const k of ["override_username", "override_password"]) {
      if (present(b.options, k)) o[k] = str(b.options[k], `options.${k}`, /^[\x21-\x7e]{1,100}$/);
    }
    out.options = o;
  }
  return out;
};

type Op = { path: string; sanitize: Sanitize; sandboxOnly?: true };
export const OPS = new Map<string, Op>([
  ["link_token_create", { path: "/link/token/create", sanitize: linkTokenCreate }],
  [
    "public_token_exchange",
    { path: "/item/public_token/exchange", sanitize: (b, ctx) => ({ public_token: publicToken(b.public_token, ctx) }) },
  ],
  ["accounts_get", { path: "/accounts/get", sanitize: withAccessTokenAndAccountIds }],
  ["investments_holdings_get", { path: "/investments/holdings/get", sanitize: withAccessTokenAndAccountIds }],
  ["investments_refresh", { path: "/investments/refresh", sanitize: withAccessToken }],
  ["liabilities_get", { path: "/liabilities/get", sanitize: withAccessTokenAndAccountIds }],
  ["item_get", { path: "/item/get", sanitize: withAccessToken }],
  ["item_remove", { path: "/item/remove", sanitize: withAccessToken }],
  ["sandbox_public_token_create", { path: "/sandbox/public_token/create", sanitize: sandboxPublicTokenCreate, sandboxOnly: true }],
]);

/** Plaid error_type → our status. The client should branch on error_code; the status is a coarse hint. */
function errorStatus(errorType: unknown): 400 | 429 | 502 {
  switch (errorType) {
    case "INVALID_REQUEST":
    case "INVALID_INPUT":
    case "INVALID_RESULT":
    case "ITEM_ERROR": // e.g. ITEM_LOGIN_REQUIRED: the user must repair the link (update mode)
      return 400;
    case "RATE_LIMIT_EXCEEDED":
      return 429;
    default:
      return 502;
  }
}

const ERROR_FIELDS = ["error_type", "error_code", "error_message", "display_message", "request_id"] as const;

async function readCapped(req: Request, max: number): Promise<string | null> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (!Number.isFinite(declared) || declared > max) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    buf.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(buf);
}

export const plaid = new Hono<{ Bindings: Env }>();

// The global middleware already refuses foreign Origins; here we also refuse a missing one.
plaid.use("*", async (c, next) => {
  if (!c.req.header("Origin")) return c.json({ error: "origin required" }, 403);
  await next();
});

plaid.post("/:op", async (c) => {
  const op = OPS.get(c.req.param("op"));
  if (!op) return c.json({ error: "not found" }, 404);

  const type = c.req.header("Content-Type") ?? "";
  if (!/^application\/json\s*(;|$)/i.test(type)) return c.json({ error: "expected application/json" }, 415);

  let raw: string | null;
  try {
    raw = await readCapped(c.req.raw, MAX_BODY_BYTES);
  } catch {
    return c.json({ error: "invalid request" }, 400);
  }
  if (raw === null) return c.json({ error: "request too large" }, 413);

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return c.json({ error: "invalid request" }, 400);
  }
  if (!isObj(body)) return c.json({ error: "invalid request" }, 400);

  const env = body.env;
  if (env !== "sandbox" && env !== "production") return c.json({ error: "invalid request", field: "env" }, 400);
  if (op.sandboxOnly && env !== "sandbox") return c.json({ error: "not found" }, 404);
  if (typeof body.client_id !== "string" || !KEY_RE.test(body.client_id))
    return c.json({ error: "invalid request", field: "client_id" }, 400);
  if (typeof body.secret !== "string" || !KEY_RE.test(body.secret)) return c.json({ error: "invalid request", field: "secret" }, 400);
  const { client_id, secret } = body;

  let params: Body;
  try {
    params = op.sanitize(body, { env, requestOrigin: c.req.header("Origin") ?? "", allowed: allowedOrigins(c.env) });
  } catch (e) {
    return c.json({ error: "invalid request", field: e instanceof Invalid ? e.field : undefined }, 400);
  }

  let status: number;
  let text: string;
  try {
    const res = await outbound(BASE[env] + op.path, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Plaid-Version": PLAID_VERSION },
      body: JSON.stringify({ ...params, client_id, secret }),
    });
    status = res.status;
    text = await res.text();
  } catch {
    return c.json({ error: "plaid unreachable" }, 502);
  }

  // Defense in depth: Plaid never echoes credentials, but if a response ever did, drop it whole.
  if (text.includes(secret) || text.includes(client_id)) return c.json({ error: "bad upstream response" }, 502);

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return c.json({ error: "bad upstream response" }, 502);
  }
  if (!isObj(json)) return c.json({ error: "bad upstream response" }, 502);

  if (status >= 200 && status < 300) return c.json(json, 200);

  const err: Record<string, string | null> = {};
  for (const k of ERROR_FIELDS) {
    const v = json[k];
    err[k] = typeof v === "string" ? v.slice(0, 1000) : null;
  }
  return c.json(err, errorStatus(json.error_type));
});
