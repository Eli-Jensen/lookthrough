// 256-bit recovery key shown once to the user, e.g.
//   7QW3-K9ZD-...-M4TX   (56 Crockford base32 chars in groups of 4)
// = 52 chars of key (256 bits) + 4 chars of checksum (first 20 bits of SHA-256(key)),
// so typos are caught before we try (and fail) to unwrap.

import { fromCrockford, randomBytes, toCrockford } from "./encoding";

const KEY_BYTES = 32;
const KEY_CHARS = 52; // ceil(256 / 5)
const CHECK_CHARS = 4;

async function checksum(key: Uint8Array): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(key)));
  return toCrockford(h.slice(0, 3)).slice(0, CHECK_CHARS);
}

export function newRecoveryKeyBytes(): Uint8Array<ArrayBuffer> {
  return randomBytes(KEY_BYTES);
}

export async function formatRecoveryKey(key: Uint8Array): Promise<string> {
  if (key.length !== KEY_BYTES) throw new Error("recovery key must be 32 bytes");
  const s = toCrockford(key) + (await checksum(key));
  return s.match(/.{1,4}/g)!.join("-");
}

export async function parseRecoveryKey(input: string): Promise<Uint8Array<ArrayBuffer>> {
  const compact = input.replace(/[\s-]/g, "").toUpperCase();
  if (compact.length !== KEY_CHARS + CHECK_CHARS) throw new Error("recovery key should be 56 characters");
  const key = fromCrockford(compact.slice(0, KEY_CHARS), KEY_BYTES);
  const want = compact.slice(KEY_CHARS).replace(/[IL]/g, "1").replace(/O/g, "0");
  if ((await checksum(key)) !== want) throw new Error("recovery key has a typo (checksum mismatch)");
  return key;
}
