# SCF 2025 data spike (M0b), 2026-12-14

**Verdict: go.** The public microdata reproduces the Fed's own public-data tables **exactly**: all 41 groups, median and mean. We should ship trimmed microdata (about **237 KB brotli / 285 KB gzip**) and compute percentiles in the browser. Two plan changes follow:
1. **"3+ earners" can't be measured.** The SCF only records work status for the reference person and their spouse or partner. Offer **0 / 1 / 2 earners**.
2. **"~100 unweighted families" allows only about 3 filters.** Use a two-tier guard on effective sample size instead (§4).

## Files
| File | What |
|---|---|
| `scf.py` | Loader (summary extract + 9 derived fields from the full file), Fed-method `wquantile`/`median`/`mean`/`percentile_rank` |
| `reproduce.py` → `reproduction.md` | Our numbers vs Fed public Table 4 (41 rows) and vs Bulletin Table 2 |
| `cells.py` → `cells.md` | Earner counts, representative cells, all-combination sweep, median-precision bootstrap |
| `format.py` → `format.md`, `out/` | Both shipping formats built and measured, plus a round-trip check |
| `test_scf.py` | Pins the overall median ($216,100), the mean, and the 6 age-group medians; checks quantile semantics |
| `raw/` (gitignored) | Downloads, all from federalreserve.gov |

Run: `uv run python -I reproduce.py`, `cells.py`, `format.py`, `uv run python -I -m pytest -q` (9 pass).

## 1. Data downloaded (federalreserve.gov/econres/scfindex.htm)
- `scfp2025excel.zip`: Summary Extract, `SCFP2025.csv`, 21,800 rows × 362 vars (file dated 2026-11-17)
- `scfp2025s.zip`: the same extract as Stata `rscfp2025.dta`
- `scf2025s.zip`: **full public dataset**, `p25i6.dta`, 5,326 vars (needed for earners and 6-way marital status)
- `codebk2025.txt` (codebook), `bulletin.macro.txt` (the Fed's SAS that builds the extract), `scf2025_tables_public_nominal_historical.xlsx` (the Fed's tables from public data), `publications/files/scf26.pdf` (the Bulletin)

**Structure:** 4,360 families × 5 implicates. `Y1 = YY1*10 + implicate`. `WGT = X42001/5` (macro l.321), so all 21,800 rows together sum to 135.0M families.

## 2. Variable map
Extract variables are Fed-constructed. "Full" means the full public file, joined on `Y1`.

| Planned filter | Variable | Definition / notes |
|---|---|---|
| Age | `AGE` (=X14), 18–95 | Age of reference person, top-coded at 95. Fed groups: `AGECL` |
| Sex | `HHSEX` (=X8021), 1 M / 2 F | **Sex of the reference person.** Only 2.6% of married/partnered families have a female reference person (weighted), because the Fed's reference person is the man in mixed-sex couples. **Only offer the sex filter for singles.** |
| Marital | `MARRIED` (X8023∈{1,2}→1); full `X8023` | 2-way (married or living with partner / not), or 6-way: married, LWP, separated, divorced, widowed, never married |
| Earners | **derived**: full `X4100` (head), `X4700` (spouse/partner) | Earner = work-status recode 11–17, 96 (working now) or 20, 22, 24 (temporarily away, expecting to return). Gives 0/1/2. **3+ is not observable.** The household roster (X108… blocks, persons 3–12) has relationship, age, marital status, residence and financial dependence, but **no work status**. Wages (X5702) are a family total. The best proxy is "another adult (18+) in the family": 12.8% of families. Only 4.9% have that plus two working partners |
| Income | `INCOME` (X5729 + IRA/pension withdrawals) | Before-tax family income for **calendar 2024**. The Bulletin groups by "usual income" (`NORMINC`); the public tables group by `INCOME` (`INCCAT`) |
| Education | `EDCL` 1–4; `EDUC` (X5931) 15 levels | < HS / HS or GED / some college or associate / bachelor's+ |
| Kids | `KIDS` | Count of children of the reference person or partner in the roster (rel 4, 13; foster 36 isn't public) |
| Homeowner | `HOUSECL` 1/2 | Owns ranch, farm, mobile home, house, condo or co-op. Also `HOUSES` (home value) and `HOMEEQ` |

| Planned metric | Variable | Definition |
|---|---|---|
| Net worth | `NETWORTH` | `ASSET − DEBT` |
| Financial assets | `FIN` | LIQ+CDS+NMMF+STOCKS+BOND+RETQLIQ+SAVBND+CASHLI+OTHMA+OTHFIN |
| Retirement accounts | `RETQLIQ` | IRA/Keogh + DC (thrift) + future/current account-type pensions. Excludes DB pensions and Social Security |
| Debt | `DEBT` | Mortgages/HELOC + other residential + other LOC + credit cards + installment + other |
| Cash / liquid | `LIQ` (+ `CDS`) | Checking, savings, money market (deposit **and** funds), call accounts, prepaid. Plus CDs = our `CASH` |
| Stocks | `STOCKS` (direct only), `EQUITY` (total) | `EQUITY` adds stock funds, ½ of balanced funds, and equity inside retirement accounts, trusts and annuities. **Use `EQUITY/FIN` for "stock share".** It matches what look-through computes |
| Weight | `WGT` (= X42001/5) | |

Dollars are nominal 2025 for assets and debts (at the interview) and 2024 for income.

## 3. Reproduction: ours vs Fed (thousands of $; full 41-row table in `reproduction.md`)
**Method.** Stack all 5 implicates. Sort by value. Take the first value whose cumulative `WGT` share is ≥ q. This is the Fed's `%PCTL` macro (macro l.3961). Means are weighted over all rows.

The common alternative, averaging the 5 per-implicate medians, is **wrong** for matching the Fed. It gives 215.9 overall, which happens to equal the Bulletin's figure, but it misses the Fed's public cells by up to 6.8k (75+: 511.4 vs 504.6).

| Group | Fed public Table 4 | **Ours** | Bulletin T2 (internal data) | Ours, avg-of-5 (wrong) | Ours mean / Fed mean |
|---|---:|---:|---:|---:|---:|
| All families | 216.1 | **216.1** | 215.9 | 215.9 | 1,232.0 / 1,232.0 |
| < 35 | 32.82 | **32.82** | 33.0 | 32.6 | 135.7 / 135.72 |
| 35–44 | 156.0 | **156.0** | 155.6 | 154.8 | 669.3 / 669.31 |
| 45–54 | 254.67 | **254.67** | 253.7 | 251.6 | 1,243.6 / 1,243.61 |
| 55–64 | 411.34 | **411.34** | 411.9 | 411.5 | 1,871.0 / 1,871.02 |
| 65–74 | 431.9 | **431.9** | 431.3 | 429.8 | 1,870.9 / 1,870.92 |
| 75+ | 504.6 | **504.6** | 504.9 | 511.4 | 1,949.7 / 1,949.71 |

- **Public table: max difference 0.000k** across all 41 rows (income, age, family structure, education, race, work status, occupation, housing and NW percentile), for both medians and means.
- **Bulletin:** the $215,900 headline comes from the Fed's *internal* data. The codebook intro says public weights were outlier-trimmed and some values altered for disclosure. Public data can't hit it exactly. Our age medians are within 0.2–1.0k (≤0.6%) of the Bulletin.
- **Label for the app:** "Fed SCF 2025, public data; median net worth $216,100 (Fed's published figure from internal data: $215,900)."

## 4. Cell sizes (full output in `cells.md`)
"Families" = rows in cell / 5. Kish n_eff = (Σw)²/Σw², averaged over implicates. It is about 0.5–0.75 × families, because the SCF oversamples wealthy families and gives them small weights.

| Cell | Families | n_eff | Median NW |
|---|---:|---:|---:|
| 35–44 × married × 2 earners | 327 | 213 | 319k |
| 35–44 × married × 2 earners × $100–150k | **82** | 60 | 273k |
| 35–44 × married × 2 earners × $150–250k | 89 | 64 | 507k |
| 35–44 × married × 2 earners × $250k+ | 83 | 44 | 1,458k |
| 25–34 × single × 1 earner × $50–75k | 67 | 42 | 15k |
| 45–54 × married × kids × owner × BA+ | 238 | 119 | 1,238k |
| … + $150–250k | 47 | 30 | 725k |
| 55–64 × married × 1 earner × $100–150k × owner | 19 | 13 | 707k |
| Age < 25 (single filter) | 82 | 56 | 13k |

**Sweep over all 8 filters** (age 7 bands, sex, married, earners 0/1/2, income 7 bands, education 4, kids, home). The table shows the share of US families whose cell would pass each guard, by number of active filters:

| Active filters | ≥100 fam | ≥50 | ≥30 |
|---:|---:|---:|---:|
| 2 | 95% | 99% | 100% |
| 3 | 72% | 89% | 95% |
| 4 | 40% | 63% | 78% |
| 5 | 18% | 35% | 51% |
| 6+ | ≤8% | ≤16% | ≤26% |

**Precision.** A "you are here" percentile rank has roughly ±1.645·√(.25/n_eff), giving **±15 pp at n_eff 30, ±12 at 50, ±8 at 100, ±6 at 200**. Medians are much noisier. A family bootstrap on random cells gives a 90% half-width of ±60% of the median at 100 families and ±25% at 400. Wealth is heavy-tailed.

**Recommendation for the cell guard** (replaces "~100 unweighted families"):
- Gate on **n_eff**, not the raw count. The raw count flatters high-income cells: $250k+ has 83 families but n_eff 44.
- **n_eff ≥ 100:** show normally.
- **30 ≤ n_eff < 100:** show with a visible "rough, ±X pp" band, computed from the formula above.
- **< 30:** don't show. Suggest the one filter whose removal gives the largest n_eff (cheap to compute live with microdata).
- Lead with the **percentile rank** and keep the median as secondary context. Rank is the stable statistic.

## 5. Shipped format (built and measured in `format.py`)
| Option | Size raw | gzip -9 | **brotli -11** |
|---|---:|---:|---:|
| **A. Trimmed microdata, binary columnar** (21,800 rows: 8 uint8 filters, uint16 family id, float32 weight, 7 int32 metrics in $100) | 894 KB | 285 KB | **237 KB** |
| A′. Same as columnar JSON | 1,437 KB | 322 KB | 255 KB |
| B. Precomputed tables: every cube cell (each filter = level or "any") with ≥30 families, 23 quantiles × 7 metrics | 5,346 KB | 1,772 KB | 942 KB |

**Recommend A (microdata in the browser).**
- It's 4× smaller than B.
- It's exact: the round-trip with float32 weights and $100 rounding still gives 216,100 and 156,000.
- It supports **free age ranges**, 6-way marital status, n_eff and "which filter to widen", none of which B can do without blowing up in size.
- Compute should be trivial: filter plus sort of ≤21,800 numbers per metric (not timed in this spike).
- B's cube also bakes in fixed income/age bands. At 5 filters, 49% of families still land in a cell it can't show.
- Lazy-load the file on the Compare tab. Cloudflare Pages serves brotli.
- The pipeline writes `src/data/scf2025.bin` plus a small JSON header (column order, scales, source, version).
- Port `wquantile` / `percentile_rank` to `src/core/compare/` with the same tests: Table-4 fixtures, plus a tiny synthetic SCF sample in `fixtures/`.

## Caveats / follow-ups
- **Redistribution:** shipping a subset of the public file is presumably fine, since the Fed distributes it openly. Before launch, confirm the terms on federalreserve.gov's website-policies page and credit "Federal Reserve Board, 2025 Survey of Consumer Finances". This wasn't checked in this spike.
- **Precision is indicative.** Neither number above uses the Fed's replicate weights (`scf2025rw1s.zip`, 25 MB, not downloaded). If we want honest error bars, M5 can use replicate weights for a few anchor cells.
- **SCF unit:** the "family" is the primary economic unit (reference person, partner, and financially dependent relatives), not the household. The app should say "families like yours".
