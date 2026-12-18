// Writes dist/_headers (Cloudflare static assets: Workers or Pages) with a strict CSP built from the deploy's config.
// Run after `vite build`. No inline scripts or styles are allowed anywhere in the app.

const env = process.env;
const projectId = env.VITE_FIREBASE_PROJECT_ID || "demo-lookthrough";
const emulators = projectId.startsWith("demo-");
const authDomain = env.VITE_FIREBASE_AUTH_DOMAIN || `${projectId}.firebaseapp.com`;
const api = env.VITE_API_ORIGIN || (emulators ? "http://127.0.0.1:8787" : "");

export function csp(): string {
  const local = emulators
    ? ["http://127.0.0.1:9099", "http://localhost:9099", "http://127.0.0.1:8080", "http://localhost:8080", "ws://127.0.0.1:8080"]
    : [];
  const d: Record<string, string[]> = {
    "default-src": ["'none'"],
    // 'wasm-unsafe-eval' lets Argon2 (WebAssembly) compile; it does NOT allow JS eval.
    // cdn.plaid.com: Plaid Link, loaded only when the user connects an account (through a
    // Trusted Types policy that allows that one URL).
    "script-src": ["'self'", "'wasm-unsafe-eval'", "https://apis.google.com", "https://cdn.plaid.com"],
    "style-src": ["'self'"],
    "img-src": ["'self'", "data:", "https://lh3.googleusercontent.com"],
    "font-src": ["'self'"],
    // apis.google.com is allowed to load Google's sign-in helper (script-src) but NOT to
    // send its gen_204 usage pings (connect-src): sign-in works without them.
    "connect-src": [
      "'self'",
      "https://identitytoolkit.googleapis.com",
      "https://securetoken.googleapis.com",
      "https://firestore.googleapis.com",
      ...(api ? [api] : []),
      ...local,
    ],
    "frame-src": [`https://${authDomain}`, "https://cdn.plaid.com", ...local.filter((u) => u.endsWith(":9099"))],
    "worker-src": ["'self'"],
    "manifest-src": ["'self'"],
    "form-action": ["'self'"],
    "base-uri": ["'none'"],
    "object-src": ["'none'"],
    "frame-ancestors": ["'none'"],
    // Trusted Types: DOM-XSS sinks (innerHTML, script src, …) only accept values made by a
    // policy. Svelte's policy wraps the compiler's static templates ({@html} is banned by lint).
    // Policy NAMES aren't pinned yet: Google's sign-in loader creates its own (gapi#gapi,
    // goog#html, varying by path), so pinning waits until the production sign-in path is tested.
    "require-trusted-types-for": ["'script'"],
  };
  return Object.entries(d)
    .map(([k, v]) => `${k} ${v.join(" ")}`)
    .join("; ");
}

export function headers(): Record<string, string> {
  return {
    "Content-Security-Policy": csp(),
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    // Google sign-in uses a popup that must be able to message back.
    "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  };
}

if (import.meta.main) {
  const lines = ["/*", ...Object.entries(headers()).map(([k, v]) => `  ${k}: ${v}`), ""];
  await Bun.write("dist/_headers", lines.join("\n"));
  console.log(`wrote dist/_headers${emulators ? " (emulator mode)" : ""}`);
}
