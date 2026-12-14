# Security & cryptography

lookthrough stores users' financial data **end-to-end encrypted**: the browser encrypts everything before it leaves the device, and the servers (Firebase, our Cloudflare Worker) only ever hold ciphertext. The design is **post-quantum safe**. Notes from milestone M0 (2026-12-14).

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

## Open items (later milestones)

- Strict CSP + SRI + Trusted Types (M1); passphrase strength meter (zxcvbn ≥ 3) and diceware suggestion (M1).
- Firestore rules tests (owner-only, size caps) and the "server sees only ciphertext" e2e test (M1).
- Relay: endpoint allowlist, logs off, Miniflare test asserting nothing is persisted (M2).
- Read Plaid's developer terms on relaying a user's own API keys through a third-party server (M0a).
- Scheduled CI job running `check-pq-tls.ts` with OpenSSL ≥ 3.5 (M1; ubuntu-24.04 ships 3.0, so use a newer image or build).
