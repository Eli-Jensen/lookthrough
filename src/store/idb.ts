// Guest backend: everything stays in this browser's IndexedDB, still encrypted with the
// same vault format, so it can later be copied into an account without decrypting.

import type { EncryptedDoc } from "../core/crypto/aead";
import type { VaultRecord } from "../core/crypto/vault";
import { type Collection, type DocPath, type DocStore, parsePath, VaultExistsError } from "../core/store/types";

const DB = "lookthrough-guest";
const STORE = "docs";
const VAULT_KEY = "meta/vault";

// One shared connection per page. It closes itself when anything (this tab's destroy(),
// or another tab) asks to delete the database, so deletes are never blocked.
let shared: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  shared ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        shared = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      shared = null;
      reject(req.error);
    };
  });
  return shared;
}

function tx<T>(db: IDBDatabase, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(req.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export class GuestStore implements DocStore {
  readonly kind = "guest" as const;
  private get db() {
    return openDb();
  }

  async getVault() {
    return ((await tx(await this.db, "readonly", (s) => s.get(VAULT_KEY))) as VaultRecord | undefined) ?? null;
  }
  async putVault(record: VaultRecord, { create }: { create: boolean }) {
    // `add` fails if the key exists, so create can never overwrite an existing vault.
    try {
      await tx(await this.db, "readwrite", (s) => (create ? s.add(record, VAULT_KEY) : s.put(record, VAULT_KEY)));
    } catch (e) {
      if (create && (e as DOMException)?.name === "ConstraintError") throw new VaultExistsError();
      throw e;
    }
  }
  async get(path: DocPath) {
    parsePath(path);
    return ((await tx(await this.db, "readonly", (s) => s.get(path))) as EncryptedDoc | undefined) ?? null;
  }
  async put(path: DocPath, d: EncryptedDoc) {
    parsePath(path);
    await tx(await this.db, "readwrite", (s) => s.put(d, path));
  }
  async list(c: Collection) {
    const keys = (await tx(await this.db, "readonly", (s) => s.getAllKeys(IDBKeyRange.bound(`${c}/`, `${c}/￿`)))) as string[];
    return keys.map((k) => k.slice(c.length + 1)).sort();
  }
  async delete(path: DocPath) {
    await tx(await this.db, "readwrite", (s) => s.delete(path));
  }
  /** Wipe this browser's guest vault (after copying it into an account, or on user request). */
  async destroy() {
    if (shared) (await shared).close();
    shared = null;
    await new Promise<void>((resolve, reject) => {
      const r = indexedDB.deleteDatabase(DB);
      r.onsuccess = () => resolve();
      r.onerror = () => reject(r.error);
    });
  }
}
