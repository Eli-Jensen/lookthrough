# lookthrough (working name)

See exactly what you own across all your accounts, compare yourself to people like you, and estimate when you can retire. Your data is end-to-end encrypted, so even the people running the site can't read it.

**Status:** early development (milestone M0: technical spikes). Nothing is usable yet.

> Privacy by design: no real financial data ever lives in this repository. Users' data is encrypted in their own browser before it is stored anywhere.

- Plan: holdings breakdown (incl. cash equivalents and ETF look-through), net-worth history, peer comparison (Fed SCF 2025 + opt-in crowd data), retirement projection (math ported from [RetireMap](https://github.com/Eli-Jensen/retiremap)).
- Security design: [docs/security.md](docs/security.md)

## Develop

```bash
bun install
bun test          # unit tests (crypto vault, PQ ban check)
bun run lint      # Biome + classical-crypto ban check
bun run typecheck
bun run bench:argon2
```

## License

MIT, see [LICENSE](LICENSE).
