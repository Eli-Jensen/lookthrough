// Loads Plaid Link (Plaid's own UI for signing in to a bank) only when the user connects an
// account. Under our Trusted Types policy a script URL must come from a named policy, and this
// one allows exactly one URL.

const LINK_URL = "https://cdn.plaid.com/link/v2/stable/link-initialize.js";

interface LinkHandler {
  open(): void;
  exit(opts?: { force?: boolean }): void;
  destroy(): void;
}
export interface LinkMetadata {
  institution?: { name?: string; institution_id?: string } | null;
  accounts?: { id: string; name: string; mask?: string | null; type: string; subtype?: string | null }[];
}
export interface LinkExitError {
  error_code?: string;
  error_message?: string;
  display_message?: string | null;
}
declare global {
  interface Window {
    Plaid?: {
      create(opts: {
        token: string;
        onSuccess: (publicToken: string, meta: LinkMetadata) => void;
        onExit: (err: LinkExitError | null, meta: unknown) => void;
      }): LinkHandler;
    };
    trustedTypes?: {
      createPolicy(name: string, rules: { createScriptURL?: (s: string) => string }): { createScriptURL(s: string): unknown };
    };
  }
}

let loading: Promise<void> | null = null;
let policy: { createScriptURL(s: string): unknown } | null | undefined;

function scriptUrl(): string {
  if (policy === undefined) {
    policy =
      window.trustedTypes?.createPolicy("lookthrough-plaid", {
        createScriptURL: (s) => {
          if (s !== LINK_URL) throw new TypeError("script URL not allowed");
          return s;
        },
      }) ?? null;
  }
  return (policy ? policy.createScriptURL(LINK_URL) : LINK_URL) as string;
}

export function loadPlaidLink(): Promise<void> {
  if (window.Plaid) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = scriptUrl();
    s.async = true;
    s.onload = () => (window.Plaid ? resolve() : reject(new Error("Plaid Link didn't load")));
    s.onerror = () => {
      loading = null;
      s.remove();
      reject(new Error("Couldn't load Plaid Link. Check your connection or content blockers."));
    };
    document.head.append(s);
  });
  return loading;
}

/** Opens Plaid Link. Resolves with the public token, or null if the user closed it. */
export async function openLink(token: string): Promise<{ publicToken: string; meta: LinkMetadata } | null> {
  await loadPlaidLink();
  return new Promise((resolve, reject) => {
    const handler = window.Plaid!.create({
      token,
      onSuccess: (publicToken, meta) => {
        handler.destroy();
        resolve({ publicToken, meta });
      },
      onExit: (err) => {
        handler.destroy();
        if (err?.error_code) reject(new Error(err.display_message || err.error_message || err.error_code));
        else resolve(null);
      },
    });
    handler.open();
  });
}
