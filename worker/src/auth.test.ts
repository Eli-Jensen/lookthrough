import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { denied, resetKeys } from "./auth";
import { app } from "./index";
import { setFetch } from "./outbound";

const PROJECT = "lookthrough-test";
const NOW = Math.floor(Date.now() / 1000);
const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

let good: CryptoKeyPair;
let other: CryptoKeyPair;
const gen = () =>
  crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  ) as Promise<CryptoKeyPair>;

beforeAll(async () => {
  good = await gen();
  other = await gen();
  const jwk = { ...(await crypto.subtle.exportKey("jwk", good.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  setFetch(async () => new Response(JSON.stringify({ keys: [jwk] }), { headers: { "Cache-Control": "public, max-age=3600" } }));
});
afterEach(() => resetKeys());
afterAll(() => setFetch());

async function token(claims: Record<string, unknown> = {}, key = good.privateKey, kid = "k1") {
  const body = {
    iss: `https://securetoken.google.com/${PROJECT}`,
    aud: PROJECT,
    sub: "uid-1",
    iat: NOW - 10,
    exp: NOW + 3600,
    email: "owner@example.com",
    email_verified: true,
    ...claims,
  };
  const head = `${enc({ alg: "RS256", kid, typ: "JWT" })}.${enc(body)}`;
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(head));
  return `Bearer ${head}.${Buffer.from(sig).toString("base64url")}`;
}

const env = (emails?: string) => ({ ALLOWED_ORIGINS: "https://site.example", FIREBASE_PROJECT_ID: PROJECT, ALLOWED_EMAILS: emails });

describe("API access", () => {
  test("a listed, verified Google sign-in gets in (email case doesn't matter)", async () => {
    expect(await denied(await token(), env("Owner@Example.com"))).toBeNull();
  });
  test("anyone else, or a bad token, is turned away", async () => {
    const e = env("owner@example.com");
    expect((await denied(undefined, e))?.status).toBe(401);
    expect((await denied(await token({ email: "someone@example.com" }), e))?.status).toBe(403);
    expect((await denied(await token({ email_verified: false }), e))?.status).toBe(403);
    expect((await denied(await token({ aud: "another-project" }), e))?.status).toBe(401);
    expect((await denied(await token({ iss: "https://securetoken.google.com/another-project" }), e))?.status).toBe(401);
    expect((await denied(await token({ exp: NOW - 3600 }), e))?.status).toBe(401);
    expect((await denied(await token({}, other.privateKey), e))?.status).toBe(401);
    expect((await denied(await token({}, good.privateKey, "unknown-kid"), e))?.status).toBe(401);
    expect((await denied("Bearer not.a.token", e))?.status).toBe(401);
  });
  test("fail-closed: no allow list or no project means nobody; '*' means any sign-in", async () => {
    expect((await denied(await token(), env()))?.status).toBe(403);
    expect((await denied(await token(), { ALLOWED_ORIGINS: "", ALLOWED_EMAILS: "owner@example.com" }))?.status).toBe(403);
    expect(await denied(await token({ email: "anyone@example.com" }), env("*"))).toBeNull();
  });
  test("local emulator project skips the check", async () => {
    expect(await denied(undefined, { ALLOWED_ORIGINS: "", FIREBASE_PROJECT_ID: "demo-lookthrough" })).toBeNull();
  });
  test("every route but /health is gated; preflight allows the Authorization header", async () => {
    const e = env("owner@example.com");
    expect((await app.request("/health", {}, e)).status).toBe(200);
    const r = await app.request("/prices?symbols=VTI", { headers: { Origin: "https://site.example" } }, e);
    expect(r.status).toBe(401);
    expect(r.headers.get("Access-Control-Allow-Origin")).toBe("https://site.example");
    const pre = await app.request("/prices", { method: "OPTIONS", headers: { Origin: "https://site.example" } }, e);
    expect(pre.headers.get("Access-Control-Allow-Headers")).toContain("Authorization");
  });
});

describe("fund data", () => {
  test("served from KV, only to an allowed sign-in", async () => {
    const DATA = { get: async (k: string) => (k === "funds" ? '{"v":1,"built":"x","funds":{}}' : null) };
    const e = { ...env("owner@example.com"), DATA };
    expect((await app.request("/funds", {}, e)).status).toBe(401);
    const r = await app.request("/funds", { headers: { Authorization: await token() } }, e);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ v: 1, built: "x", funds: {} });
    expect((await app.request("/funds", { headers: { Authorization: await token() } }, env("owner@example.com"))).status).toBe(404);
  });
});
