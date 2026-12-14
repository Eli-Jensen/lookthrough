// Fails if app code uses classical-only public-key encryption or key agreement
// (broken by Shor's algorithm → "harvest now, decrypt later"). See docs/security.md.
//
// Any future hybrid PQ code (X25519 + ML-KEM-768) must put `pq-hybrid-ok` on the line,
// and that file must also use ML-KEM, or this check still fails.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dir, "..");
const SCAN = ["src", "worker", "scripts"];
const EXT = /\.(ts|js|mjs|svelte)$/;
const SELF = relative(ROOT, import.meta.path);

export const BANNED: { re: RegExp; why: string }[] = [
  { re: /RSA-OAEP/, why: "RSA encryption (WebCrypto RSA-OAEP)" },
  { re: /["']ECDH["']|name:\s*["']ECDH/, why: "classical ECDH key agreement" },
  { re: /["']X25519["']|\bx25519\b/i, why: "X25519 alone (allowed only as part of an X25519+ML-KEM hybrid)" },
  { re: /\btweetnacl\b|\blibsodium\b|crypto_box|crypto_kx|sealedbox|sealed_box/i, why: "NaCl/libsodium public-key boxes" },
  { re: /@noble\/curves/, why: "classical curves library (ECDH/X25519)" },
  { re: /\bnode-forge\b|\bjsencrypt\b|\bopenpgp\b/i, why: "RSA/PGP public-key encryption library" },
];

export type Violation = { file: string; line: number; text: string; why: string };

export function scanText(file: string, text: string): Violation[] {
  const out: Violation[] = [];
  const usesMlKem = /ml_kem|ml-kem|mlkem/i.test(text);
  text.split("\n").forEach((line, i) => {
    for (const b of BANNED) {
      if (!b.re.test(line)) continue;
      if (line.includes("pq-hybrid-ok") && usesMlKem) continue;
      out.push({ file, line: i + 1, text: line.trim(), why: b.why });
    }
  });
  return out;
}

function* walk(dir: string): Generator<string> {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const e of entries) {
    if (e === "node_modules" || e.startsWith(".")) continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (EXT.test(e)) yield p;
  }
}

export function scanRepo(): Violation[] {
  const out: Violation[] = [];
  for (const d of SCAN) {
    for (const f of walk(join(ROOT, d))) {
      const rel = relative(ROOT, f);
      if (rel === SELF || rel.endsWith("check-crypto-ban.test.ts")) continue;
      out.push(...scanText(rel, readFileSync(f, "utf8")));
    }
  }
  return out;
}

if (import.meta.main) {
  const v = scanRepo();
  if (v.length) {
    console.error("Classical-only public-key crypto found (not post-quantum safe):");
    for (const x of v) console.error(`  ${x.file}:${x.line}  ${x.why}\n    ${x.text}`);
    process.exit(1);
  }
  console.log("crypto ban check: ok");
}
