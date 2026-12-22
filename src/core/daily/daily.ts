// The daily update: a scheduled Worker reads your linked accounts once a day, so history has a
// real point for days you don't open the app. See docs/security.md ("Daily updates").
//
// One random 256-bit key does all of it, held in two places: this vault, and a secret of that
// Worker. The browser encrypts the Plaid keys with it, the Worker encrypts each day's accounts
// with it, and the API and its storage in between only ever hold ciphertext. Symmetric only, so
// post-quantum safe like the vault. Each document has its own subkey, bound to its name.

import { decryptDoc, type EncryptedDoc, encryptDoc, importDek } from "../crypto/aead";
import { b64u, fromB64u, randomBytes, utf8 } from "../crypto/encoding";
import type { PlaidEnv, PlaidSettings } from "../portfolio/plaid";
import type { Account } from "../portfolio/types";

const SCOPE = "lookthrough-daily";
const PREFIX = "daily-";

/** Kept in the vault (data/daily) while daily updates are on. */
export interface DailyDoc {
  v: 1;
  code: string;
  /** When it was turned on. */
  since: string;
  /** Fingerprint of the Plaid keys last sent, so a change is sent again. */
  sent?: string;
}

/** What the Worker needs to read your accounts, and nothing else. */
export interface DailyKeys {
  v: 1;
  env: PlaidEnv;
  clientId: string;
  secret: string;
  /** Decides which date a night's numbers belong to. */
  timeZone: string;
  items: { itemId: string; accessToken: string; institution: string; createdAt: string }[];
}

/** One connection's accounts on one night. */
export interface DailyPart {
  v: 1;
  d: string;
  /** null: it couldn't be read that night. */
  accounts: Account[] | null;
  itemId: string;
}

/** What the API returns: ciphertext, and when the Worker last ran. Never splits a night. */
export interface DailyBox {
  on: boolean;
  status: { at: string; ok: boolean } | null;
  /** id: the date and the connection's number, e.g. "2026-12-22-0". */
  parts: { id: string; doc: EncryptedDoc }[];
  more: boolean;
}

/** One night put together. */
export interface DailyNight {
  d: string;
  accounts: Account[];
  /** Connections with nothing for that night: unreadable, or their run never happened. */
  missing: Set<string>;
}

export const partId = (d: string, n: number) => `${d}-${n}`;

/** Group parts into nights. `items` = the connections in the vault now. */
export function nights(parts: DailyPart[], items: readonly { itemId: string; createdAt: string }[]): DailyNight[] {
  const byDay = new Map<string, DailyPart[]>();
  for (const p of parts) byDay.set(p.d, [...(byDay.get(p.d) ?? []), p]);
  return [...byDay]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([d, ps]) => {
      const read = ps.filter((p) => p.accounts);
      const have = new Set(read.map((p) => p.itemId));
      // One linked later isn't missing: it wasn't there yet.
      const missing = new Set(items.filter((i) => !have.has(i.itemId) && i.createdAt.slice(0, 10) <= d).map((i) => i.itemId));
      return { d, accounts: read.flatMap((p) => p.accounts!), missing };
    });
}

export const newCode = () => PREFIX + b64u(randomBytes(32));

export function codeKey(code: string): Promise<CryptoKey> {
  const s = code.trim();
  let raw: Uint8Array | undefined;
  try {
    if (s.startsWith(PREFIX)) raw = fromB64u(s.slice(PREFIX.length));
  } catch {}
  if (raw?.length !== 32) throw new Error("That code doesn't look right. Copy the whole code, starting with “daily-”.");
  return importDek(raw);
}

export const sealKeys = async (code: string, k: DailyKeys) => encryptDoc(await codeKey(code), SCOPE, "keys", k);
export const openKeys = async (code: string, doc: EncryptedDoc) => decryptDoc<DailyKeys>(await codeKey(code), SCOPE, "keys", doc);
export const sealPart = async (code: string, id: string, p: DailyPart) => encryptDoc(await codeKey(code), SCOPE, `part/${id}`, p);
/** Fails if the server hands back another night's (or connection's) document. */
export const openPart = async (code: string, id: string, doc: EncryptedDoc) =>
  decryptDoc<DailyPart>(await codeKey(code), SCOPE, `part/${id}`, doc);

export const keysFrom = (s: PlaidSettings, timeZone: string): DailyKeys => ({
  v: 1,
  env: s.env,
  clientId: s.clientId,
  secret: s.secret,
  timeZone,
  items: s.items.map(({ itemId, accessToken, institution, createdAt }) => ({ itemId, accessToken, institution, createdAt })),
});

export async function fingerprint(k: DailyKeys): Promise<string> {
  return b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(JSON.stringify(k)))));
}

/** The calendar date at `now` where you are. */
export function dateIn(timeZone: string, now: number): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return new Date(now).toISOString().slice(0, 10);
  }
}
