# Security & cryptography

lookthrough stores users' financial data **end-to-end encrypted**: the browser encrypts everything before it leaves the device, and the servers (Firebase, our Cloudflare Worker) only ever hold ciphertext. (One optional feature, [daily updates](#plaid-relay-and-price-proxy-m2), lets a private Worker read linked accounts; it is off by default.) The design is **post-quantum safe**. Notes from milestone M0 (2026-12-14).

## Vault design (`src/core/crypto/`)

| Piece               | Choice                                                                                                | Why                                                                         |
| ------------------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Data key (DEK)      | 256 random bits, one per user                                                                         | Everything is encrypted under keys derived from it                          |
| Document encryption | AES-256-GCM (WebCrypto), 96-bit random IV, 128-bit tag                                                | Standard AEAD, native in every browser                                      |
| Per-document key    | HKDF-SHA-256(DEK, info = vaultId ‖ document path)                                                     | Keeps each key's encryption count tiny (GCM nonce safety)                   |
| Binding             | AAD = {version, alg, kdf, vaultId, path}                                                              | A ciphertext moved to another path or vault, or relabeled, fails to decrypt |
| Passphrase → key    | Argon2id v1.3, default m = 64 MiB, t = 3, p = 1, 16-byte salt, 256-bit output                         | RFC 9106's memory-constrained recommendation                                |
| Recovery key        | 256 random bits, shown once as 56 Crockford base32 characters (52 key + 4 checksum)                   | Full entropy; checksum catches typos; HKDF-SHA-256 → wrapping key           |
| DEK wrapping        | AES-256-GCM, once under the passphrase key and once under the recovery key, AAD bound to vault + slot | Either secret unlocks; swapping the slots fails                             |
| Tamper limits       | Argon2 params below the OWASP floor (19 MiB, t = 2) or above a ceiling (1 GiB, t = 20) are refused    | A modified vault record can't weaken the KDF or exhaust memory              |

Google sign-in only identifies the user. **Only the passphrase or recovery key can decrypt, and we can't reset them.**

## Post-quantum status

"Harvest now, decrypt later" means recording ciphertext today and breaking it once large quantum computers exist. Shor's algorithm breaks RSA/ECC; Grover's only halves symmetric key strength, so 256-bit keys keep about 128-bit security.

- **Stored data:** symmetric-only (AES-256-GCM, HKDF-SHA-256, Argon2id). There is no public-key crypto to break.
- **Codebase rule:** `scripts/check-crypto-ban.ts` (run by `bun run lint` and `bun test`) fails if app code uses RSA-OAEP, ECDH, X25519, NaCl boxes or classical curve libraries. Any future public-key feature must be a hybrid X25519 + ML-KEM-768 and marked `pq-hybrid-ok`.
- **Signatures** (Firebase ID tokens, TLS certificates, passkeys) are classical, but they only authenticate, so recorded traffic can't be decrypted by breaking them later.

### Transport check: TLS 1.3 offering ONLY `X25519MLKEM768` (2026-12-14, OpenSSL 3.6.2)

Run with `OPENSSL=/path/to/openssl-3.5+ bun scripts/check-pq-tls.ts`.

| Host                                                                                  | Role                         | Result                             |
| ------------------------------------------------------------------------------------- | ---------------------------- | ---------------------------------- |
| pages.dev / workers.dev                                                               | our site / API (Cloudflare)  | ✅ X25519MLKEM768                  |
| firestore / identitytoolkit / securetoken .googleapis.com                             | Firebase data + auth         | ✅ X25519MLKEM768                  |
| production / sandbox / cdn .plaid.com                                                 | Plaid API (relay hop) + Link | ✅ X25519MLKEM768                  |
| query1.finance.yahoo.com, api.coingecko.com                                           | prices                       | ✅                                 |
| efts.sec.gov, www.sec.gov                                                             | N-PORT fund holdings         | ✅                                 |
| blockstream.info                                                                      | BTC address balances         | ✅ (chosen)                        |
| ethereum-rpc.publicnode.com, eth.llamarpc.com, cloudflare-eth.com, eth.blockscout.com | ETH balances                 | ✅ (publicnode chosen)             |
| mempool.space                                                                         | BTC balances                 | ❌ handshake failure, **not used** |
| api.etherscan.io                                                                      | ETH balances                 | ❌ handshake failure, **not used** |

So the Plaid relay hop (Worker → Plaid), the main transport concern in the plan, is post-quantum protected, provided Cloudflare's automatic key exchange picks the hybrid group for Worker egress (it prefers it when the origin supports it). This is re-checked in M1 once the Worker exists.

## Library choices and audit status

| Library                          | Use                            | Audit status (from its README, 2026-12-14)                                  | Mitigation                                                                                                                                                                                                               |
| -------------------------------- | ------------------------------ | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| WebCrypto (browser built-in)     | AES-GCM, HKDF, SHA-256, random | Platform implementation                                                     | —                                                                                                                                                                                                                        |
| `hash-wasm` 4.13.0               | Argon2id                       | **No audit stated**                                                         | `kdf.test.ts` pins it to the reference implementation's v1.3 vector and checks it byte-for-byte against `@noble/hashes` (independent implementation, which itself passes the RFC 9106 §5.3 vector) across several params |
| `@noble/hashes` 2.5.0 (dev only) | test oracle                    | Cure53 audit Jan 2022 at v1.0.0, but **argon2 is excluded** from that audit | Used only as a cross-check                                                                                                                                                                                               |
| `@noble/post-quantum`            | not used yet                   | self-audited only (v0.6.1, Apr 2026)                                        | Re-evaluate before any hybrid feature ships                                                                                                                                                                              |

Why WASM Argon2 rather than pure JS: attackers run native code. noble's README says pure-JS Argon2 is about 5× slower than native, which would force weaker parameters for the same unlock time.

## Argon2id timing (hash-wasm, p = 1, median of 3)

| Params                    | Bun 1.4.5 (Apple Silicon) | Chrome 156 (same Mac) |
| ------------------------- | ------------------------- | --------------------- |
| 19 MiB, t=2 (OWASP min)   | 19 ms                     | 16 ms                 |
| 46 MiB, t=1               | 22 ms                     | 23 ms                 |
| 64 MiB, t=2               | 60 ms                     | 62 ms                 |
| **64 MiB, t=3 (default)** | **89 ms**                 | **93 ms**             |
| 128 MiB, t=2              | 124 ms                    | 130 ms                |
| 128 MiB, t=3              | 186 ms                    | 188 ms                |
| 256 MiB, t=2              | 256 ms                    | 272 ms                |

**Still to measure:** a mid-range phone, especially iOS Safari, where large WASM memory allocations can fail. Run `bun scripts/bench/serve.ts --lan` and open the printed address on the phone (same Wi-Fi). If a mid-range phone does 128 MiB / t=3 in under about 1.5 s without errors, raise the default; otherwise keep 64 MiB / t=3. Unlock happens once per session, so about 1 s is acceptable.

## Storage and access rules (M1)

- Firestore holds `users/{uid}/meta/vault` (salts, KDF params, wrapped keys) and `users/{uid}/{data|snapshots}/{id}` (AES-256-GCM documents). Each document's path is bound into its AAD, so documents can't be swapped.
- [`firestore.rules`](../firestore.rules): owner-only; every other path is closed. Writes must be **exactly** the encrypted shape (`v, alg, kdf, iv, ct` with fixed values and base64url checks), so plaintext fields are rejected. Ciphertext is capped near 512 KiB. The vault's `vaultId` is immutable, and Argon2 params below the OWASP floor are rejected server-side too.
- Tests: `tests/emulator/firestore.rules.test.ts` covers cross-user reads/writes/lists/deletes, plaintext injection, bad IDs, size cap, weak KDF params and vault swaps. It also signs in through the Auth emulator, writes through the real client and reads the result back with rules disabled, asserting no plaintext (email, values, passphrase). `e2e/vault.spec.ts` does the same through the UI.
- Guest mode uses the same vault format in IndexedDB, so moving a guest vault into an account copies ciphertext without decrypting it.

## Browser hardening (M1)

Headers come from [`scripts/write-headers.ts`](../scripts/write-headers.ts) (Cloudflare Pages `_headers`). The e2e server applies the same headers, so tests run under the real policy and fail on any CSP violation.

- **CSP:** `default-src 'none'`; scripts from self, Google's sign-in helper and Plaid Link (`cdn.plaid.com`, also allowed as a frame) only; `'wasm-unsafe-eval'` for Argon2 (WebAssembly compile, not JS `eval`); no inline script or style; `connect-src` limited to Firebase Auth/Firestore and our API; `frame-ancestors 'none'`, `base-uri 'none'`, `object-src 'none'`, `form-action 'self'`.
- **Trusted Types** enforced (`require-trusted-types-for 'script'`). Svelte's policy wraps compiler templates; `{@html}` is banned by lint (`scripts/check-no-raw-html.ts`). Policy names aren't pinned yet: Google's sign-in loader creates `gapi#gapi` and `goog#html` depending on path. Pin them after testing the production sign-in path.
- **Plaid Link** is loaded only when the user connects an account, through a Trusted Types policy (`lookthrough-plaid`) that accepts exactly one URL, `https://cdn.plaid.com/link/v2/stable/link-initialize.js`. Plaid publishes no versioned file, so it can't carry Subresource Integrity.
- Google's loader also sends `apis.google.com/js/gen_204` usage pings. `connect-src` blocks them on purpose; sign-in works without them.
- `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `COOP: same-origin-allow-popups` (needed for the sign-in popup), `CORP: same-origin`, HSTS, and a restrictive `Permissions-Policy`.
- **Session:** the data key lives only in memory. The vault auto-locks after 15 minutes of no input and on sign-out. The recovery-key screen blocks navigation away until the user confirms they saved it.
- **Passphrase:** at least 12 characters and zxcvbn score ≥ 3 (dictionaries lazy-loaded). Autocomplete is set so password managers can generate and save it.
- **API Worker:** refuses foreign `Origin`s, has no logs (`observability.enabled = false`), sends `no-store`, and never returns internal error text.

## Plaid relay and price proxy (M2)

**Plaid relay** ([`worker/src/plaid.ts`](../worker/src/plaid.ts), `POST /plaid/:op`). Users bring their own Plaid keys. The browser keeps `client_id`, `secret` and access tokens in the encrypted vault and sends them with each call. The Worker exists only because Plaid can't be called from a browser (no CORS) and Link-token creation needs the secret. **Passes through:** the keys, the access or public token, and the allowlisted parameters of nine operations (Link token, token exchange, accounts, holdings, investments refresh, liabilities, item get/remove, and sandbox-only test items). Every other operation is a 404 and every other parameter is dropped before the request leaves. Plaid's response comes back as-is; Plaid errors are cut down to `error_type`, `error_code`, `error_message`, `display_message` and `request_id`. **Stored:** nothing (no KV, D1 or cache on these routes). **Logged:** nothing (`console` is banned in `worker/src`, observability is off). Credentials never appear in a response: bad input gets a generic error naming at most the field, and an upstream response that contains the secret or client ID is dropped whole. Requests need an allowed `Origin`, and a missing one is refused, so this deployment isn't an open proxy for scripts. **Self-hosters run their own Worker** and set `ALLOWED_ORIGINS`. OAuth `redirect_uri` must be https on an allowed origin (or `http://localhost` from a localhost page).

**Price proxy** ([`worker/src/prices.ts`](../worker/src/prices.ts), `GET /prices?symbols=…`). **Passes through:** ticker symbols only, forwarded to Yahoo Finance (fallback Stooq), CoinGecko, or tsp.gov with an honest `lookthrough-price-proxy` User-Agent. No user ID, account or quantity is ever sent. **Stored:** public prices only, per symbol for 15 minutes in isolate memory and the Workers Cache API. The cache is shared, so it reveals at most that someone asked for a symbol in the last 15 minutes. **Logged:** nothing.

**Daily updates (optional, off by default).** History needs a reading on days the app isn't opened, and the vault can't open itself, so this is the one feature that gives a server the means to read bank data. It is kept as narrow as possible:

- **One random 256-bit key**, made by `bun run deploy daily-code`, lives in two places only: the user's vault (`data/daily`) and the secret `DAILY_KEY` of a second Worker, [`daily-job.ts`](../worker/src/daily-job.ts). It is copied by clipboard, never printed or written to disk. AES-256-GCM with a subkey per document, the same code as the vault, so it is post-quantum safe.
- The browser encrypts the Plaid keys with it; the job encrypts each night's accounts with it. The public API ([`daily.ts`](../worker/src/daily.ts)) and Workers KV hold **only ciphertext** they have no key for. The only readable facts stored are when the job ran and whether it read everything.
- The job **has no address** (no fetch handler, routes or preview URLs) and logs nothing. It can call four Plaid reads and nothing else: no on-demand updates, no changes to connections.
- Each night's document is bound to its date. The app deletes it once it's in the vault's history; unread ones expire after 400 days. Turning the feature off deletes the keys and every stored day.

**What this gives up:** whoever controls the Cloudflare account can deploy code that reads `DAILY_KEY`, and with it the Plaid keys (read access to balances and holdings, not the ability to log in). Use two-factor sign-in on Cloudflare. If the account may have been compromised, rotate the secret in Plaid's dashboard, not just the daily code. With the feature off, the statement at the top of this page holds without exception.

**Portfolio data in the vault (M2).** Four encrypted documents: `data/accounts` (accounts, positions, manual-entry history, per-account settings), `data/rules` (classification overrides), `data/plaid` (the user's Plaid keys and access tokens) and `data/prices` (the last quotes, so the dashboard opens without a network call). `e2e/portfolio.spec.ts` adds an account through the UI and asserts that the server copy contains none of its name or amounts. CSV files are parsed in the browser and never uploaded.

**Live check of the price sources (2026-12-15, local Worker).** Yahoo Finance answered for stocks, ETFs and mutual funds, and its instrument type now comes back with each price (`kind`), so stocks from a file or manual entry are classified without Plaid. CoinGecko answered for XMR. tsp.gov returned nothing, as in M0, so TSP accounts are entered as dollar balances that move with index funds tracking the same indexes (C → SPY, S → VXF, I → VXUS, F → AGG, G flat; L funds blend these by their published mix) and are marked as estimates until the next update. Stooq (fallback) wasn't exercised.

## History and targets (M3)

**Price history** ([`worker/src/history.ts`](../worker/src/history.ts), `GET /history?symbols=…`). **Passes through:** up to 60 ticker symbols, forwarded to Yahoo Finance for one year of daily closes. TSP symbols are refused (no feed) and money-market funds are skipped ($1.00 by rule). **Stored:** the public series, per symbol for 6 hours in isolate memory. **Logged:** nothing. Same `Origin` rule and upstream budget as `/prices`.

**In the vault.** `data/history` holds one small point per day (net worth, assets, owed, dollars per asset class; no holdings or account names) in a single encrypted document, so a visit costs one read and at most one write. Points are kept daily for a year, weekly to five years, monthly after that. Days between visits are estimated in the browser: the holdings from the last visit priced at each day's close, with linked positions moving with their ticker and accounts linked later left out. Those points are flagged as estimates and never overwrite a real one. `data/targets` holds the target mix, and `data/settings` how you like accounts sorted. `e2e/history.spec.ts` covers both.

## Access control for a hosted copy (M4)

- **Fail-closed allow list, kept out of the repo.** Firestore rules admit a user only if `config/access`
  (writable only from the Firebase console) lists their verified email, or sets `everyone: true`. With no
  such document nobody gets in. Tests: `tests/emulator/firestore.rules.test.ts`.
- **The API Worker checks the same thing.** Every route but `/health` needs a Firebase ID token
  (`Authorization: Bearer`), verified against Google's published RS256 keys: signature, `aud`/`iss` = this
  project, expiry, verified email on the `ALLOWED_EMAILS` secret. No project id or no list means no
  access; the `demo-` emulator project is exempt because its tokens are unsigned. Tests: `worker/src/auth.test.ts`.
- **The fund list isn't public.** A hosted build drops `funds/index.json` from the static site; the Worker
  serves it from KV behind the check above.

## Open items (later milestones)

- Pin Trusted Types policy names and confirm the CSP against the production Google sign-in path (first real deploy).
- Diceware passphrase suggestion (needs a bundled wordlist, e.g. EFF large list, CC BY).
- Subresource Integrity is moot for same-origin bundles, and Plaid Link has no versioned file to pin (see above).
- Test Plaid Link end to end in the browser under the production CSP and Trusted Types (sandbox keys, then the checkpoint with real accounts).
- Relay: endpoint allowlist, logs off and no-persistence test are done (M2, `worker/src/plaid.test.ts`); re-check the PQ key exchange on Worker egress after the first deploy.
- Read Plaid's developer terms on relaying a user's own API keys through a third-party server (M0a).
- The weekly `pq-tls` workflow (Alpine, OpenSSL 3.5) still needs its first run on GitHub.
