// Calls to our API Worker. The Plaid relay forwards each request to Plaid and stores nothing;
// the price proxy only ever sees ticker symbols (shared, cached, public data).

import type { EncryptedDoc } from "../core/crypto/aead";
import type { DailyBox } from "../core/daily/daily";
import type { FundsDoc } from "../core/lookthrough/funds";
import { PlaidApiError, type PlaidSettings } from "../core/portfolio/plaid";
import type { PriceBook } from "../core/portfolio/types";
import { auth, usingEmulators } from "./firebase";

export const API_ORIGIN: string = import.meta.env.VITE_API_ORIGIN || (usingEmulators ? "http://127.0.0.1:8787" : "");

/** The hosted API only answers allowed accounts: send the Google sign-in's ID token. */
async function authHeader(): Promise<Record<string, string>> {
  const token = await auth.currentUser?.getIdToken().catch(() => undefined);
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function post<T>(path: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(API_ORIGIN + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await authHeader()) },
      body: JSON.stringify(body),
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
  } catch {
    throw new PlaidApiError(0, "NETWORK", "Couldn't reach the sync service. Check your connection and try again.");
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const code = String(json.error_code ?? json.error ?? res.status);
    const msg = String(json.display_message ?? json.error_message ?? json.error ?? `Request failed (${res.status})`);
    throw new PlaidApiError(res.status, code, msg);
  }
  return json as T;
}

/** One relay call with the user's own Plaid keys (kept in the vault, sent only to the relay). */
export function plaidCall(settings: Pick<PlaidSettings, "env" | "clientId" | "secret">) {
  return <T>(op: string, body: Record<string, unknown>) =>
    post<T>(`/plaid/${op}`, { env: settings.env, client_id: settings.clientId, secret: settings.secret, ...body });
}

export async function fetchPrices(symbols: string[]): Promise<{ prices: PriceBook; missing: string[] }> {
  const out: PriceBook = {};
  const missing: string[] = [];
  const unique = [...new Set(symbols)].sort();
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const res = await fetch(`${API_ORIGIN}/prices?symbols=${chunk.map(encodeURIComponent).join(",")}`, {
      headers: await authHeader(),
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    if (!res.ok) throw new Error(`Price service error (${res.status})`);
    const json = (await res.json()) as { prices: PriceBook; missing: string[] };
    Object.assign(out, json.prices);
    missing.push(...json.missing);
  }
  return { prices: out, missing };
}

/** A year of daily closes per symbol (public data; only the symbols are sent). */
export async function fetchHistory(symbols: string[]): Promise<Record<string, [string, number][]>> {
  const out: Record<string, [string, number][]> = {};
  const unique = [...new Set(symbols)].sort();
  for (let i = 0; i < unique.length; i += 60) {
    const chunk = unique.slice(i, i + 60);
    const res = await fetch(`${API_ORIGIN}/history?symbols=${chunk.map(encodeURIComponent).join(",")}`, {
      headers: await authHeader(),
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    if (!res.ok) throw new Error(`Price history error (${res.status})`);
    Object.assign(out, ((await res.json()) as { history: Record<string, [string, number][]> }).history);
  }
  return out;
}

/** Fund look-through data. A hosted site keeps it behind the API's sign-in check (a list of
 *  funds can say what its owner holds); locally it's a static file next to the app. */
export async function fetchFunds(): Promise<FundsDoc | null> {
  const hosted = !usingEmulators && API_ORIGIN;
  const res = hosted
    ? await fetch(`${API_ORIGIN}/funds`, { headers: await authHeader(), credentials: "omit", referrerPolicy: "no-referrer" })
    : await fetch("/funds/index.json");
  if (!res.ok) return null;
  const doc = (await res.json()) as FundsDoc;
  return doc?.v === 1 ? doc : null;
}

/** Daily updates (see core/daily): only ciphertext goes either way. */
export const dailyApi = {
  async box(): Promise<DailyBox> {
    const res = await fetch(`${API_ORIGIN}/daily`, { headers: await authHeader(), credentials: "omit", referrerPolicy: "no-referrer" });
    if (!res.ok) throw new Error(res.status === 404 ? "Daily updates aren't set up on this site." : `Daily updates error (${res.status})`);
    return (await res.json()) as DailyBox;
  },
  sendKeys: (doc: EncryptedDoc) => post("/daily/keys", doc),
  clear: (ids: string[]) => post("/daily/clear", { ids }),
  off: () => post("/daily/off", {}),
};
/** Daily updates need an account the server knows: not guest mode. */
export const canDaily = () => usingEmulators || !!auth.currentUser;
