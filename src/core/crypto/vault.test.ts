import { describe, expect, test } from "bun:test";
import { DOC_ALG, DOC_KDF } from "./aead";
import { b64u, fromB64u, fromCrockford, toCrockford } from "./encoding";
import { parseRecoveryKey } from "./recovery";
import {
  changePassphrase,
  createVault,
  open,
  rotateRecoveryKey,
  seal,
  unlockWithPassphrase,
  unlockWithRecoveryKey,
  type VaultRecord,
} from "./vault";

// Cheap KDF params so tests are fast; production params are enforced by checkParams (kdf.test.ts).
const FAST = { argon2: { m: 1024, t: 1, p: 1 }, skipFloor: true } as const;
const PASS = "tumble-orbit-velvet-cactus-ember-quiet";

const sample = { accounts: [{ name: "Fidelity Brokerage", holdings: [{ ticker: "SHLD", qty: 120, value: 7311.6 }] }], cash: 15234.12 };

describe("vault round-trip", () => {
  test("create → seal → unlock with passphrase → open", async () => {
    const { record, session } = await createVault(PASS, FAST);
    const doc = await seal(session, "users/u1/holdings/current", sample);
    const s2 = await unlockWithPassphrase(record, PASS, { skipFloor: true });
    expect(await open(s2, "users/u1/holdings/current", doc)).toEqual(sample);
  });

  test("wrong passphrase fails", async () => {
    const { record } = await createVault(PASS, FAST);
    await expect(unlockWithPassphrase(record, `${PASS}x`, { skipFloor: true })).rejects.toThrow(/wrong passphrase/);
  });

  test("recovery key unlocks, and tolerates lowercase, spaces and O/0 I/1 confusion", async () => {
    const { record, session, recoveryKey } = await createVault(PASS, FAST);
    const doc = await seal(session, "p", sample);
    const sloppy = recoveryKey.toLowerCase().replace(/-/g, " ").replace(/0/g, "o").replace(/1/g, "l");
    const s2 = await unlockWithRecoveryKey(record, sloppy);
    expect(await open(s2, "p", doc)).toEqual(sample);
  });

  test("recovery key typo is caught by the checksum", async () => {
    const { recoveryKey } = await createVault(PASS, FAST);
    const chars = recoveryKey.split("");
    const i = chars.findIndex((c) => c !== "-");
    chars[i] = chars[i] === "A" ? "B" : "A";
    await expect(parseRecoveryKey(chars.join(""))).rejects.toThrow(/typo|wrong length/);
  });

  test("changePassphrase: new works, old fails, data still opens", async () => {
    const { record, session } = await createVault(PASS, FAST);
    const doc = await seal(session, "p", sample);
    const r2 = await changePassphrase(record, session, "new-passphrase-is-also-long", FAST);
    await expect(unlockWithPassphrase(r2, PASS, { skipFloor: true })).rejects.toThrow();
    const s2 = await unlockWithPassphrase(r2, "new-passphrase-is-also-long", { skipFloor: true });
    expect(await open(s2, "p", doc)).toEqual(sample);
    expect(r2.kdf.salt).not.toBe(record.kdf.salt);
  });

  test("rotateRecoveryKey: old recovery key stops working", async () => {
    const { record, session, recoveryKey } = await createVault(PASS, FAST);
    const { record: r2, recoveryKey: k2 } = await rotateRecoveryKey(record, session);
    await expect(unlockWithRecoveryKey(r2, recoveryKey)).rejects.toThrow(/wrong recovery key/);
    await unlockWithRecoveryKey(r2, k2);
  });
});

describe("tamper resistance", () => {
  test("flipped ciphertext bit is rejected", async () => {
    const { session } = await createVault(PASS, FAST);
    const doc = await seal(session, "p", sample);
    const ct = fromB64u(doc.ct);
    ct[5] ^= 1;
    await expect(open(session, "p", { ...doc, ct: b64u(ct) })).rejects.toThrow(/authentication/);
  });

  test("a doc copied to another path is rejected (path bound via subkey + AAD)", async () => {
    const { session } = await createVault(PASS, FAST);
    const doc = await seal(session, "users/u1/snapshots/2026-12-01", sample);
    await expect(open(session, "users/u1/snapshots/2026-12-02", doc)).rejects.toThrow(/authentication/);
  });

  test("a doc moved to another vault is rejected even with the same passphrase", async () => {
    const a = await createVault(PASS, FAST);
    const b = await createVault(PASS, FAST);
    const doc = await seal(a.session, "p", sample);
    await expect(open(b.session, "p", doc)).rejects.toThrow(/authentication/);
  });

  test("relabeled algorithm header is refused", async () => {
    const { session } = await createVault(PASS, FAST);
    const doc = await seal(session, "p", sample);
    // biome-ignore lint/suspicious/noExplicitAny: deliberately malformed
    await expect(open(session, "p", { ...doc, alg: "A128GCM" as any })).rejects.toThrow(/unsupported/);
  });

  test("swapping the recovery wrap into the passphrase slot fails (wraps bound by AAD)", async () => {
    const { record } = await createVault(PASS, FAST);
    const swapped: VaultRecord = { ...record, wraps: { ...record.wraps, passphrase: { ...record.wraps.recovery } } };
    await expect(unlockWithPassphrase(swapped, PASS, { skipFloor: true })).rejects.toThrow(/wrong passphrase/);
  });

  test("a record tampered to weak KDF params is refused without skipFloor", async () => {
    const { record } = await createVault(PASS, FAST);
    await expect(unlockWithPassphrase(record, PASS)).rejects.toThrow(/floor/);
  });
});

describe("format guarantees (post-quantum: symmetric only, 256-bit keys)", () => {
  test("every stored blob declares AES-256-GCM, HKDF-SHA-256 and a 96-bit IV", async () => {
    const { record, session } = await createVault(PASS, FAST);
    const doc = await seal(session, "p", sample);
    expect(doc.alg).toBe(DOC_ALG);
    expect(DOC_ALG).toBe("A256GCM");
    expect(doc.kdf).toBe(DOC_KDF);
    expect(fromB64u(doc.iv).length).toBe(12);
    expect(record.wraps.passphrase.alg).toBe("A256GCM");
    expect(record.wraps.recovery.alg).toBe("A256GCM");
    expect(record.kdf.alg).toBe("argon2id");
    // wrapped DEK = 32-byte key + 16-byte tag
    expect(fromB64u(record.wraps.passphrase.ct).length).toBe(48);
  });

  test("stored record and docs contain no plaintext", async () => {
    const { record, session } = await createVault(PASS, FAST);
    const doc = await seal(session, "p", sample);
    const stored = JSON.stringify({ record, doc });
    for (const needle of ["SHLD", "Fidelity", "7311", "15234", PASS]) expect(stored).not.toContain(needle);
  });

  test("two seals of the same value differ (random IV)", async () => {
    const { session } = await createVault(PASS, FAST);
    const a = await seal(session, "p", sample);
    const b = await seal(session, "p", sample);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ct).not.toBe(b.ct);
  });

  test("recovery key encodes 256 bits", async () => {
    const { recoveryKey } = await createVault(PASS, FAST);
    expect(recoveryKey.replace(/-/g, "")).toHaveLength(56);
    expect((await parseRecoveryKey(recoveryKey)).length).toBe(32);
  });
});

describe("encoding", () => {
  test("base64url and Crockford round-trip", () => {
    for (let n = 0; n < 40; n++) {
      const b = crypto.getRandomValues(new Uint8Array(n));
      expect(fromB64u(b64u(b))).toEqual(b);
      if (n > 0) expect(fromCrockford(toCrockford(b), n)).toEqual(b);
    }
  });
});
