// Document encryption: AES-256-GCM under a per-document subkey derived from the vault's
// data key (DEK) with HKDF-SHA-256. All symmetric, so post-quantum safe at 256-bit keys
// (Grover → ~128-bit security). See docs/security.md.
//
// Why per-document subkeys: AES-GCM with random 96-bit IVs should stay well under 2^32
// encryptions per key. One subkey per document path keeps every key's count tiny.
// Why AAD: binds the ciphertext to its vault, its document path and its header, so a
// blob copied to another path, vault, or relabeled with another algorithm fails to decrypt.

import { b64u, concat, fromB64u, fromUtf8, randomBytes, utf8 } from "./encoding";

export const DOC_ALG = "A256GCM" as const;
export const DOC_KDF = "HKDF-SHA256" as const;
export const DOC_VERSION = 1 as const;

export type EncryptedDoc = {
  v: typeof DOC_VERSION;
  alg: typeof DOC_ALG;
  kdf: typeof DOC_KDF;
  /** base64url, 12 bytes */
  iv: string;
  /** base64url ciphertext || 16-byte GCM tag */
  ct: string;
};

const HKDF_SALT = utf8("lookthrough/doc-subkey/v1");

/** Import the 32-byte DEK as a non-extractable HKDF base key. */
export function importDek(dek: Uint8Array): Promise<CryptoKey> {
  if (dek.length !== 32) throw new Error("DEK must be 32 bytes");
  return crypto.subtle.importKey("raw", new Uint8Array(dek), "HKDF", false, ["deriveKey"]);
}

function subkey(dekKey: CryptoKey, vaultId: string, path: string): Promise<CryptoKey> {
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: HKDF_SALT, info: utf8(`doc\u0000${vaultId}\u0000${path}`) },
    dekKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

function aad(vaultId: string, path: string): Uint8Array<ArrayBuffer> {
  return concat(utf8(JSON.stringify({ v: DOC_VERSION, alg: DOC_ALG, kdf: DOC_KDF, vaultId, path })));
}

export async function encryptDoc(dekKey: CryptoKey, vaultId: string, path: string, value: unknown): Promise<EncryptedDoc> {
  const iv = randomBytes(12);
  const key = await subkey(dekKey, vaultId, path);
  const pt = utf8(JSON.stringify(value));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad(vaultId, path), tagLength: 128 }, key, pt),
  );
  return { v: DOC_VERSION, alg: DOC_ALG, kdf: DOC_KDF, iv: b64u(iv), ct: b64u(ct) };
}

export async function decryptDoc<T = unknown>(dekKey: CryptoKey, vaultId: string, path: string, doc: EncryptedDoc): Promise<T> {
  if (doc.v !== DOC_VERSION || doc.alg !== DOC_ALG || doc.kdf !== DOC_KDF) throw new Error("unsupported document format");
  const iv = fromB64u(doc.iv);
  if (iv.length !== 12) throw new Error("bad IV");
  const key = await subkey(dekKey, vaultId, path);
  let pt: ArrayBuffer;
  try {
    pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: aad(vaultId, path), tagLength: 128 }, key, fromB64u(doc.ct));
  } catch {
    throw new Error("document failed authentication (wrong key, wrong path, or tampered)");
  }
  return JSON.parse(fromUtf8(new Uint8Array(pt))) as T;
}
