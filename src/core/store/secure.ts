// Vault lifecycle + encrypted reads/writes on top of any DocStore.
// Every value is sealed with the vault before it reaches the store, and the
// document path (e.g. "data/profile") is bound into its AAD.

import type { EncryptedDoc } from "../crypto/aead";
import {
  type CreateVaultOptions,
  changePassphrase,
  createVault,
  open,
  seal,
  unlockWithPassphrase,
  unlockWithRecoveryKey,
  type VaultSession,
} from "../crypto/vault";
import { COLLECTIONS, type Collection, type DocPath, type DocStore } from "./types";

export class SecureStore {
  constructor(
    readonly store: DocStore,
    readonly session: VaultSession,
  ) {}

  async read<T>(path: DocPath): Promise<T | null> {
    const doc = await this.store.get(path);
    return doc ? open<T>(this.session, path, doc) : null;
  }
  async write(path: DocPath, value: unknown): Promise<void> {
    await this.store.put(path, await seal(this.session, path, value));
  }
  list(collection: Collection): Promise<string[]> {
    return this.store.list(collection);
  }
  remove(path: DocPath): Promise<void> {
    return this.store.delete(path);
  }
}

/** Create a vault in an empty store. Returns the open store and the recovery key to show ONCE. */
export async function initVault(store: DocStore, passphrase: string, opts?: CreateVaultOptions) {
  const { record, session, recoveryKey } = await createVault(passphrase, opts);
  await store.putVault(record, { create: true });
  return { secure: new SecureStore(store, session), recoveryKey };
}

export async function unlock(store: DocStore, passphrase: string, opts?: { skipFloor?: boolean }) {
  const record = await store.getVault();
  if (!record) throw new Error("no vault here yet");
  return new SecureStore(store, await unlockWithPassphrase(record, passphrase, opts));
}

/** Forgot passphrase: unlock with the recovery key and set a new passphrase. Data is untouched. */
export async function recover(store: DocStore, recoveryKey: string, newPassphrase: string, opts?: CreateVaultOptions) {
  const record = await store.getVault();
  if (!record) throw new Error("no vault here yet");
  const session = await unlockWithRecoveryKey(record, recoveryKey);
  await store.putVault(await changePassphrase(record, session, newPassphrase, opts), { create: false });
  return new SecureStore(store, session);
}

/**
 * Copy a whole vault (wrapped keys + ciphertext) from one store to another, e.g. guest → signed-in account.
 * Nothing is decrypted: docs are bound to vaultId + path, both of which are preserved.
 */
export async function copyVault(from: DocStore, to: DocStore): Promise<number> {
  const record = await from.getVault();
  if (!record) throw new Error("nothing to copy");
  await to.putVault(record, { create: true });
  let n = 0;
  for (const c of COLLECTIONS) {
    for (const id of await from.list(c)) {
      const path = `${c}/${id}` as DocPath;
      const doc = (await from.get(path)) as EncryptedDoc;
      await to.put(path, doc);
      n++;
    }
  }
  return n;
}
