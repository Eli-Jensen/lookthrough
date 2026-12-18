import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { app } from "./index";
import { setFetch } from "./outbound";

const env = { ALLOWED_ORIGINS: "https://lookthrough.example, http://localhost:5209", FIREBASE_PROJECT_ID: "demo-lookthrough" };
const ORIGIN = "https://lookthrough.example";
const CLIENT_ID = "abcdef0123456789abcdef01";
const SECRET = "fakesecretfortestsonly00000000";
const SANDBOX_TOKEN = "access-sandbox-0f1e2d3c-aaaa-bbbb-cccc-1234567890ab";
const PROD_TOKEN = "access-production-0f1e2d3c-aaaa-bbbb-cccc-1234567890ab";

type Call = { url: string; init: RequestInit; body: Record<string, unknown> };
let calls: Call[];
let reply: () => Response | Promise<Response>;

beforeEach(() => {
  calls = [];
  reply = () => Response.json({ ok: true, request_id: "req123" });
  setFetch(async (url, init = {}) => {
    calls.push({ url, init, body: JSON.parse(String(init.body)) });
    return reply();
  });
});
afterEach(() => setFetch());

/** POSTs to the relay and asserts the credentials never come back, whatever the outcome. */
async function call(op: string, body: Record<string, unknown>, init: { origin?: string | null; contentType?: string; raw?: string } = {}) {
  const headers: Record<string, string> = { "Content-Type": init.contentType ?? "application/json" };
  if (init.origin !== null) headers.Origin = init.origin ?? ORIGIN;
  const r = await app.request(
    `/plaid/${op}`,
    { method: "POST", headers, body: init.raw ?? JSON.stringify({ env: "sandbox", client_id: CLIENT_ID, secret: SECRET, ...body }) },
    env,
  );
  const text = await r.text();
  expect(text).not.toContain(SECRET);
  expect(text).not.toContain(CLIENT_ID);
  expect(r.headers.get("Cache-Control")).toBe("no-store");
  return { status: r.status, json: text ? JSON.parse(text) : null, headers: r.headers };
}

describe("plaid relay: routing and origin", () => {
  test("unknown ops 404 without calling Plaid", async () => {
    for (const op of ["transactions_get", "constructor", "__proto__", "auth_get", "processor_token_create"]) {
      expect((await call(op, { access_token: SANDBOX_TOKEN })).status).toBe(404);
    }
    expect(calls).toHaveLength(0);
  });

  test("GET is not a relay method", async () => {
    const r = await app.request("/plaid/item_get", { headers: { Origin: ORIGIN } }, env);
    expect(r.status).toBe(404);
  });

  test("requests without an Origin are refused (no open proxy for non-browser clients)", async () => {
    const r = await call("item_get", { access_token: SANDBOX_TOKEN }, { origin: null });
    expect(r.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  test("foreign origins are refused", async () => {
    const r = await call("item_get", { access_token: SANDBOX_TOKEN }, { origin: "https://evil.example" });
    expect(r.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  test("allowed origin: CORS + no-store headers, Plaid JSON passed through", async () => {
    reply = () => Response.json({ item: { item_id: "it1" }, request_id: "r1" });
    const r = await call("item_get", { access_token: SANDBOX_TOKEN });
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ item: { item_id: "it1" }, request_id: "r1" });
    expect(r.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);
    expect(calls[0].url).toBe("https://sandbox.plaid.com/item/get");
    expect(calls[0].init.method).toBe("POST");
    expect((calls[0].init.headers as Record<string, string>)["Plaid-Version"]).toBe("2020-09-14");
    expect(calls[0].body).toEqual({ access_token: SANDBOX_TOKEN, client_id: CLIENT_ID, secret: SECRET });
  });

  test("every allowlisted op maps to its Plaid path", async () => {
    const cases: [string, string, Record<string, unknown>][] = [
      ["public_token_exchange", "/item/public_token/exchange", { public_token: "public-sandbox-1234-abcd" }],
      ["accounts_get", "/accounts/get", { access_token: SANDBOX_TOKEN }],
      ["investments_holdings_get", "/investments/holdings/get", { access_token: SANDBOX_TOKEN }],
      ["investments_refresh", "/investments/refresh", { access_token: SANDBOX_TOKEN }],
      ["liabilities_get", "/liabilities/get", { access_token: SANDBOX_TOKEN }],
      ["item_get", "/item/get", { access_token: SANDBOX_TOKEN }],
      ["item_remove", "/item/remove", { access_token: SANDBOX_TOKEN }],
      ["sandbox_public_token_create", "/sandbox/public_token/create", { institution_id: "ins_109508", initial_products: ["investments"] }],
      ["link_token_create", "/link/token/create", { user: { client_user_id: "u1" }, products: ["investments"] }],
    ];
    for (const [op, path, body] of cases) {
      calls = [];
      expect((await call(op, body)).status).toBe(200);
      expect(calls[0].url).toBe(`https://sandbox.plaid.com${path}`);
    }
  });

  test("production env goes to production.plaid.com", async () => {
    await call("item_get", { env: "production", access_token: PROD_TOKEN });
    expect(calls[0].url).toBe("https://production.plaid.com/item/get");
  });

  test("sandbox_public_token_create is refused in production", async () => {
    const r = await call("sandbox_public_token_create", { env: "production", institution_id: "ins_1", initial_products: ["investments"] });
    expect(r.status).toBe(404);
    expect(calls).toHaveLength(0);
  });
});

describe("plaid relay: parameter allowlists", () => {
  test("link_token_create forwards only allowlisted params and forces client_name", async () => {
    await call("link_token_create", {
      client_name: "Evil Corp",
      user: { client_user_id: "user-123", email_address: "x@example.com", phone_number: "+15555550123" },
      products: ["investments"],
      optional_products: ["liabilities"],
      required_if_supported_products: ["transactions"],
      additional_consented_products: ["liabilities"],
      country_codes: ["US", "CA"],
      language: "en",
      redirect_uri: "https://lookthrough.example/oauth",
      account_filters: { investment: { account_subtypes: ["401k", "ira", "brokerage"] } },
      transactions: { days_requested: 30, extra: 1 },
      investments: { allow_unverified_crypto_wallets: true, evil: "x" },
      update: { account_selection_enabled: true, other: 1 },
      webhook: "https://evil.example/hook",
      link_customization_name: "x",
      android_package_name: "com.evil",
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toEqual({
      client_name: "lookthrough",
      user: { client_user_id: "user-123" },
      products: ["investments"],
      optional_products: ["liabilities"],
      required_if_supported_products: ["transactions"],
      additional_consented_products: ["liabilities"],
      country_codes: ["US", "CA"],
      language: "en",
      redirect_uri: "https://lookthrough.example/oauth",
      account_filters: { investment: { account_subtypes: ["401k", "ira", "brokerage"] } },
      transactions: { days_requested: 30 },
      investments: { allow_unverified_crypto_wallets: true },
      update: { account_selection_enabled: true },
      client_id: CLIENT_ID,
      secret: SECRET,
    });
  });

  test("link_token_create update mode forwards the access token", async () => {
    await call("link_token_create", { user: { client_user_id: "u1" }, access_token: SANDBOX_TOKEN, country_codes: ["US"] });
    expect(calls[0].body.access_token).toBe(SANDBOX_TOKEN);
    expect(calls[0].body.products).toBeUndefined();
  });

  test("read ops forward access_token + options.account_ids only", async () => {
    await call("accounts_get", {
      access_token: SANDBOX_TOKEN,
      options: { account_ids: ["acc1", "acc2"], include_personal_finance_category: true },
      cursor: "x",
      start_date: "2020-01-01",
    });
    expect(calls[0].body).toEqual({
      access_token: SANDBOX_TOKEN,
      options: { account_ids: ["acc1", "acc2"] },
      client_id: CLIENT_ID,
      secret: SECRET,
    });
  });

  test("item_remove and investments_refresh forward only the access token", async () => {
    for (const op of ["item_remove", "investments_refresh", "item_get"]) {
      calls = [];
      await call(op, { access_token: SANDBOX_TOKEN, options: { account_ids: ["a"] }, reason_code: "FRAUD" });
      expect(calls[0].body).toEqual({ access_token: SANDBOX_TOKEN, client_id: CLIENT_ID, secret: SECRET });
    }
  });

  test("sandbox_public_token_create forwards institution, products and sandbox test-user overrides", async () => {
    await call("sandbox_public_token_create", {
      institution_id: "ins_109508",
      initial_products: ["investments"],
      options: { override_username: "user_good", override_password: "pass_good", webhook: "https://evil.example" },
    });
    expect(calls[0].body).toEqual({
      institution_id: "ins_109508",
      initial_products: ["investments"],
      options: { override_username: "user_good", override_password: "pass_good" },
      client_id: CLIENT_ID,
      secret: SECRET,
    });
  });

  test("caller-supplied client_id/secret inside params can't override the validated ones", async () => {
    await call("link_token_create", { user: { client_user_id: "u1" }, products: ["investments"], options: { secret: "x" } });
    expect(calls[0].body.secret).toBe(SECRET);
    expect(calls[0].body.options).toBeUndefined();
  });
});

describe("plaid relay: validation", () => {
  const expect400 = async (op: string, body: Record<string, unknown>, field?: string) => {
    const r = await call(op, body);
    expect(r.status).toBe(400);
    expect(r.json.error).toBe("invalid request");
    if (field) expect(r.json.field).toBe(field);
    expect(calls).toHaveLength(0);
    return r;
  };

  test("bad env", async () => {
    await expect400("item_get", { env: "development", access_token: SANDBOX_TOKEN }, "env");
  });

  test("bad client_id / secret, without echoing them", async () => {
    const r = await expect400("item_get", { client_id: "short", access_token: SANDBOX_TOKEN }, "client_id");
    expect(JSON.stringify(r.json)).not.toContain("short");
    await expect400("item_get", { secret: "has spaces in it 0123456789", access_token: SANDBOX_TOKEN }, "secret");
    await expect400("item_get", { secret: 1234567890123456, access_token: SANDBOX_TOKEN }, "secret");
  });

  test("bad or missing access_token, value not echoed", async () => {
    const r = await expect400("item_get", { access_token: "access-sandbox-<script>" }, "access_token");
    expect(JSON.stringify(r.json)).not.toContain("script");
    await expect400("item_get", {}, "access_token");
    await expect400("accounts_get", { access_token: "public-sandbox-abc" }, "access_token");
  });

  test("access token env must match the request env", async () => {
    await expect400("item_get", { env: "sandbox", access_token: PROD_TOKEN }, "access_token");
    await expect400("accounts_get", { env: "production", access_token: SANDBOX_TOKEN }, "access_token");
    await expect400("link_token_create", { env: "production", user: { client_user_id: "u" }, access_token: SANDBOX_TOKEN }, "access_token");
    await expect400("public_token_exchange", { env: "production", public_token: "public-sandbox-abc" }, "public_token");
  });

  test("link_token_create field checks", async () => {
    await expect400("link_token_create", { products: ["investments"] }, "user");
    await expect400("link_token_create", { user: { client_user_id: "x".repeat(65) } }, "user.client_user_id");
    await expect400("link_token_create", { user: { client_user_id: 42 } }, "user.client_user_id");
    await expect400("link_token_create", { user: { client_user_id: "u" }, products: ["auth"] }, "products");
    await expect400("link_token_create", { user: { client_user_id: "u" }, products: "investments" }, "products");
    await expect400("link_token_create", { user: { client_user_id: "u" }, country_codes: ["usa"] }, "country_codes");
    await expect400(
      "link_token_create",
      { user: { client_user_id: "u" }, transactions: { days_requested: 5000 } },
      "transactions.days_requested",
    );
    await expect400("link_token_create", { user: { client_user_id: "u" }, account_filters: { crypto: { account_subtypes: ["x"] } } });
    await expect400("accounts_get", { access_token: SANDBOX_TOKEN, options: { account_ids: ["../etc"] } }, "options.account_ids");
  });

  test("redirect_uri must be https on an allowed origin, or http://localhost from a localhost page", async () => {
    const base = { user: { client_user_id: "u" }, products: ["investments"] };
    await expect400("link_token_create", { ...base, redirect_uri: "https://evil.example/oauth" }, "redirect_uri");
    await expect400("link_token_create", { ...base, redirect_uri: "http://lookthrough.example/oauth" }, "redirect_uri");
    await expect400("link_token_create", { ...base, redirect_uri: "http://localhost:5209/oauth" }, "redirect_uri"); // page is not local
    await expect400("link_token_create", { ...base, redirect_uri: "https://lookthrough.example/oauth?next=evil" }, "redirect_uri");
    await expect400("link_token_create", { ...base, redirect_uri: "https://user@lookthrough.example/oauth" }, "redirect_uri");
    await expect400("link_token_create", { ...base, redirect_uri: "https://lookthrough.example\\@evil.example/" }, "redirect_uri");
    await expect400("link_token_create", { ...base, redirect_uri: "javascript:alert(1)" }, "redirect_uri");

    expect((await call("link_token_create", { ...base, redirect_uri: "https://lookthrough.example/oauth" })).status).toBe(200);
    expect((await call("link_token_create", { ...base, redirect_uri: "https://lookthrough.example" })).status).toBe(200);
    const local = await call(
      "link_token_create",
      { ...base, redirect_uri: "http://localhost:5173/oauth" },
      { origin: "http://localhost:5209" },
    );
    expect(local.status).toBe(200);
    expect(calls.at(-1)?.body.redirect_uri).toBe("http://localhost:5173/oauth");
  });

  test("non-JSON, non-object and wrong content type", async () => {
    expect((await call("item_get", {}, { raw: "not json" })).status).toBe(400);
    expect((await call("item_get", {}, { raw: "[1,2]" })).status).toBe(400);
    expect((await call("item_get", { access_token: SANDBOX_TOKEN }, { contentType: "text/plain" })).status).toBe(415);
    expect(calls).toHaveLength(0);
  });

  test("bodies over 32 KB are refused", async () => {
    const r = await call("item_get", { access_token: SANDBOX_TOKEN, pad: "x".repeat(33 * 1024) });
    expect(r.status).toBe(413);
    expect(calls).toHaveLength(0);
  });
});

describe("plaid relay: upstream errors", () => {
  const plaidError = (status: number, body: Record<string, unknown>) => () => Response.json(body, { status });

  test("INVALID_INPUT → 400 with only the safe fields", async () => {
    reply = plaidError(400, {
      error_type: "INVALID_INPUT",
      error_code: "INVALID_API_KEYS",
      error_message: "invalid client_id or secret provided",
      display_message: null,
      request_id: "abc",
      causes: [{ x: 1 }],
      documentation_url: "https://plaid.com/docs",
      suggested_action: null,
    });
    const r = await call("item_get", { access_token: SANDBOX_TOKEN });
    expect(r.status).toBe(400);
    expect(r.json).toEqual({
      error_type: "INVALID_INPUT",
      error_code: "INVALID_API_KEYS",
      error_message: "invalid client_id or secret provided",
      display_message: null,
      request_id: "abc",
    });
  });

  test("ITEM_ERROR → 400 so the app can start update mode", async () => {
    reply = plaidError(400, { error_type: "ITEM_ERROR", error_code: "ITEM_LOGIN_REQUIRED", error_message: "m", request_id: "r" });
    const r = await call("investments_holdings_get", { access_token: SANDBOX_TOKEN });
    expect(r.status).toBe(400);
    expect(r.json.error_code).toBe("ITEM_LOGIN_REQUIRED");
  });

  test("RATE_LIMIT_EXCEEDED → 429", async () => {
    reply = plaidError(429, { error_type: "RATE_LIMIT_EXCEEDED", error_code: "ACCOUNTS_LIMIT", error_message: "m", request_id: "r" });
    expect((await call("accounts_get", { access_token: SANDBOX_TOKEN })).status).toBe(429);
  });

  test("API_ERROR / INSTITUTION_ERROR / unknown → 502", async () => {
    for (const t of ["API_ERROR", "INSTITUTION_ERROR", "SOMETHING_NEW"]) {
      reply = plaidError(500, { error_type: t, error_code: "X", error_message: "m", request_id: "r" });
      expect((await call("item_get", { access_token: SANDBOX_TOKEN })).status).toBe(502);
    }
  });

  test("network failure and non-JSON upstream → 502 generic", async () => {
    reply = () => {
      throw new TypeError(`fetch failed: secret=${SECRET}`);
    };
    const r = await call("item_get", { access_token: SANDBOX_TOKEN });
    expect(r.status).toBe(502);
    expect(r.json).toEqual({ error: "plaid unreachable" });
    reply = () => new Response("<html>bad gateway</html>", { status: 502 });
    expect((await call("item_get", { access_token: SANDBOX_TOKEN })).status).toBe(502);
  });

  test("an upstream response that echoes the secret or client_id is dropped", async () => {
    reply = () => Response.json({ weird: `echo ${SECRET}` });
    expect((await call("item_get", { access_token: SANDBOX_TOKEN })).json).toEqual({ error: "bad upstream response" });
    reply = () => Response.json({ error_type: "INVALID_INPUT", error_message: `bad ${CLIENT_ID}` }, { status: 400 });
    expect((await call("item_get", { access_token: SANDBOX_TOKEN })).status).toBe(502);
  });
});

describe("plaid relay: stores and logs nothing", () => {
  test("no cache API use on /plaid routes", async () => {
    const touched: string[] = [];
    const spy = { default: { match: () => touched.push("match"), put: () => touched.push("put"), delete: () => touched.push("delete") } };
    const g = globalThis as { caches?: unknown };
    const prev = g.caches;
    g.caches = spy;
    try {
      await call("link_token_create", { user: { client_user_id: "u" }, products: ["investments"] });
      await call("public_token_exchange", { public_token: "public-sandbox-abc" });
    } finally {
      g.caches = prev;
    }
    expect(touched).toEqual([]);
  });

  test("worker source has no console.* and no KV/D1 bindings", () => {
    const dir = import.meta.dir;
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))) {
      const src = readFileSync(join(dir, f), "utf8");
      expect(src).not.toMatch(/\bconsole\s*\./);
      expect(src).not.toMatch(/KVNamespace|D1Database/);
    }
    const toml = readFileSync(join(dir, "../wrangler.toml"), "utf8");
    expect(toml).not.toMatch(/kv_namespaces|d1_databases/);
    expect(toml).toMatch(/\[observability\]\s*\nenabled = false/);
  });
});
