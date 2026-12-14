import { describe, expect, test } from "bun:test";
import { scanRepo, scanText } from "./check-crypto-ban";

describe("post-quantum crypto ban", () => {
  test("repo is clean", () => {
    expect(scanRepo()).toEqual([]);
  });

  test("catches classical public-key encryption and key agreement", () => {
    const bad = [
      `crypto.subtle.generateKey({ name: "RSA-OAEP", modulusLength: 4096 }, true, ["encrypt"])`,
      `crypto.subtle.deriveKey({ name: "ECDH", public: pub }, priv, aes, false, ["encrypt"])`,
      `crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"])`,
      `import nacl from "tweetnacl"; nacl.box(m, n, pk, sk)`,
      `import { x25519 } from "@noble/curves/ed25519"`,
      `import * as openpgp from "openpgp"`,
    ];
    for (const line of bad) expect(scanText("x.ts", line).length).toBeGreaterThan(0);
  });

  test("allows a marked X25519+ML-KEM hybrid, but not an unmarked or KEM-less one", () => {
    const hybrid = `import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";\nconst ss = x25519.getSharedSecret(a, b); // pq-hybrid-ok`;
    expect(scanText("h.ts", hybrid)).toEqual([]);
    expect(scanText("h.ts", "const ss = x25519.getSharedSecret(a, b); // pq-hybrid-ok").length).toBe(1);
    expect(scanText("h.ts", `import { ml_kem768 } from "x";\nconst ss = x25519.getSharedSecret(a, b);`).length).toBe(1);
  });

  test("symmetric primitives pass", () => {
    expect(scanText("ok.ts", `crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, pt); deriveKey({ name: "HKDF" })`)).toEqual([]);
  });
});
