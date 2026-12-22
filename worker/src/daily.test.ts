import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { type DailyBox, type DailyKeys, dateIn, newCode, nights, openPart, sealKeys } from "../../src/core/daily/daily";
import { SLOTS } from "./daily";
import job, { type JobEnv, runDaily } from "./daily-job";
import type { Kv } from "./env";
import { app } from "./index";
import { setFetch } from "./outbound";

const ORIGIN = "https://lookthrough.example";
const CODE = newCode();
const NOW = Date.parse("2026-12-23T03:30:00Z"); // the evening of the 22nd in New York
const KEYS: DailyKeys = {
  v: 1,
  env: "sandbox",
  clientId: "clientid0123456789",
  secret: "fakesecretfortestsonly",
  timeZone: "America/New_York",
  items: [
    { itemId: "good", accessToken: "access-sandbox-good", institution: "Example Invest", createdAt: "2026-12-01T00:00:00Z" },
    { itemId: "bad", accessToken: "access-sandbox-bad", institution: "Example Bank", createdAt: "2026-12-01T00:00:00Z" },
  ],
};

let store: Map<string, string>;
let kv: Kv;
let calls: string[];
let broken: boolean;
beforeEach(() => {
  store = new Map();
  kv = {
    get: async (k) => store.get(k) ?? null,
    put: async (k, v) => void store.set(k, v),
    delete: async (k) => void store.delete(k),
    list: async ({ prefix, limit = 1000 }) => ({
      keys: [...store.keys()]
        .filter((k) => k.startsWith(prefix))
        .sort()
        .slice(0, limit)
        .map((name) => ({ name })),
    }),
  };
  calls = [];
  broken = true;
  setFetch(async (url, init = {}) => {
    const path = new URL(url).pathname;
    calls.push(path);
    const { access_token } = JSON.parse(String(init.body));
    if (broken && access_token.endsWith("bad"))
      return Response.json({ error_code: "ITEM_LOGIN_REQUIRED", error_message: "x" }, { status: 400 });
    const accounts = [{ account_id: access_token, name: "Example Roth", type: "investment", subtype: "roth", balances: { current: 1234 } }];
    const item = { item_id: "x", products: ["investments"] };
    if (path === "/accounts/get") return Response.json({ accounts, item });
    if (path === "/investments/holdings/get") return Response.json({ accounts, item, holdings: [], securities: [] });
    return Response.json({});
  });
});
afterEach(() => setFetch());

const env = () => ({ ALLOWED_ORIGINS: ORIGIN, FIREBASE_PROJECT_ID: "demo-lookthrough", DATA: kv });
const jobEnv = (code: string | undefined = CODE): JobEnv => ({ DATA: kv, DAILY_KEY: code });
const get = async () => (await (await app.request("/daily", { headers: { Origin: ORIGIN } }, env())).json()) as DailyBox;
/** A whole night: every minute of the schedule. */
const night = async (e = jobEnv()) => {
  for (let m = 0; m < SLOTS; m++) await runDaily(e, NOW + m * 60_000);
};
const post = (path: string, body: unknown, headers: Record<string, string> = { Origin: ORIGIN }) =>
  app.request(
    `/daily/${path}`,
    { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) },
    env(),
  );

describe("daily updates", () => {
  test("keys in, a night's accounts out, and nothing readable in between", async () => {
    expect(await get()).toEqual({ on: false, status: null, parts: [], more: false });
    expect((await post("keys", await sealKeys(CODE, KEYS))).status).toBe(200);
    await night();

    const box = await get();
    expect(box).toMatchObject({ on: true, status: { at: "2026-12-23T03:31:00.000Z", ok: false }, more: false });
    expect(box.parts.map((x) => x.id)).toEqual(["2026-12-22-0", "2026-12-22-1"]);
    const parts = await Promise.all(box.parts.map((x) => openPart(CODE, x.id, x.doc)));
    const [snap] = nights(parts, KEYS.items);
    expect(snap.d).toBe("2026-12-22");
    expect([...snap.missing]).toEqual(["bad"]);
    expect(snap.accounts).toHaveLength(1);
    expect(snap.accounts[0].positions[0].value).toBe(1234);

    const stored = [...store.values()].join("\n");
    for (const s of [KEYS.secret, KEYS.clientId, "access-sandbox", "Example", "1234", CODE.slice(6)]) expect(stored).not.toContain(s);

    expect((await post("clear", { ids: ["2026-12-22-0", "2026-12-22-1"] })).status).toBe(200);
    expect((await get()).parts).toEqual([]);
  });

  test("only reads: never an on-demand update, even for an account with no holdings yet", async () => {
    broken = false;
    await post("keys", await sealKeys(CODE, KEYS));
    await night();
    expect([...new Set(calls)].sort()).toEqual(["/accounts/get", "/investments/holdings/get", "/item/get"]);
    expect((await get()).status?.ok).toBe(true);
  });

  test("a wrong or missing code reads nothing and says so", async () => {
    await post("keys", await sealKeys(CODE, KEYS));
    for (const code of [newCode(), undefined]) {
      await night({ DATA: kv, DAILY_KEY: code });
      expect(calls).toEqual([]);
      expect(await get()).toMatchObject({ status: { ok: false }, parts: [] });
    }
  });

  test("a day's document can't be passed off as another day's", async () => {
    await post("keys", await sealKeys(CODE, KEYS));
    await runDaily(jobEnv(), NOW);
    const { doc } = (await get()).parts[0];
    expect(await openPart(CODE, "2026-12-21-0", doc).then(String, () => "refused")).toBe("refused");
  });

  test("turning it off deletes the keys and every day; other people's stay", async () => {
    await post("keys", await sealKeys(CODE, KEYS));
    for (let i = 0; i < 120; i++) store.set(`daily-part/demo/${i}`, "{}");
    store.set("daily-keys/other", "{}");
    store.set("daily-part/other/2026-12-22-0", "{}");
    expect((await post("off", {})).status).toBe(200);
    expect([...store.keys()].sort()).toEqual(["daily-keys/other", "daily-part/other/2026-12-22-0"]);
  });

  test("refuses anything but ciphertext, bad dates, and requests from outside the app", async () => {
    const doc = await sealKeys(CODE, KEYS);
    for (const bad of [KEYS, { ...doc, note: "x" }, { ...doc, iv: "short" }, null, []]) expect((await post("keys", bad)).status).toBe(400);
    expect((await post("clear", { ids: ["../keys"] })).status).toBe(400);
    expect((await post("keys", doc, {})).status).toBe(403);
    expect((await post("keys", doc, { Origin: "https://evil.example" })).status).toBe(403);
    expect(store.size).toBe(0);
  });

  test("needs a sign-in on a hosted site, and the job has no address", async () => {
    const hosted = { ...env(), FIREBASE_PROJECT_ID: "real", ALLOWED_EMAILS: "owner@example.com" };
    expect((await app.request("/daily", { headers: { Origin: ORIGIN } }, hosted)).status).toBe(401);
    expect(Object.keys(job)).toEqual(["scheduled"]);
  });

  test("each run reads one connection, and a run that never happened leaves it missing", async () => {
    broken = false;
    await post("keys", await sealKeys(CODE, KEYS));
    await runDaily(jobEnv(), NOW);
    expect(calls).toHaveLength(3);
    const parts = await Promise.all((await get()).parts.map((x) => openPart(CODE, x.id, x.doc)));
    const later = { itemId: "new", createdAt: "2026-12-23T00:00:00Z" };
    expect([...nights(parts, [...KEYS.items, later])[0].missing]).toEqual(["bad"]);
  });

  test("a long absence comes back a few whole nights at a time", async () => {
    for (let d = 10; d < 17; d++) for (let n = 0; n < 10; n++) store.set(`daily-part/demo/2026-12-${d}-${n}`, "{}");
    const box = await get();
    expect([box.parts.length, box.parts.at(-1)?.id, box.more]).toEqual([50, "2026-12-14-9", true]);
  });

  test("dates follow your time zone", () => {
    expect([dateIn("America/New_York", NOW), dateIn("Asia/Manila", NOW), dateIn("nonsense", NOW)]).toEqual([
      "2026-12-22",
      "2026-12-23",
      "2026-12-23",
    ]);
  });
});
