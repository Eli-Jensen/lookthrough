// Shared Worker bindings and the origin allowlist.
export type Env = {
  ALLOWED_ORIGINS: string;
  /** The Firebase project whose sign-ins are accepted; "demo-…" (local emulators) skips the check. */
  FIREBASE_PROJECT_ID?: string;
  /** Secret: comma-separated verified emails allowed to use the API, or "*". */
  ALLOWED_EMAILS?: string;
  /** KV store for the fund look-through file (key "funds"), uploaded by `bun run deploy funds`. */
  DATA?: { get(key: string): Promise<string | null> };
};

export const allowedOrigins = (env: Env) =>
  new Set(
    env.ALLOWED_ORIGINS.split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
