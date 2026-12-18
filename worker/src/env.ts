// Shared Worker bindings and the origin allowlist.
export type Env = { ALLOWED_ORIGINS: string };

export const allowedOrigins = (env: Env) =>
  new Set(
    env.ALLOWED_ORIGINS.split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
