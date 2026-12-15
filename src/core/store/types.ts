// Storage backends hold ONLY ciphertext (EncryptedDoc) plus the VaultRecord (salts,
// params and wrapped keys). Encryption happens above this layer, in SecureStore.

import type { EncryptedDoc } from "../crypto/aead";
import type { VaultRecord } from "../crypto/vault";

/** Top-level groups of encrypted documents. Mirrors the Firestore layout users/{uid}/{collection}/{id}. */
export const COLLECTIONS = ["data", "snapshots"] as const;
export type Collection = (typeof COLLECTIONS)[number];

/** Relative document path, e.g. "data/profile" or "snapshots/2026-12-14". Bound into each doc's AAD. */
export type DocPath = `${Collection}/${string}`;

const ID = /^[A-Za-z0-9_-]{1,64}$/;

export function parsePath(path: string): { collection: Collection; id: string } {
  const [collection, id, ...rest] = path.split("/");
  if (rest.length || !COLLECTIONS.includes(collection as Collection) || !ID.test(id ?? ""))
    throw new Error(`invalid document path: ${path}`);
  return { collection: collection as Collection, id };
}

export interface DocStore {
  /** "firestore" = signed-in account; "guest" = this browser only; "memory" = tests. */
  readonly kind: "firestore" | "guest" | "memory";
  getVault(): Promise<VaultRecord | null>;
  /** create=true must fail if a vault already exists (never silently replace someone's keys). */
  putVault(record: VaultRecord, opts: { create: boolean }): Promise<void>;
  get(path: DocPath): Promise<EncryptedDoc | null>;
  put(path: DocPath, doc: EncryptedDoc): Promise<void>;
  /** Document ids in a collection, sorted ascending. */
  list(collection: Collection): Promise<string[]>;
  delete(path: DocPath): Promise<void>;
}

export class VaultExistsError extends Error {
  constructor() {
    super("a vault already exists here");
  }
}
