// Serves dist/ with the same headers Cloudflare Pages would apply (CSP included),
// so e2e tests exercise the real security policy. SPA fallback to index.html.
import { headers } from "./write-headers";

const i = process.argv.indexOf("--port");
const port = Number(i > 0 ? process.argv[i + 1] : process.env.PORT || 5209);
const h = headers();
delete h["Strict-Transport-Security"]; // http://localhost

Bun.serve({
  port,
  hostname: "127.0.0.1",
  async fetch(req) {
    const path = new URL(req.url).pathname;
    let file = Bun.file(`dist${path.endsWith("/") ? `${path}index.html` : path}`);
    if (path.includes("..") || !(await file.exists())) file = Bun.file("dist/index.html");
    return new Response(file, { headers: h });
  },
});
console.log(`serving dist/ on http://127.0.0.1:${port}`);
