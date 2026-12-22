// /daily: the browser's side of daily updates. Stores and returns ciphertext only; the key that
// opens it is in the user's vault and in the separate daily Worker (daily-job.ts), never here.
import { Hono } from "hono";
import type { EncryptedDoc } from "../../src/core/crypto/aead";
import type { DailyBox } from "../../src/core/daily/daily";
import type { Env, Kv } from "./env";

export const DAILY = {
  keys: (uid: string) => `daily-keys/${uid}`,
  part: (uid: string, id = "") => `daily-part/${uid}/${id}`,
  /** One per run of the night (see daily-job.ts). */
  status: (uid: string, slot: number | "" = "") => `daily-status/${uid}/${slot}`,
};
/** Runs per night: matches the ten minutes in wrangler.daily.toml, and Plaid Trial's ten connections. */
export const SLOTS = 10;
/** Nights returned at once; the app clears them and asks again. */
const NIGHTS = 5;
const MAX_BODY = 64 * 1024;
const PART = /^\d{4}-\d{2}-\d{2}-\d{1,2}$/;

const isB64u = (s: unknown, min: number, max: number) => typeof s === "string" && s.length >= min && s.length <= max && /^[\w-]*$/.test(s);
/** Exactly the encrypted shape, so nothing readable can be parked here by mistake. */
function isEncryptedDoc(d: unknown): d is EncryptedDoc {
  if (!d || typeof d !== "object") return false;
  const x = d as Record<string, unknown>;
  return (
    Object.keys(x).sort().join() === "alg,ct,iv,kdf,v" &&
    x.v === 1 &&
    x.alg === "A256GCM" &&
    x.kdf === "HKDF-SHA256" &&
    isB64u(x.iv, 16, 16) &&
    isB64u(x.ct, 22, MAX_BODY)
  );
}

export const daily = new Hono<{ Bindings: Env; Variables: { uid: string } }>();

daily.use("*", async (c, next) => {
  if (!c.env.DATA) return c.json({ error: "daily updates aren't set up on this site" }, 404);
  // Changes only come from the app's own pages.
  if (c.req.method === "POST" && !c.req.header("Origin")) return c.json({ error: "origin not allowed" }, 403);
  await next();
});

async function clearAll(kv: Kv, prefix: string) {
  for (;;) {
    const { keys } = await kv.list({ prefix, limit: 100 });
    await Promise.all(keys.map((k) => kv.delete(k.name)));
    if (keys.length < 100) return;
  }
}

async function body(req: Request): Promise<unknown> {
  const text = await req.text();
  if (text.length > MAX_BODY) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The latest night's runs as one: when the last was, and whether all of them read everything. */
async function lastRun(kv: Kv, uid: string): Promise<DailyBox["status"]> {
  const { keys } = await kv.list({ prefix: DAILY.status(uid), limit: 20 });
  const runs = (await Promise.all(keys.map((k) => kv.get(k.name)))).flatMap((s) =>
    s ? [JSON.parse(s) as { at: string; ok: boolean }] : [],
  );
  const at = runs
    .map((r) => r.at)
    .sort()
    .at(-1);
  if (!at) return null;
  return { at, ok: runs.every((r) => r.ok || Date.parse(at) - Date.parse(r.at) > 3600e3) };
}

daily.get("/", async (c) => {
  const kv = c.env.DATA!;
  const uid = c.get("uid");
  const prefix = DAILY.part(uid);
  const [keys, status, list] = await Promise.all([kv.get(DAILY.keys(uid)), lastRun(kv, uid), kv.list({ prefix, limit: 1000 })]);
  const ids = list.keys.map((k) => k.name.slice(prefix.length));
  const dates = [...new Set(ids.map((id) => id.slice(0, 10)))];
  const now = new Set(dates.slice(0, NIGHTS));
  const parts = await Promise.all(
    ids.filter((id) => now.has(id.slice(0, 10))).map(async (id) => ({ id, doc: JSON.parse((await kv.get(prefix + id)) ?? "null") })),
  );
  return c.json({ on: !!keys, status, parts: parts.filter((p) => p.doc), more: dates.length > NIGHTS } satisfies DailyBox);
});

daily.post("/keys", async (c) => {
  const doc = await body(c.req.raw);
  if (!isEncryptedDoc(doc)) return c.json({ error: "invalid request" }, 400);
  await c.env.DATA!.put(DAILY.keys(c.get("uid")), JSON.stringify(doc));
  return c.json({ ok: true });
});

daily.post("/clear", async (c) => {
  const ids = ((await body(c.req.raw)) as { ids?: unknown } | null)?.ids;
  if (!Array.isArray(ids) || ids.length > 500 || !ids.every((id) => typeof id === "string" && PART.test(id)))
    return c.json({ error: "invalid request" }, 400);
  await Promise.all(ids.map((id: string) => c.env.DATA!.delete(DAILY.part(c.get("uid"), id))));
  return c.json({ ok: true });
});

daily.post("/off", async (c) => {
  const kv = c.env.DATA!;
  const uid = c.get("uid");
  await Promise.all([kv.delete(DAILY.keys(uid)), clearAll(kv, DAILY.status(uid)), clearAll(kv, DAILY.part(uid))]);
  return c.json({ ok: true });
});
