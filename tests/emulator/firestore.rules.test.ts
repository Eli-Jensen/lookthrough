// Runs against the Firestore + Auth emulators:  bun run test:emulator
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { deleteApp, initializeApp } from "firebase/app";
import { connectAuthEmulator, GoogleAuthProvider, getAuth, signInWithCredential } from "firebase/auth";
import { connectFirestoreEmulator, getFirestore, terminate } from "firebase/firestore/lite";
import { createVault, seal } from "../../src/core/crypto/vault";
import { initVault, unlock } from "../../src/core/store/secure";
import { FirestoreStore } from "../../src/store/firestore";

const PROJECT = "demo-lookthrough";
const FAST = { argon2: { m: 19456, t: 2, p: 1 } }; // the rules' floor, so records are valid
const PASS = "cobalt-meadow-parsnip-violin-quarry-saddle";

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT,
    firestore: { rules: readFileSync("firestore.rules", "utf8"), host: "127.0.0.1", port: 8080 },
  });
});
afterAll(async () => env.cleanup());
const openToEveryone = () =>
  env.withSecurityRulesDisabled(async (c) => {
    await c.firestore().doc("config/access").set({ everyone: true });
  });
beforeEach(async () => {
  await env.clearFirestore();
  await openToEveryone(); // the access list has its own tests below
});

const alice = () => env.authenticatedContext("alice").firestore();
const bob = () => env.authenticatedContext("bob").firestore();
const anon = () => env.unauthenticatedContext().firestore();

async function sampleDoc() {
  const { session } = await createVault(PASS, FAST);
  return seal(session, "data/profile", { secret: "plaintext that must never be stored" });
}

describe("ownership", () => {
  test("owner can write and read their encrypted doc", async () => {
    const d = await sampleDoc();
    await assertSucceeds(alice().doc("users/alice/data/profile").set(d));
    await assertSucceeds(alice().doc("users/alice/data/profile").get());
  });
  test("another user can't read, write, list or delete it", async () => {
    const d = await sampleDoc();
    await env.withSecurityRulesDisabled(async (c) => c.firestore().doc("users/alice/data/profile").set(d));
    await assertFails(bob().doc("users/alice/data/profile").get());
    await assertFails(bob().doc("users/alice/data/profile").set(d));
    await assertFails(bob().collection("users/alice/data").get());
    await assertFails(bob().doc("users/alice/data/profile").delete());
  });
  test("signed-out visitors get nothing", async () => {
    await assertFails(anon().doc("users/alice/data/profile").get());
    await assertFails(anon().doc("users/alice/meta/vault").get());
  });
  test("no other collections or top-level paths", async () => {
    const d = await sampleDoc();
    await assertFails(alice().doc("users/alice/secrets/x").set(d));
    await assertFails(alice().doc("crowd/x").set(d));
    await assertFails(alice().doc("users/alice").set({ name: "Alice" }));
  });
});

describe("access list (config/access, set by the owner in the Firebase console)", () => {
  const as = (uid: string, email: string, verified = true) =>
    env.authenticatedContext(uid, { email, email_verified: verified }).firestore();
  const setAccess = (data: Record<string, unknown> | null) =>
    env.withSecurityRulesDisabled(async (c) => {
      const ref = c.firestore().doc("config/access");
      await (data ? ref.set(data) : ref.delete());
    });

  test("no access document: nobody gets in (fail-closed)", async () => {
    await setAccess(null);
    const d = await sampleDoc();
    await assertFails(as("alice", "alice@example.com").doc("users/alice/data/profile").set(d));
    await assertFails(as("alice", "alice@example.com").doc("users/alice/meta/vault").get());
  });
  test("only listed, verified emails get in", async () => {
    await setAccess({ emails: ["alice@example.com"] });
    const d = await sampleDoc();
    await assertSucceeds(as("alice", "alice@example.com").doc("users/alice/data/profile").set(d));
    await assertSucceeds(as("alice", "alice@example.com").doc("users/alice/data/profile").get());
    await assertFails(as("bob", "bob@example.com").doc("users/bob/data/profile").set(d));
    await assertFails(as("bob", "bob@example.com").doc("users/bob/meta/vault").get());
    await assertFails(as("mallory", "alice@example.com", false).doc("users/mallory/data/profile").set(d));
  });
  test("clients can't read or change the access list", async () => {
    await setAccess({ emails: ["alice@example.com"] });
    const alice = as("alice", "alice@example.com");
    await assertFails(alice.doc("config/access").get());
    await assertFails(alice.doc("config/access").set({ everyone: true }));
    await assertFails(anon().doc("config/access").get());
  });
});

describe("shape: only ciphertext gets in", () => {
  test("plaintext fields are rejected", async () => {
    const d = await sampleDoc();
    await assertFails(
      alice()
        .doc("users/alice/data/profile")
        .set({ ...d, netWorth: 123456 }),
    );
    await assertFails(alice().doc("users/alice/data/profile").set({ netWorth: 123456 }));
  });
  test("wrong algorithm label, bad IV or non-base64 ciphertext is rejected", async () => {
    const d = await sampleDoc();
    await assertFails(
      alice()
        .doc("users/alice/data/profile")
        .set({ ...d, alg: "A128GCM" }),
    );
    await assertFails(
      alice()
        .doc("users/alice/data/profile")
        .set({ ...d, iv: "short" }),
    );
    await assertFails(
      alice()
        .doc("users/alice/data/profile")
        .set({ ...d, ct: "not base64 at all!" }),
    );
  });
  test("bad document ids are rejected", async () => {
    const d = await sampleDoc();
    await assertFails(
      alice()
        .doc(`users/alice/data/${"x".repeat(65)}`)
        .set(d),
    );
  });
  test("oversized ciphertext is rejected", async () => {
    const d = await sampleDoc();
    await assertFails(
      alice()
        .doc("users/alice/data/big")
        .set({ ...d, ct: "A".repeat(700_001) }),
    );
  });
});

describe("vault record", () => {
  test("valid record can be created, and its vaultId can't be swapped", async () => {
    const a = await createVault(PASS, FAST);
    const b = await createVault(PASS, FAST);
    await assertSucceeds(alice().doc("users/alice/meta/vault").set(a.record));
    await assertFails(alice().doc("users/alice/meta/vault").set(b.record));
  });
  test("weak KDF params are rejected (tampered or buggy client)", async () => {
    const a = await createVault(PASS, FAST);
    await assertFails(
      alice()
        .doc("users/alice/meta/vault")
        .set({ ...a.record, kdf: { ...a.record.kdf, m: 1024 } }),
    );
    await assertFails(
      alice()
        .doc("users/alice/meta/vault")
        .set({ ...a.record, kdf: { ...a.record.kdf, t: 1 } }),
    );
  });
  test("extra plaintext fields on the vault are rejected", async () => {
    const a = await createVault(PASS, FAST);
    await assertFails(
      alice()
        .doc("users/alice/meta/vault")
        .set({ ...a.record, email: "alice@example.com" }),
    );
  });
});

describe("FirestoreStore end to end (real SDK, Auth emulator sign-in)", () => {
  test("create vault, write, unlock again, read; server holds only ciphertext", async () => {
    const app = initializeApp({ projectId: PROJECT, apiKey: "demo-key", authDomain: `${PROJECT}.firebaseapp.com` }, "e2e");
    const auth = getAuth(app);
    connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    const db = getFirestore(app);
    connectFirestoreEmulator(db, "127.0.0.1", 8080);
    const cred = await signInWithCredential(
      auth,
      GoogleAuthProvider.credential(JSON.stringify({ sub: "carol-sub", email: "carol@example.com" })),
    );
    const uid = cred.user.uid;

    const store = new FirestoreStore(db, uid);
    const { secure } = await initVault(store, PASS, FAST);
    await secure.write("data/profile", { employer: "Acme Widgets", birthYear: 1990 });
    await secure.write("snapshots/2026-12-14", { net: 123456.78 });
    // (bun's expect().rejects never settles on this Firestore promise, so catch it by hand)
    let dupErr = "";
    try {
      await initVault(store, PASS, FAST);
    } catch (e) {
      dupErr = (e as Error).message;
    }
    expect(dupErr).toMatch(/already exists/);

    const again = await unlock(store, PASS);
    expect(await again.read("data/profile")).toEqual({ employer: "Acme Widgets", birthYear: 1990 });
    expect(await again.list("snapshots")).toEqual(["2026-12-14"]);

    // Read everything back with rules disabled (like a curious admin) and look for plaintext.
    let raw = "";
    await env.withSecurityRulesDisabled(async (c) => {
      const fs = c.firestore();
      raw += JSON.stringify((await fs.doc(`users/${uid}/meta/vault`).get()).data());
      for (const coll of ["data", "snapshots"])
        for (const d of (await fs.collection(`users/${uid}/${coll}`).get()).docs) raw += JSON.stringify(d.data());
    });
    expect(raw.length).toBeGreaterThan(200);
    for (const s of ["Acme Widgets", "1990", "123456", "carol", PASS]) expect(raw).not.toContain(s);

    await terminate(db);
    await deleteApp(app);
  });
});
