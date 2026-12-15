// Signed-in backend: users/{uid}/meta/vault, users/{uid}/data/{id}, users/{uid}/snapshots/{id}.
// Only ciphertext and the wrapped-key record are ever written. firestore.rules enforces
// owner-only access and the exact document shapes.

import { collection, deleteDoc, doc, type Firestore, getDoc, getDocs, runTransaction, setDoc } from "firebase/firestore/lite";
import type { EncryptedDoc } from "../core/crypto/aead";
import type { VaultRecord } from "../core/crypto/vault";
import { type Collection, type DocPath, type DocStore, parsePath, VaultExistsError } from "../core/store/types";

export class FirestoreStore implements DocStore {
  readonly kind = "firestore" as const;
  constructor(
    private db: Firestore,
    readonly uid: string,
  ) {}

  private vaultRef() {
    return doc(this.db, "users", this.uid, "meta", "vault");
  }
  private ref(path: DocPath) {
    const { collection: c, id } = parsePath(path);
    return doc(this.db, "users", this.uid, c, id);
  }

  async getVault() {
    const s = await getDoc(this.vaultRef());
    return s.exists() ? (s.data() as VaultRecord) : null;
  }

  async putVault(record: VaultRecord, { create }: { create: boolean }) {
    if (!create) return setDoc(this.vaultRef(), record);
    await runTransaction(this.db, async (tx) => {
      if ((await tx.get(this.vaultRef())).exists()) throw new VaultExistsError();
      tx.set(this.vaultRef(), record);
    });
  }

  async get(path: DocPath) {
    const s = await getDoc(this.ref(path));
    return s.exists() ? (s.data() as EncryptedDoc) : null;
  }
  async put(path: DocPath, d: EncryptedDoc) {
    await setDoc(this.ref(path), { v: d.v, alg: d.alg, kdf: d.kdf, iv: d.iv, ct: d.ct });
  }
  async list(c: Collection) {
    const s = await getDocs(collection(this.db, "users", this.uid, c));
    return s.docs.map((d) => d.id).sort();
  }
  async delete(path: DocPath) {
    await deleteDoc(this.ref(path));
  }
}
