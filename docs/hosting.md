# Hosting your own copy

lookthrough runs as two Cloudflare Workers, one serving the static site and one small API
(Plaid relay, prices, your fund look-through file), and Firebase (Google sign-in plus Firestore,
which only ever holds ciphertext). All three fit in free plans with no billing account.

A new deployment lets **nobody** in until you add yourself, in two places: the Firestore
document `config/access` and the Worker secret `ALLOWED_EMAILS`. Neither is in this repo.

## 1. Firebase (console.firebase.google.com)

1. **Create a project.** Any name; Google Analytics isn't needed. Stay on the free Spark plan.
2. **Build → Authentication → Get started → Sign-in method → Google → Enable**, pick a support email, Save.
3. **Build → Firestore Database → Create database**, production mode, a location near you.
4. **Firestore → Data → Start collection** `config`, document ID `access`, field `emails` of type
   _array_, with one string: the Gmail address you sign in with. (`everyone` = `true` instead would
   open the site to any Google account; your data would still be readable only by you.)
5. **Project settings → General → Your apps → Web (`</>`)**, register an app (no Firebase Hosting).
   Copy `apiKey`, `authDomain`, `projectId` and `appId` into `.env.hosted.local` as
   `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`
   (template: the hosted section of `.env.example`).

## 2. Cloudflare (dash.cloudflare.com, free account)

```bash
bunx wrangler login --scopes account:read user:read workers:write workers_scripts:write workers_kv:write pages:write
bunx wrangler kv namespace create DATA
bunx firebase login
```

The login asks only for what deploying needs (no billing access). If it can see more than one
Cloudflare account, put yours in `CLOUDFLARE_ACCOUNT_ID` (`bunx wrangler whoami` lists them). The KV
command prints an id: `KV_NAMESPACE_ID`. Your sites will live on `https://<name>.<subdomain>.workers.dev`;
the first deploy prints the subdomain.

## 3. Deploy

```bash
bun run deploy rules     # Firestore rules
bun run deploy api       # prints https://lookthrough-api.<subdomain>.workers.dev → VITE_API_ORIGIN;
                         # set SITE_ORIGIN to https://lookthrough.<subdomain>.workers.dev, then run it again
bunx wrangler secret put ALLOWED_EMAILS --config worker/wrangler.hosted.toml   # type your Gmail
bun run deploy funds     # your fund look-through file, served only to allowed sign-ins
bun run deploy site
```

(`ALLOWED_EMAILS` can also be added in the Cloudflare dashboard: Workers → lookthrough-api → Settings →
Add variable, type Secret.) Then in Firebase: **Authentication → Settings → Authorized domains → Add
domain**, the site's host.

Later deploys: the same commands. Re-run `deploy funds` after rebuilding fund data, `deploy site`
after app changes, `deploy api` after Worker changes.

## 4. Move your vault in from this computer

Your guest vault lives in the browser you made it in, at `http://localhost:5209`. Moving it copies it,
still encrypted, into your account. Your Plaid connections and keys are inside it, so nothing
needs relinking.

1. `bun run build:hosted` with the local app server running (it serves `dist/`), then reload
   `http://localhost:5209` in that same browser. The yellow "Local emulator mode" banner is gone.
2. **Continue with Google**, then **Move it into my account**, then unlock with your usual passphrase.
3. Open your site, sign in, unlock. Everything is there.
4. `bun run build` puts the local app back on the emulators for development. The vault is no
   longer in that browser: it lives in your account now.

## Notes

- Visitors who aren't on the list can sign in with Google (Firebase creates an empty account), but
  see "This site is private for now" and can't store or fetch anything.
- Plaid: syncing linked accounts works from any domain. If you link a new bank that uses OAuth,
  add your site's address under Allowed redirect URIs in the Plaid dashboard.

## Daily updates (optional)

A second, private Worker can read your linked accounts once a day (03:30 UTC), so your history has a real point even when you don't open the app. Read [what it gives up](security.md#plaid-relay-and-price-proxy-m2) first, and turn on two-factor sign-in for Cloudflare.

1. `bun run deploy api` and `bun run deploy site` if they're older than this feature.
2. `bun run deploy daily`, then `bun run deploy daily-code`. The second makes a new key, saves it as the Worker's secret and copies it to your clipboard.
3. In the app: Accounts → Daily updates → paste → **Turn on**. Then copy something else, to clear the clipboard.

It fits the free plan: one schedule of ten short runs a night (one connection each, to stay inside the plan's 10 ms of CPU per run), at most 40 requests to Plaid, and about 20 KV writes.
