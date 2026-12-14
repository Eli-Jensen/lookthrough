// Serves the browser benchmark. Open on a phone on the same Wi-Fi with: bun scripts/bench/serve.ts --lan
import page from "./index.html";

const lan = process.argv.includes("--lan");
const server = Bun.serve({ port: 5207, hostname: lan ? "0.0.0.0" : "127.0.0.1", routes: { "/": page } });
console.log(`Argon2 bench at ${server.url}`);
