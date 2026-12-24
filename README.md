# lookthrough (working name)

See exactly what you own across all your accounts, compare yourself to people like you, and estimate when you can retire. Your data is end-to-end encrypted, so even the people running the site can't read it.

**Status:** early development (milestone M3: history, look-through, targets; in progress). Working now, all encrypted in your browser before it's stored:

- Link banks and brokerages through Plaid with **your own free Plaid key** (the server only relays the calls and stores nothing).
- Upload a positions CSV (Fidelity, E*TRADE, Schwab, Vanguard, or most other layouts).
- Enter what Plaid can't reach by hand: cash, an investment account by ticker and quantity, TSP, private company stock (vested value at the FMV the company reports), crypto by quantity, a home or car, and loans or cards.
- See net worth, cash and cash equivalents, what you own by asset class and by tax treatment, every holding merged across accounts, and a review list for anything unclassified, unpriced or out of date. Any holding can be reclassified, including a wrong ticker (SHLDQ → SHLD).

- Net worth over time: a point for each day you open the app, with skipped days estimated from public closing prices (shown dashed), plus each asset class's share over time. Every chart has a table view.
- A target mix per asset class, with how far today's mix is from it (informational; no buy or sell advice).
- Optional daily updates: a private scheduled Worker saves an encrypted reading each night, so history has a real point for days you don't open the app ([how, and what it gives up](docs/security.md)).
- Look-through: your stocks by sector and your largest company exposures, counting the stocks inside your funds (from each fund's latest SEC holdings report) and TSP funds (through index funds that track the same indexes). Linked holdings are valued at today's quote when it's newer than the brokerage's.
- Individual stocks: which of the stocks you hold directly aren't in the S&P 500 or in any fund you own, and what share of your assets they are.

> Privacy by design: no real financial data ever lives in this repository. Users' data is encrypted in their own browser before it is stored anywhere.

- Plan: holdings breakdown (incl. cash equivalents and ETF look-through), net-worth history, peer comparison (Fed SCF 2025 + opt-in crowd data), retirement projection (math ported from [RetireMap](https://github.com/Eli-Jensen/retiremap)).
- Security design: [docs/security.md](docs/security.md)

## Develop

Needs [Bun](https://bun.sh), Java 21+ (Firebase emulators; on macOS `brew install openjdk` and put `$(brew --prefix openjdk)/bin` on your PATH) and the Firebase CLI (`npm i -g firebase-tools`). With no Firebase config, everything runs against local emulators under the throwaway project `demo-lookthrough`, so no cloud account is needed.

```bash
bun install
bun run emulators   # Firestore + Auth emulators (leave running)
bun run dev         # app on http://localhost:5173 (no CSP in dev)
bun run worker:dev  # API Worker on :8787, for Plaid and live prices (optional)
```

| Command                            | What it does                                                                           |
| ---------------------------------- | -------------------------------------------------------------------------------------- |
| `bun run test`                     | unit tests: crypto vault, encrypted store, portfolio model, CSV, Plaid mapping, Worker |
| `bun run test:emulator`            | Firestore security rules + "server holds only ciphertext" (starts emulators)           |
| `bun run test:e2e`                 | Playwright on phone + desktop: vault, sign-in, accounts, CSV, review, axe, CSP         |
| `bun run lint`                     | Biome + classical-crypto ban + `{@html}` ban                                           |
| `bun run check`                    | svelte-check + tsc                                                                     |
| `bun run build && bun run preview` | production build served with the real security headers (port 5209)                     |
| `bun run worker:dev`               | API Worker locally on :8787 (Plaid relay, live prices)                                 |

To host your own copy (Cloudflare Workers, Firebase; free plans, sign-in limited to the accounts you list), follow [docs/hosting.md](docs/hosting.md).

### Fund look-through data

The Sectors, Individual stocks and Outside S&P 500 pages read `public/funds/index.json`, built from the SEC's N-PORT fund reports. The SEC requires a contact in the User-Agent, so set your own in `.env.local` first (never commit it):

```bash
echo 'SEC_USER_AGENT="lookthrough personal research <you@example.com>"' >> .env.local
bun pipeline/funds/build.ts VTI VXUS SCHD   # add any fund tickers; re-run to refresh or add more
bun pipeline/funds/build.ts VT VTI FZROX    # the buy-and-hold funds you can compare yourself with
bun pipeline/funds/fees.ts                  # expense ratios of every US fund (about 400 MB of downloads)
```

The first run looks up each company's SEC industry code, which takes a few minutes; downloads are cached in `pipeline/funds/raw/`. Reports rarely give tickers, so companies are matched by name and ISIN; the few hundred left over are looked up on [OpenFIGI](https://www.openfigi.com), which is sent only ISINs from the reports. Each run also saves the S&P 500's current members from Wikipedia. The output is gitignored because a list of funds can say what someone holds; the app loads the whole file at once, so the host never learns which funds a user looks at.

## License

MIT, see [LICENSE](LICENSE).
