// Who may use the hosted API: a Firebase ID token from Google sign-in, sent as
// "Authorization: Bearer …", whose verified email is on ALLOWED_EMAILS (a Worker secret the
// owner sets: `wrangler secret put ALLOWED_EMAILS`, comma-separated, or "*" for any signed-in
// account). Fail-closed: no project id or no list means no access. The local emulator project
// ("demo-…") is exempt, since the Auth emulator doesn't sign its tokens.
import type { Env } from "./env";
import { outbound } from "./outbound";

const JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const SKEW = 300; // seconds of clock drift tolerated

type Jwk = JsonWebKey & { kid: string };
let cache: { until: number; keys: Map<string, CryptoKey> } | null = null;

/** Tests only: forget cached signing keys. */
export const resetKeys = () => {
  cache = null;
};

async function signingKey(kid: string, now: number): Promise<CryptoKey | undefined> {
  if (!cache || now >= cache.until || !cache.keys.has(kid)) {
    const res = await outbound(JWKS_URL);
    if (!res.ok) throw new Error("couldn't fetch Google's signing keys");
    const maxAge = Number(res.headers.get("Cache-Control")?.match(/max-age=(\d+)/)?.[1] ?? 3600);
    const { keys } = (await res.json()) as { keys: Jwk[] };
    const map = new Map<string, CryptoKey>();
    for (const k of keys) {
      map.set(k.kid, await crypto.subtle.importKey("jwk", k, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]));
    }
    cache = { until: now + Math.min(maxAge, 6 * 3600), keys: map };
  }
  return cache.keys.get(kid);
}

const b64uBytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0));
const b64uJson = (s: string) => JSON.parse(new TextDecoder().decode(b64uBytes(s))) as Record<string, unknown>;

export interface IdToken {
  uid: string;
  email?: string;
  emailVerified: boolean;
}

/** Checks a Firebase ID token's signature and claims. Throws if it isn't valid for this project. */
export async function verifyIdToken(token: string, projectId: string, now = Math.floor(Date.now() / 1000)): Promise<IdToken> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("malformed token");
  const header = b64uJson(parts[0]);
  const claims = b64uJson(parts[1]);
  if (header.alg !== "RS256" || typeof header.kid !== "string") throw new Error("unexpected token algorithm");
  const key = await signingKey(header.kid, now);
  if (!key) throw new Error("unknown signing key");
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64uBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!ok) throw new Error("bad signature");
  const exp = Number(claims.exp);
  const iat = Number(claims.iat);
  if (
    claims.aud !== projectId ||
    claims.iss !== `https://securetoken.google.com/${projectId}` ||
    typeof claims.sub !== "string" ||
    !claims.sub ||
    !(exp > now - SKEW) ||
    !(iat < now + SKEW)
  )
    throw new Error("token not valid for this project");
  return {
    uid: claims.sub,
    email: typeof claims.email === "string" ? claims.email.toLowerCase() : undefined,
    emailVerified: claims.email_verified === true,
  };
}

export type Denied = { status: 401 | 403; error: string };

/** null if the request may go on, else why not (and the status to send). */
export async function denied(authorization: string | undefined, env: Env): Promise<Denied | null> {
  const r = await admit(authorization, env);
  return "uid" in r ? null : r;
}

/** Whose request this is, or why it's refused. */
export async function admit(authorization: string | undefined, env: Env): Promise<{ uid: string } | Denied> {
  const project = env.FIREBASE_PROJECT_ID?.trim();
  if (project?.startsWith("demo-")) return { uid: "demo" };
  const allowed = (env.ALLOWED_EMAILS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (!project || !allowed.length) return { status: 403, error: "this site isn't open yet" };
  const token = authorization?.match(/^Bearer\s+(\S+)$/)?.[1];
  if (!token) return { status: 401, error: "sign in first" };
  let who: IdToken;
  try {
    who = await verifyIdToken(token, project);
  } catch {
    return { status: 401, error: "sign in again" };
  }
  if (allowed.includes("*")) return { uid: who.uid };
  if (!who.email || !who.emailVerified || !allowed.includes(who.email)) return { status: 403, error: "this site is private" };
  return { uid: who.uid };
}
