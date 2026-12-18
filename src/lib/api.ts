// Calls to our API Worker. The Plaid relay forwards each request to Plaid and stores nothing;
// the price proxy only ever sees ticker symbols (shared, cached, public data).

import { PlaidApiError, type PlaidSettings } from "../core/portfolio/plaid";
import type { PriceBook } from "../core/portfolio/types";
import { usingEmulators } from "./firebase";

export const API_ORIGIN: string = import.meta.env.VITE_API_ORIGIN || (usingEmulators ? "http://127.0.0.1:8787" : "");

async function post<T>(path: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(API_ORIGIN + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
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
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    if (!res.ok) throw new Error(`Price history error (${res.status})`);
    Object.assign(out, ((await res.json()) as { history: Record<string, [string, number][]> }).history);
  }
  return out;
}
