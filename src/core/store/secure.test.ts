import { describe, expect, test } from "bun:test";
import { MemoryStore } from "./memory";
import { copyVault, initVault, recover, unlock } from "./secure";
import { parsePath, VaultExistsError } from "./types";

const FAST = { argon2: { m: 1024, t: 1, p: 1 }, skipFloor: true } as const;
const PASS = "orchid-lantern-gravel-mosaic-thimble-arcade";
const profile = { birthYear: 1990, state: "OH", household: "single", employer: "Acme Widgets" };

describe("SecureStore", () => {
  test("write → read round-trips, and the backend holds only ciphertext", async () => {
    const store = new MemoryStore();
    const { secure } = await initVault(store, PASS, FAST);
    await secure.write("data/profile", profile);
    expect(await secure.read("data/profile")).toEqual(profile);
    const raw = JSON.stringify({ vault: store.vault, docs: [...store.docs] });
    for (const s of ["Acme Widgets", "1990", '"OH"', PASS]) expect(raw).not.toContain(s);
  });

  test("unlock with passphrase in a fresh session reads earlier data", async () => {
    const store = new MemoryStore();
    const { secure } = await initVault(store, PASS, FAST);
    await secure.write("snapshots/2026-12-14", { net: 1 });
    const again = await unlock(store, PASS, { skipFloor: true });
    expect(await again.read("snapshots/2026-12-14")).toEqual({ net: 1 });
    expect(await again.list("snapshots")).toEqual(["2026-12-14"]);
  });

  test("a second initVault refuses to replace existing keys", async () => {
    const store = new MemoryStore();
    await initVault(store, PASS, FAST);
    await expect(initVault(store, "another-long-passphrase", FAST)).rejects.toBeInstanceOf(VaultExistsError);
  });

  test("recover: recovery key + new passphrase; old passphrase stops working; data intact", async () => {
    const store = new MemoryStore();
    const { secure, recoveryKey } = await initVault(store, PASS, FAST);
    await secure.write("data/profile", profile);
    await recover(store, recoveryKey, "brand-new-passphrase-here", FAST);
    await expect(unlock(store, PASS, { skipFloor: true })).rejects.toThrow(/wrong passphrase/);
    const s = await unlock(store, "brand-new-passphrase-here", { skipFloor: true });
    expect(await s.read("data/profile")).toEqual(profile);
  });

  test("copyVault moves guest data to an account without decrypting", async () => {
    const guest = new MemoryStore();
    const { secure } = await initVault(guest, PASS, FAST);
    await secure.write("data/profile", profile);
    await secure.write("snapshots/2026-12-13", { net: 1 });
    const account = new MemoryStore();
    expect(await copyVault(guest, account)).toBe(2);
    const s = await unlock(account, PASS, { skipFloor: true });
    expect(await s.read("data/profile")).toEqual(profile);
    expect(await s.read("snapshots/2026-12-13")).toEqual({ net: 1 });
  });

  test("a doc copied to a different path fails to open", async () => {
    const store = new MemoryStore();
    const { secure } = await initVault(store, PASS, FAST);
    await secure.write("data/profile", profile);
    store.docs.set("data/settings", store.docs.get("data/profile")!);
    await expect(secure.read("data/settings")).rejects.toThrow(/authentication/);
  });

  test("paths are validated", () => {
    expect(parsePath("data/profile")).toEqual({ collection: "data", id: "profile" });
    for (const bad of ["profile", "users/x", "data/", "data/a/b", "data/../vault", "secrets/x"]) expect(() => parsePath(bad)).toThrow();
  });
});
