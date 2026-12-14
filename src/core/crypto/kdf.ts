// Passphrase → key-encryption key, via Argon2id (RFC 9106).
//
// Implementation: hash-wasm (WASM build of optimized C). No JS/WASM Argon2 has an
// independent audit (noble-hashes' Cure53 audit excludes argon2; hash-wasm lists none),
// so kdf.test.ts pins hash-wasm against the reference implementation's published
// vectors and against @noble/hashes, an independent implementation.
// Speed matters for security here: attackers run native code, so a slow JS KDF would
// force weaker parameters. Hence WASM.

import { argon2id } from "hash-wasm";

export type Argon2Params = {
  alg: "argon2id";
  /** Argon2 version; 0x13 = 1.3, the RFC 9106 version. */
  v: 0x13;
  /** Memory in KiB. */
  m: number;
  /** Iterations (time cost). */
  t: number;
  /** Parallelism lanes. Browsers run WASM single-threaded, so 1. */
  p: number;
  /** base64url salt, 16 bytes. */
  salt: string;
};

/** Floors below which we refuse to derive (protects against a tampered vault record lowering the cost). */
export const ARGON2_FLOOR = { m: 19 * 1024, t: 2, p: 1 } as const; // OWASP minimum

/** Defaults for new vaults. Tuned by scripts/bench-argon2.ts (see docs/security.md). */
export const ARGON2_DEFAULT = { m: 64 * 1024, t: 3, p: 1 } as const;

/** Upper bounds so a tampered record can't make the browser allocate absurd memory. */
export const ARGON2_CEILING = { m: 1024 * 1024, t: 20, p: 4 } as const;

export function checkParams(m: number, t: number, p: number): void {
  if (!Number.isInteger(m) || !Number.isInteger(t) || !Number.isInteger(p)) throw new Error("argon2 params must be integers");
  if (m < ARGON2_FLOOR.m || t < ARGON2_FLOOR.t || p < ARGON2_FLOOR.p) throw new Error("argon2 params below the security floor");
  if (m > ARGON2_CEILING.m || t > ARGON2_CEILING.t || p > ARGON2_CEILING.p) throw new Error("argon2 params above the allowed ceiling");
}

/** Passphrases are NFKC-normalized so the same phrase typed on different keyboards derives the same key. */
export function normalizePassphrase(pass: string): string {
  return pass.normalize("NFKC");
}

/** Raw Argon2id. Exported for tests and benchmarks; vault code uses deriveKek(). */
export async function argon2idRaw(
  password: Uint8Array | string,
  salt: Uint8Array,
  m: number,
  t: number,
  p: number,
  dkLen = 32,
): Promise<Uint8Array> {
  return argon2id({ password, salt, memorySize: m, iterations: t, parallelism: p, hashLength: dkLen, outputType: "binary" });
}

/** 32-byte (256-bit) Argon2id output, imported as a non-extractable AES-256-GCM key. */
export async function deriveKek(
  passphrase: string,
  params: Argon2Params,
  salt: Uint8Array,
  opts: { skipFloor?: boolean } = {},
): Promise<CryptoKey> {
  if (params.alg !== "argon2id" || params.v !== 0x13) throw new Error("unsupported KDF");
  if (!opts.skipFloor) checkParams(params.m, params.t, params.p);
  const raw = await argon2idRaw(normalizePassphrase(passphrase), salt, params.m, params.t, params.p, 32);
  try {
    return await crypto.subtle.importKey("raw", new Uint8Array(raw), { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  } finally {
    raw.fill(0);
  }
}
