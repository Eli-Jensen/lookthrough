// The vault: one random 256-bit data key (DEK) per user, wrapped (AES-256-GCM) twice:
//   - by a key derived from the passphrase with Argon2id
//   - by a key derived from the 256-bit recovery key with HKDF-SHA-256
// The VaultRecord is safe to store server-side: it holds only salts, params and ciphertext.
// Everything is symmetric → post-quantum safe. See docs/security.md.

import { DOC_ALG, decryptDoc, type EncryptedDoc, encryptDoc, importDek } from "./aead";
import { b64u, fromB64u, randomBytes, utf8 } from "./encoding";
import { ARGON2_DEFAULT, type Argon2Params, checkParams, deriveKek } from "./kdf";
import { formatRecoveryKey, newRecoveryKeyBytes, parseRecoveryKey } from "./recovery";

export const VAULT_VERSION = 1 as const;

type Wrap = { alg: typeof DOC_ALG; iv: string; ct: string };

export type VaultRecord = {
  v: typeof VAULT_VERSION;
  /** Random id bound into every AAD, so docs and wraps can't be moved between vaults. */
  vaultId: string;
  kdf: Argon2Params;
  wraps: {
    passphrase: Wrap;
    recovery: Wrap & { kdf: "HKDF-SHA256"; salt: string };
  };
  createdAt: string;
};

/** An unlocked vault, held in memory only. */
export type VaultSession = {
  vaultId: string;
  /** Non-extractable HKDF key: encrypt/decrypt documents with it. */
  dekKey: CryptoKey;
  /** Raw DEK, kept only so the passphrase/recovery key can be re-wrapped while unlocked. */
  dek: Uint8Array;
};

const wrapAad = (vaultId: string, kind: "passphrase" | "recovery") => utf8(`lookthrough/wrap/v1\u0000${kind}\u0000${vaultId}`);

async function wrap(kek: CryptoKey, dek: Uint8Array, aad: Uint8Array<ArrayBuffer>): Promise<Wrap> {
  const iv = randomBytes(12);
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad, tagLength: 128 }, kek, new Uint8Array(dek)),
  );
  return { alg: DOC_ALG, iv: b64u(iv), ct: b64u(ct) };
}

async function unwrap(kek: CryptoKey, w: Wrap, aad: Uint8Array<ArrayBuffer>, what: string): Promise<Uint8Array> {
  if (w.alg !== DOC_ALG) throw new Error("unsupported wrap algorithm");
  try {
    const dek = new Uint8Array(
      await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64u(w.iv), additionalData: aad, tagLength: 128 }, kek, fromB64u(w.ct)),
    );
    if (dek.length !== 32) throw new Error("bad DEK length");
    return dek;
  } catch {
    throw new Error(`wrong ${what}`);
  }
}

async function recoveryKek(recovery: Uint8Array, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", new Uint8Array(recovery), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt, info: utf8("lookthrough/recovery-kek/v1") },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function session(vaultId: string, dek: Uint8Array): Promise<VaultSession> {
  return { vaultId, dek, dekKey: await importDek(dek) };
}

export type CreateVaultOptions = { argon2?: { m: number; t: number; p: number } /** tests only */; skipFloor?: boolean };

/** Make a new vault. Returns the record to store, the unlocked session, and the recovery key to show ONCE. */
export async function createVault(passphrase: string, opts: CreateVaultOptions = {}) {
  const { m, t, p } = opts.argon2 ?? ARGON2_DEFAULT;
  if (!opts.skipFloor) checkParams(m, t, p);
  const vaultId = b64u(randomBytes(16));
  const kdfSalt = randomBytes(16);
  const kdf: Argon2Params = { alg: "argon2id", v: 0x13, m, t, p, salt: b64u(kdfSalt) };

  const dek = randomBytes(32);
  const passKek = await deriveKek(passphrase, kdf, kdfSalt, { skipFloor: opts.skipFloor });

  const recovery = newRecoveryKeyBytes();
  const recSalt = randomBytes(32);
  const recKek = await recoveryKek(recovery, recSalt);

  const record: VaultRecord = {
    v: VAULT_VERSION,
    vaultId,
    kdf,
    wraps: {
      passphrase: await wrap(passKek, dek, wrapAad(vaultId, "passphrase")),
      recovery: { ...(await wrap(recKek, dek, wrapAad(vaultId, "recovery"))), kdf: "HKDF-SHA256", salt: b64u(recSalt) },
    },
    createdAt: new Date().toISOString(),
  };
  const recoveryKey = await formatRecoveryKey(recovery);
  recovery.fill(0);
  return { record, session: await session(vaultId, dek), recoveryKey };
}

function checkRecord(r: VaultRecord): void {
  if (r.v !== VAULT_VERSION) throw new Error("unsupported vault version");
}

export async function unlockWithPassphrase(r: VaultRecord, passphrase: string, opts: { skipFloor?: boolean } = {}): Promise<VaultSession> {
  checkRecord(r);
  const kek = await deriveKek(passphrase, r.kdf, fromB64u(r.kdf.salt), opts);
  return session(r.vaultId, await unwrap(kek, r.wraps.passphrase, wrapAad(r.vaultId, "passphrase"), "passphrase"));
}

export async function unlockWithRecoveryKey(r: VaultRecord, recoveryKey: string): Promise<VaultSession> {
  checkRecord(r);
  const rec = await parseRecoveryKey(recoveryKey);
  const kek = await recoveryKek(rec, fromB64u(r.wraps.recovery.salt));
  rec.fill(0);
  return session(r.vaultId, await unwrap(kek, r.wraps.recovery, wrapAad(r.vaultId, "recovery"), "recovery key"));
}

/** New passphrase (e.g. after recovering). Fresh salt; data and recovery key unchanged. */
export async function changePassphrase(
  r: VaultRecord,
  s: VaultSession,
  newPassphrase: string,
  opts: CreateVaultOptions = {},
): Promise<VaultRecord> {
  const { m, t, p } = opts.argon2 ?? ARGON2_DEFAULT;
  if (!opts.skipFloor) checkParams(m, t, p);
  const salt = randomBytes(16);
  const kdf: Argon2Params = { alg: "argon2id", v: 0x13, m, t, p, salt: b64u(salt) };
  const kek = await deriveKek(newPassphrase, kdf, salt, { skipFloor: opts.skipFloor });
  return { ...r, kdf, wraps: { ...r.wraps, passphrase: await wrap(kek, s.dek, wrapAad(r.vaultId, "passphrase")) } };
}

/** New recovery key (old one stops working). Returns the record and the new key to show ONCE. */
export async function rotateRecoveryKey(r: VaultRecord, s: VaultSession) {
  const recovery = newRecoveryKeyBytes();
  const salt = randomBytes(32);
  const kek = await recoveryKek(recovery, salt);
  const record: VaultRecord = {
    ...r,
    wraps: { ...r.wraps, recovery: { ...(await wrap(kek, s.dek, wrapAad(r.vaultId, "recovery"))), kdf: "HKDF-SHA256", salt: b64u(salt) } },
  };
  const recoveryKey = await formatRecoveryKey(recovery);
  recovery.fill(0);
  return { record, recoveryKey };
}

export const seal = (s: VaultSession, path: string, value: unknown): Promise<EncryptedDoc> => encryptDoc(s.dekKey, s.vaultId, path, value);
export const open = <T>(s: VaultSession, path: string, doc: EncryptedDoc): Promise<T> => decryptDoc<T>(s.dekKey, s.vaultId, path, doc);
