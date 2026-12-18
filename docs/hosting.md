# Hosting your own copy

lookthrough runs as a static site (Cloudflare Pages), a small API Worker (Cloudflare Workers:
Plaid relay, prices, your fund look-through file) and Firebase (Google sign-in plus Firestore,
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
bunx wrangler login
bunx wrangler pages project create lookthrough --production-branch main
bunx wrangler kv namespace create DATA
bunx firebase login
```

The Pages command prints your site address (`https://….pages.dev`): put it in `SITE_ORIGIN`, and the
project name in `PAGES_PROJECT` if it isn't `lookthrough`. The KV command prints an id: `KV_NAMESPACE_ID`.

## 3. Deploy

```bash
bun run deploy rules     # Firestore rules
bun run deploy api       # prints the Worker's https://….workers.dev address → VITE_API_ORIGIN
bunx wrangler secret put ALLOWED_EMAILS --config worker/wrangler.hosted.toml   # type your Gmail
bun run deploy funds     # your fund look-through file, served only to allowed sign-ins
bun run deploy site
```

Then in Firebase: **Authentication → Settings → Authorized domains → Add domain**, your `….pages.dev` host.

Later deploys: the same commands. Re-run `deploy funds` after rebuilding fund data, `deploy site`
after app changes, `deploy api` after Worker changes.

## 4. Move your vault in from this computer

Your guest vault lives in the browser you made it in, at `http://localhost:5209`. Moving it copies it,
still encrypted, into your account. Your Plaid connections and keys are inside it, so nothing
needs relinking.

1. `bun run build:hosted` with the local app server running (it serves `dist/`), then reload
   `http://localhost:5209` in that same browser. The yellow "Local emulator mode" banner is gone.
2. **Continue with Google**, then **Move it into my account**, then unlock with your usual passphrase.
3. Open your `….pages.dev` site, sign in, unlock. Everything is there.
4. `bun run build` puts the local app back on the emulators for development. The vault is no
   longer in that browser: it lives in your account now.

## Notes

- Visitors who aren't on the list can sign in with Google (Firebase creates an empty account), but
  see "This site is private for now" and can't store or fetch anything.
- Plaid: syncing linked accounts works from any domain. If you link a new bank that uses OAuth,
  add your `….pages.dev` address under Allowed redirect URIs in the Plaid dashboard.
