// Shared Worker bindings and the origin allowlist.
/** The parts of Workers KV used here. */
export interface Kv {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list(opts: { prefix: string; limit?: number }): Promise<{ keys: { name: string }[] }>;
}

export type Env = {
  ALLOWED_ORIGINS: string;
  /** The Firebase project whose sign-ins are accepted; "demo-…" (local emulators) skips the check. */
  FIREBASE_PROJECT_ID?: string;
  /** Secret: comma-separated verified emails allowed to use the API, or "*". */
  ALLOWED_EMAILS?: string;
  /** KV store: the fund look-through file (key "funds", from `bun run deploy funds`) and the
   *  encrypted documents of daily updates (daily.ts). */
  DATA?: Kv;
};

export const allowedOrigins = (env: Env) =>
  new Set(
    env.ALLOWED_ORIGINS.split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
