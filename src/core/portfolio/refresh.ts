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
/** Opening the app asks for new numbers when they're older than this… */
export const AUTO_PULL_AFTER_MS = 4 * 60 * MIN;
/** …and always leaves this many of the day's pulls for the Refresh button. */
export const KEPT_FOR_BUTTON = 2;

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

const time = (iso: string | undefined) => (iso ? Date.parse(iso) : 0);

/** Whether opening the app should pull, not just check. */
export function autoPull(it: PlaidItem, now: number): boolean {
  const s = refreshState(it, now);
  const newest = Math.max(time(it.dataAsOf), time(pullsInDay(it, now).at(-1)));
  return s.kind === "pull" && s.pullsLeft > KEPT_FOR_BUTTON && now - newest > AUTO_PULL_AFTER_MS;
}

/** Old enough to warn about. Bank data can't be hurried and comes about daily, so it gets longer. */
export function isOutdated(it: PlaidItem, now: number): boolean {
  const limit = it.products?.includes("investments") ? DAY : 2 * DAY;
  return now - time(it.dataAsOf ?? it.lastSync) > limit;
}

/** The last refresh failed, other than a new connection still being prepared. */
export const refreshFailed = (it: PlaidItem) => !!it.error && it.error.code !== "PRODUCT_NOT_READY";

/** Its numbers shouldn't be relied on until it's refreshed. */
export const needsRefresh = (it: PlaidItem, now: number) => refreshFailed(it) || isOutdated(it, now);

/** Ones needing a refresh first, then by age, oldest first. */
export const oldestFirst = (items: readonly PlaidItem[], now: number): PlaidItem[] =>
  [...items].sort(
    (a, b) =>
      Number(needsRefresh(b, now)) - Number(needsRefresh(a, now)) || time(a.dataAsOf ?? a.lastSync) - time(b.dataAsOf ?? b.lastSync),
  );

/** Note a pull before it's made, so closing the tab midway still counts it. */
export const logPull = (it: PlaidItem, now: number): PlaidItem => ({ ...it, pulls: [...pullsInDay(it, now), new Date(now).toISOString()] });
