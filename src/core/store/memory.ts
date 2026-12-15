import type { EncryptedDoc } from "../crypto/aead";
import type { VaultRecord } from "../crypto/vault";
import { type Collection, type DocPath, type DocStore, parsePath, VaultExistsError } from "./types";

/** In-memory backend for tests. Stores deep copies so callers can't mutate stored state. */
export class MemoryStore implements DocStore {
  readonly kind = "memory" as const;
  vault: VaultRecord | null = null;
  docs = new Map<string, EncryptedDoc>();

  async getVault() {
    return this.vault ? structuredClone(this.vault) : null;
  }
  async putVault(record: VaultRecord, { create }: { create: boolean }) {
    if (create && this.vault) throw new VaultExistsError();
    if (!create && this.vault && this.vault.vaultId !== record.vaultId) throw new Error("vaultId can't change");
    this.vault = structuredClone(record);
  }
  async get(path: DocPath) {
    parsePath(path);
    const d = this.docs.get(path);
    return d ? structuredClone(d) : null;
  }
  async put(path: DocPath, doc: EncryptedDoc) {
    parsePath(path);
    this.docs.set(path, structuredClone(doc));
  }
  async list(collection: Collection) {
    return [...this.docs.keys()]
      .filter((k) => k.startsWith(`${collection}/`))
      .map((k) => k.slice(collection.length + 1))
      .sort();
  }
  async delete(path: DocPath) {
    this.docs.delete(path);
  }
}
