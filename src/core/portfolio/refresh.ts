// When a linked connection may be refreshed. Two kinds of refresh:
//
//   pull   Plaid signs in to the institution and gets new numbers (/investments/refresh, only for
//          investment connections). Plaid allows 1 a minute, 10 an hour and 20 a day per
//          connection; on a paid plan each one costs a fee, and a trial's allowance isn't published.
//   check  Reads what Plaid already has. Free. Plaid updates that itself about once a day.
//
// The limits here are well inside Plaid's, and the log is in the vault, so they hold across
// devices. (https://plaid.com/docs/errors/rate-limit-exceeded/, read 2026-12-22)

import type { PlaidItem } from "./plaid";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
export const PULL_EVERY_MS = 30 * MIN;
export const PULLS_PER_DAY = 6;
export const CHECK_EVERY_MS = MIN;

/** Plaid said no in a way that trying again soon won't change. */
const STOP_CODES = new Set([
  "PRODUCTS_NOT_SUPPORTED",
  "PRODUCT_NOT_ENABLED",
  "CREDITS_EXHAUSTED",
  "RATE_LIMIT_EXCEEDED",
  "INVALID_PRODUCT",
]);

export interface RefreshState {
  /** What refreshing now would do; "wait" means it was just refreshed. */
  kind: "pull" | "check" | "wait";
  /** Investment connections: new numbers can be asked for. */
  canPull: boolean;
  /** Pulls left in the last 24 hours' allowance. */
  pullsLeft: number;
  /** When the next pull is allowed (ms), if not now. */
  nextPull?: number;
}

export const pullsInDay = (it: Pick<PlaidItem, "pulls">, now: number) => (it.pulls ?? []).filter((t) => now - Date.parse(t) < DAY).sort();

export function refreshState(it: PlaidItem, now: number): RefreshState {
  const canPull = !!it.products?.includes("investments");
  const pulls = pullsInDay(it, now);
  const pullsLeft = Math.max(0, PULLS_PER_DAY - pulls.length);
  let nextPull = 0;
  if (pulls.length) nextPull = Date.parse(pulls.at(-1)!) + PULL_EVERY_MS;
  if (!pullsLeft) nextPull = Math.max(nextPull, Date.parse(pulls[pulls.length - PULLS_PER_DAY]) + DAY);
  if (it.pullError && STOP_CODES.has(it.pullError.code)) nextPull = Math.max(nextPull, Date.parse(it.pullError.at) + DAY);
  const wait = nextPull > now ? { nextPull } : {};
  if (canPull && nextPull <= now) return { kind: "pull", canPull, pullsLeft };
  const checked = it.lastSync ? Date.parse(it.lastSync) : 0;
  return { kind: now - checked < CHECK_EVERY_MS ? "wait" : "check", canPull, pullsLeft, ...(canPull ? wait : {}) };
}

/** Note a pull before it's made, so closing the tab midway still counts it. */
export const logPull = (it: PlaidItem, now: number): PlaidItem => ({ ...it, pulls: [...pullsInDay(it, now), new Date(now).toISOString()] });
