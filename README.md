# lookthrough (working name)

See exactly what you own across all your accounts, compare yourself to people like you, and estimate when you can retire. Your data is end-to-end encrypted, so even the people running the site can't read it.

**Status:** early development (milestone M1: foundation). You can create, unlock and recover an encrypted vault, as a guest or with Google sign-in; portfolio features start in M2.

> Privacy by design: no real financial data ever lives in this repository. Users' data is encrypted in their own browser before it is stored anywhere.

- Plan: holdings breakdown (incl. cash equivalents and ETF look-through), net-worth history, peer comparison (Fed SCF 2025 + opt-in crowd data), retirement projection (math ported from [RetireMap](https://github.com/Eli-Jensen/retiremap)).
- Security design: [docs/security.md](docs/security.md)

## Develop

Needs [Bun](https://bun.sh), Java 21+ (Firebase emulators; on macOS `brew install openjdk` and put `$(brew --prefix openjdk)/bin` on your PATH) and the Firebase CLI (`npm i -g firebase-tools`). With no Firebase config, everything runs against local emulators under the throwaway project `demo-lookthrough`, so no cloud account is needed.

```bash
bun install
bun run emulators   # Firestore + Auth emulators (leave running)
bun run dev         # app on http://localhost:5173 (no CSP in dev)
```

| Command                            | What it does                                                                            |
| ---------------------------------- | --------------------------------------------------------------------------------------- |
| `bun run test`                     | unit tests: crypto vault, encrypted store, Worker                                       |
| `bun run test:emulator`            | Firestore security rules + "server holds only ciphertext" (starts emulators)            |
| `bun run test:e2e`                 | Playwright on phone + desktop: vault flows, Google sign-in, axe, CSP (starts emulators) |
| `bun run lint`                     | Biome + classical-crypto ban + `{@html}` ban                                            |
| `bun run check`                    | svelte-check + tsc                                                                      |
| `bun run build && bun run preview` | production build served with the real security headers (port 5209)                      |
| `bun run worker:dev`               | API Worker locally on :8787                                                             |

To use a real Firebase project, copy `.env.example` to `.env.local` and fill it in.

## License

MIT, see [LICENSE](LICENSE).
