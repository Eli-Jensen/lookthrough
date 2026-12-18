// Serves dist/ with the same headers Cloudflare would apply (CSP included), so e2e tests
// exercise the real security policy. SPA fallback to index.html. The headers come from the
// build's own dist/_headers, read per request, so a rebuild (emulator or hosted) never runs
// under a stale policy.
import { headers } from "./write-headers";

const i = process.argv.indexOf("--port");
const port = Number(i > 0 ? process.argv[i + 1] : process.env.PORT || 5209);

async function currentHeaders(): Promise<Record<string, string>> {
  const f = Bun.file("dist/_headers");
  let h: Record<string, string>;
  if (await f.exists()) {
    h = {};
    for (const line of (await f.text()).split("\n")) {
      const m = line.match(/^\s+([A-Za-z-]+):\s*(.*)$/);
      if (m) h[m[1]] = m[2];
    }
  } else h = headers();
  delete h["Strict-Transport-Security"]; // http://localhost
  return h;
}

Bun.serve({
  port,
  hostname: "127.0.0.1",
  async fetch(req) {
    const path = new URL(req.url).pathname;
    let file = Bun.file(`dist${path.endsWith("/") ? `${path}index.html` : path}`);
    if (path.includes("..") || !(await file.exists())) file = Bun.file("dist/index.html");
    return new Response(file, { headers: await currentHeaders() });
  },
});
console.log(`serving dist/ on http://127.0.0.1:${port}`);
