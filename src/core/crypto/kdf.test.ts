import { describe, expect, test } from "bun:test";
import { argon2id as nobleArgon2id } from "@noble/hashes/argon2.js";
import { argon2id as wasmArgon2id } from "hash-wasm";
import { argon2idRaw, checkParams, normalizePassphrase } from "./kdf";

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const fill = (n: number, v: number) => new Uint8Array(n).fill(v);

describe("Argon2id correctness (no JS/WASM Argon2 is independently audited, so pin it)", () => {
  test("@noble/hashes matches the RFC 9106 §5.3 Argon2id test vector", () => {
    const tag = nobleArgon2id(fill(32, 1), fill(16, 2), { t: 3, m: 32, p: 4, dkLen: 32, key: fill(8, 3), personalization: fill(12, 4) });
    expect(hex(tag)).toBe("0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659");
  });

  test("hash-wasm matches the reference implementation's Argon2id v1.3 vector (t=2, m=64MiB, p=1)", async () => {
    const tag = await argon2idRaw("password", new TextEncoder().encode("somesalt"), 1 << 16, 2, 1, 32);
    expect(hex(tag)).toBe("09316115d5cf24ed5a15a31a3ba326e5cf32edc24702987c02b6566f61913cf7");
  });

  // Two independent implementations must agree across shapes we might use.
  const cases = [
    { m: 1024, t: 1, p: 1, len: 32 },
    { m: 4096, t: 3, p: 1, len: 32 },
    { m: 8192, t: 2, p: 4, len: 32 },
    { m: 2048, t: 4, p: 2, len: 64 },
  ];
  for (const c of cases) {
    test(`hash-wasm == @noble/hashes for m=${c.m} t=${c.t} p=${c.p} len=${c.len}`, async () => {
      const pass = "correct horse battery staple ünïcödé";
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const a = await argon2idRaw(pass, salt, c.m, c.t, c.p, c.len);
      const b = nobleArgon2id(new TextEncoder().encode(pass), salt, { t: c.t, m: c.m, p: c.p, dkLen: c.len });
      expect(hex(a)).toBe(hex(b));
    });
  }

  test("hash-wasm == @noble/hashes with a secret key", async () => {
    const salt = fill(16, 9);
    const key = fill(8, 3);
    const a = await wasmArgon2id({
      password: "pw",
      salt,
      secret: key,
      memorySize: 1024,
      iterations: 2,
      parallelism: 1,
      hashLength: 32,
      outputType: "binary",
    });
    const b = nobleArgon2id(new TextEncoder().encode("pw"), salt, { t: 2, m: 1024, p: 1, dkLen: 32, key });
    expect(hex(a)).toBe(hex(b));
  });
});

describe("parameter guards", () => {
  test("rejects params below the OWASP floor (a tampered vault record can't weaken the KDF)", () => {
    expect(() => checkParams(1024, 3, 1)).toThrow(/floor/);
    expect(() => checkParams(64 * 1024, 1, 1)).toThrow(/floor/);
  });
  test("rejects absurd params (a tampered record can't exhaust memory)", () => {
    expect(() => checkParams(8 * 1024 * 1024, 3, 1)).toThrow(/ceiling/);
  });
  test("accepts defaults", () => {
    expect(() => checkParams(64 * 1024, 3, 1)).not.toThrow();
  });
  test("NFKC-normalizes passphrases", () => {
    // "é" precomposed vs e + combining acute
    expect(normalizePassphrase("café")).toBe(normalizePassphrase("café"));
  });
});
