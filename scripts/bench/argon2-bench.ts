// Times Argon2id (hash-wasm) at candidate vault parameters. Shared by the CLI and the browser page.
import { argon2id } from "hash-wasm";

export const CANDIDATES = [
  { m: 19 * 1024, t: 2 }, // OWASP minimum
  { m: 46 * 1024, t: 1 }, // OWASP alt
  { m: 64 * 1024, t: 2 },
  { m: 64 * 1024, t: 3 }, // RFC 9106 2nd recommendation (p=1 here)
  { m: 128 * 1024, t: 2 },
  { m: 128 * 1024, t: 3 },
  { m: 256 * 1024, t: 2 },
];

export async function bench(reps = 3, log: (s: string) => void = console.log) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const rows: { m: number; t: number; ms: number }[] = [];
  for (const c of CANDIDATES) {
    const times: number[] = [];
    for (let i = 0; i < reps; i++) {
      const t0 = performance.now();
      await argon2id({
        password: "bench passphrase",
        salt,
        memorySize: c.m,
        iterations: c.t,
        parallelism: 1,
        hashLength: 32,
        outputType: "binary",
      });
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const ms = Math.round(times[Math.floor(times.length / 2)]);
    rows.push({ ...c, ms });
    log(`m=${c.m / 1024} MiB t=${c.t} p=1 → median ${ms} ms`);
  }
  return rows;
}
