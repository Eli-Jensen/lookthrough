// Checks that every host lookthrough talks to negotiates hybrid post-quantum TLS
// (X25519MLKEM768) when that is the ONLY key-exchange group offered.
// Needs OpenSSL >= 3.5 (ML-KEM). Set OPENSSL=/path/to/openssl if `openssl` is older.
//
//   bun scripts/check-pq-tls.ts            # exit 1 if any REQUIRED host fails
//
// REQUIRED hosts are ours or ones we chose (swap providers if they regress);
// WATCH hosts are outside our control and only warn.

const REQUIRED = [
  "pages.dev", // Cloudflare Pages (our site); replace with our domain once deployed
  "workers.dev", // Cloudflare Worker (our API); replace with our worker host once deployed
  "blockstream.info", // BTC address balances (mempool.space failed PQ on 2026-12-14)
  "ethereum-rpc.publicnode.com", // ETH balances (api.etherscan.io failed PQ on 2026-12-14)
  "api.coingecko.com",
  "query1.finance.yahoo.com",
  "efts.sec.gov",
  "www.sec.gov",
];

const WATCH = [
  "firestore.googleapis.com",
  "identitytoolkit.googleapis.com",
  "securetoken.googleapis.com",
  "production.plaid.com",
  "sandbox.plaid.com",
  "cdn.plaid.com",
];

const OPENSSL = process.env.OPENSSL ?? "openssl";

async function negotiated(host: string): Promise<string | null> {
  const p = Bun.spawn([OPENSSL, "s_client", "-connect", `${host}:443`, "-servername", host, "-tls1_3", "-groups", "X25519MLKEM768"], {
    stdin: new TextEncoder().encode(""),
    stdout: "pipe",
    stderr: "pipe",
  });
  const timer = setTimeout(() => p.kill(), 15_000);
  const out = (await new Response(p.stdout).text()) + (await new Response(p.stderr).text());
  clearTimeout(timer);
  return out.match(/Negotiated TLS1\.3 group: (\S+)/)?.[1] ?? null;
}

const version = (await new Response(Bun.spawn([OPENSSL, "version"]).stdout).text()).trim();
const [maj, min] = (version.match(/OpenSSL (\d+)\.(\d+)/) ?? []).slice(1).map(Number);
if (!(maj > 3 || (maj === 3 && min >= 5))) {
  console.error(`Need OpenSSL >= 3.5 for ML-KEM; got "${version}". Set OPENSSL=...`);
  process.exit(2);
}

let failed = 0;
for (const [list, required] of [
  [REQUIRED, true],
  [WATCH, false],
] as const) {
  for (const host of list) {
    const g = await negotiated(host);
    const ok = g === "X25519MLKEM768";
    if (!ok && required) failed++;
    console.log(`${ok ? "ok  " : required ? "FAIL" : "warn"}  ${host.padEnd(32)} ${g ?? "no PQ handshake"}`);
  }
}
process.exit(failed ? 1 : 0);

export {};
