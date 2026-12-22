// The daily Worker: once a day it reads linked accounts from Plaid and saves them encrypted.
// The free plan gives a run 10 ms of CPU, so it runs once a minute for ten minutes and reads one
// connection each time (its "slot").
// It has no address (no fetch handler, no routes), so only the schedule can start it. Its secret
// DAILY_KEY is the one thing that opens the stored Plaid keys. Nothing is logged.
//
// Export only functions from this file: Workers takes every export as an entry point.
//
// It only reads what Plaid already has. It can't ask for on-demand updates, change or remove a
// connection, or move money: those operations aren't in READS.
import { type DailyPart, dateIn, openKeys, partId, sealPart } from "../../src/core/daily/daily";
import { PlaidApiError, type PlaidCall, type PlaidEnv, syncAll } from "../../src/core/portfolio/plaid";
import { DAILY, SLOTS } from "./daily";
import type { Kv } from "./env";
import { outbound } from "./outbound";

export type JobEnv = { DATA: Kv; DAILY_KEY?: string };

const READS: Record<string, string> = {
  accounts_get: "/accounts/get",
  investments_holdings_get: "/investments/holdings/get",
  liabilities_get: "/liabilities/get",
  item_get: "/item/get",
};
/** Unopened days are dropped after this long. */
const KEEP_SECONDS = 400 * 86_400;

const reader =
  (env: PlaidEnv, clientId: string, secret: string): PlaidCall =>
  async <T>(op: string, body: Record<string, unknown>) => {
    if (!Object.hasOwn(READS, op) || (env !== "production" && env !== "sandbox")) throw new PlaidApiError(0, "NOT_ALLOWED", "not a read");
    const res = await outbound(`https://${env}.plaid.com${READS[op]}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Plaid-Version": "2020-09-14" },
      body: JSON.stringify({ client_id: clientId, secret, access_token: body.access_token }),
      signal: AbortSignal.timeout(25_000),
      redirect: "manual",
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw new PlaidApiError(res.status, String(json.error_code ?? res.status), "Plaid error");
    return json as T;
  };

/** Whether everything in this slot was read; null if the slot has nothing to do. */
async function runFor(env: JobEnv, uid: string, slot: number, now: number): Promise<boolean | null> {
  const stored = await env.DATA.get(DAILY.keys(uid));
  if (!stored || !env.DAILY_KEY) return false;
  const k = await openKeys(env.DAILY_KEY, JSON.parse(stored));
  const mine = k.items.map((item, n) => ({ item, n })).filter(({ n }) => n % SLOTS === slot);
  if (!mine.length) return null;
  const d = dateIn(k.timeZone, now);
  let ok = true;
  for (const { item, n } of mine) {
    // "refreshed" stops syncAll from asking for a first on-demand update.
    const r = await syncAll(reader(k.env, k.clientId, k.secret), [{ ...item, env: k.env, refreshed: true }], [], d);
    const accounts = r.items[0].error || !r.accounts.length ? null : r.accounts;
    ok &&= !!accounts;
    const part: DailyPart = { v: 1, d, itemId: item.itemId, accounts };
    const id = partId(d, n);
    await env.DATA.put(DAILY.part(uid, id), JSON.stringify(await sealPart(env.DAILY_KEY, id, part)), { expirationTtl: KEEP_SECONDS });
  }
  return ok;
}

export async function runDaily(env: JobEnv, now: number): Promise<void> {
  const slot = new Date(now).getUTCMinutes() % SLOTS;
  const prefix = DAILY.keys("");
  const { keys } = await env.DATA.list({ prefix, limit: 5 });
  for (const { name } of keys) {
    const uid = name.slice(prefix.length);
    // Keys sealed with another code don't open; the first slot reports that for all.
    const ok = await runFor(env, uid, slot, now).catch(() => (slot ? null : false));
    if (ok !== null) await env.DATA.put(DAILY.status(uid, slot), JSON.stringify({ at: new Date(now).toISOString(), ok }));
  }
}

export default {
  async scheduled(event: { scheduledTime: number }, env: JobEnv): Promise<void> {
    await runDaily(env, event.scheduledTime);
  },
};
