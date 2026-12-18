// SEC EDGAR client for the fund look-through pipeline: throttled (< 10 requests/second, as
// the SEC asks) and cached on disk under pipeline/funds/raw/ (gitignored).
//
// The SEC refuses requests without a contact in the User-Agent. Set it yourself in
// .env.local (never committed):  SEC_USER_AGENT="lookthrough personal research <you@example.com>"

import { mkdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";

export const RAW = join(import.meta.dir, "raw");
const UA = process.env.SEC_USER_AGENT;
const MIN_INTERVAL_MS = 125;
let last = 0;

export function requireUserAgent() {
  if (!UA?.includes("@")) {
    console.error('Set SEC_USER_AGENT in .env.local first, e.g. SEC_USER_AGENT="lookthrough personal research <you@example.com>"');
    process.exit(1);
  }
}

async function throttle() {
  const wait = last + MIN_INTERVAL_MS - Date.now();
  if (wait > 0) await Bun.sleep(wait);
  last = Date.now();
}

export async function get(url: string, headers: Record<string, string> = {}): Promise<string> {
  return (await request(url, headers)).text();
}

/** A binary file (the zipped data sets). */
export async function getBytes(url: string): Promise<ArrayBuffer> {
  return (await request(url)).arrayBuffer();
}

async function request(url: string, headers: Record<string, string> = {}): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    await throttle();
    // A byte range applies to the compressed stream, so ask for it uncompressed.
    const encoding = headers.Range ? "identity" : "gzip, deflate";
    const r = await fetch(url, { headers: { "User-Agent": UA!, "Accept-Encoding": encoding, ...headers } });
    if (r.ok || r.status === 206) return r;
    if ((r.status === 429 || r.status >= 500) && attempt < 4) {
      await Bun.sleep(1000 * 2 ** attempt);
      continue;
    }
    throw new Error(`${r.status} ${url}`);
  }
}

/** Fetch through a disk cache that's good for maxAgeDays. */
export async function cached(name: string, url: string, maxAgeDays: number): Promise<string> {
  const path = join(RAW, name);
  try {
    const s = await stat(path);
    if (Date.now() - s.mtimeMs < maxAgeDays * 86_400_000) return Bun.file(path).text();
  } catch {}
  const text = await get(url);
  await mkdir(dirname(path), { recursive: true });
  await Bun.write(path, text);
  return text;
}

/** The first `bytes` characters of a response, without downloading the rest. */
export async function head(url: string, bytes: number): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    await throttle();
    const r = await fetch(url, { headers: { "User-Agent": UA!, "Accept-Encoding": "gzip, deflate" } });
    if (r.ok && r.body) {
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let text = "";
      while (text.length < bytes) {
        const { done, value } = await reader.read();
        if (done) break;
        text += dec.decode(value, { stream: true });
      }
      await reader.cancel().catch(() => {});
      return text;
    }
    if ((r.status === 429 || r.status >= 500) && attempt < 4) {
      await Bun.sleep(1000 * 2 ** attempt);
      continue;
    }
    throw new Error(`${r.status} ${url}`);
  }
}
