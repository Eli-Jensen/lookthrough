// Export the connections made with the M0 local test page so the app can import them instead of
// linking again (re-linking would use more Plaid Trial slots).
//
//   bun spike/plaid/export.ts            → spike-output/plaid-import.json (gitignored)
//
// The file holds your Plaid Client ID, production secret and access tokens in plain text.
// Import it in the app (Accounts → Plaid → Import connections), then delete it.

import { chmod, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { secrets } from "bun";

const SERVICE = "lookthrough-plaid-spike";
const env = process.argv.includes("--sandbox") ? "sandbox" : "production";
const get = (name: string) => secrets.get({ service: SERVICE, name });

const client_id = await get("client_id");
const secret = await get(`secret_${env}`);
const items = JSON.parse((await get(`items_${env}`)) ?? "[]") as {
  item_id: string;
  access_token: string;
  institution: string;
  created_at: string;
}[];
const items_created = Number((await get(`items_created_${env}`)) ?? items.length);

if (!client_id || !secret || !items.length) {
  console.error(`Nothing to export: no ${env} keys or connections in the Keychain.`);
  process.exit(1);
}

const dir = join(import.meta.dir, "../../spike-output");
await mkdir(dir, { recursive: true });
const file = join(dir, "plaid-import.json");
await Bun.write(
  file,
  JSON.stringify(
    {
      env,
      client_id,
      secret,
      items_created,
      items: items.map(({ item_id, access_token, institution, created_at }) => ({ item_id, access_token, institution, created_at })),
    },
    null,
    2,
  ),
);
await chmod(file, 0o600);
console.log(`Wrote ${items.length} ${env} connections to spike-output/plaid-import.json (readable only by you).`);
console.log("Import it in the app, then delete the file.");
