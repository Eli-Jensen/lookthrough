## Earners (head + spouse/partner currently working)

| earners | families (rows/5) | weighted % of US families |
|---|---:|---:|
| 0 | 1,029 | 27.2% |
| 1 | 2,028 | 44.6% |
| 2 | 1,303 | 28.1% |

Families with >=1 other adult (18+) in the PEU: 682 unweighted, 12.8% weighted. Of those, with 2 working head/spouse (proxy '3+ earners possible'): 262 unweighted, 4.9% weighted.

Head earner implies Fed LF=1 for 100.00% of rows (LF=1 also includes unemployed/looking, so the reverse is not expected).

Sex of reference person among married/LWP families: 2.6% female (weighted). The Fed makes the man the reference person in mixed-sex couples, so a sex filter is only meaningful for singles.

## Representative cells

| filters | families (rows/5) | distinct families | Kish n_eff | weighted families (M) | median NW ($k) |
|---|---:|---:|---:|---:|---:|
| age=35-44 × married=married/LWP × earners=2 × inc=100-150k | 82 | 88 | 60 | 3.12 | 273 |
| age=35-44 × married=married/LWP × earners=2 × inc=150-250k | 89 | 94 | 64 | 3.15 | 507 |
| age=35-44 × married=married/LWP × earners=2 × inc=250k+ | 83 | 85 | 44 | 1.61 | 1,458 |
| age=35-44 × married=married/LWP × earners=2 | 327 | 327 | 213 | 10.45 | 319 |
| age=25-34 × married=single × earners=1 × inc=50-75k | 67 | 71 | 42 | 2.27 | 15 |
| age=25-34 × married=single × sex=F × edu=BA+ | 57 | 58 | 39 | 2.06 | 6 |
| age=45-54 × married=married/LWP × kids=kids × home=owner × edu=BA+ | 238 | 239 | 119 | 4.47 | 1,238 |
| age=45-54 × married=married/LWP × kids=kids × home=owner × edu=BA+ × inc=150-250k | 47 | 52 | 30 | 1.20 | 725 |
| age=55-64 × married=married/LWP × earners=1 × inc=100-150k × home=owner | 19 | 21 | 13 | 0.74 | 707 |
| age=65-74 × married=single × sex=F × home=owner | 118 | 118 | 84 | 4.56 | 426 |
| age=<25 | 82 | 82 | 56 | 5.85 | 13 |
| age=35-44 × sex=M × married=married/LWP × earners=2 × inc=150-250k × edu=BA+ × kids=kids × home=owner | 40 | 42 | 32 | 1.62 | 645 |

## Sweep over all filter combinations

For each number of active filters k, over every combination of k filters and every non-empty cell: share of cells with >= N families, and share of US families (weighted) who would land in a cell that passes.

| k | cells | cells >=100 | cells >=50 | cells >=30 | US families in cell >=100 | >=50 | >=30 |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 29 | 97% | 100% | 100% | 99% | 100% | 100% |
| 2 | 349 | 76% | 91% | 94% | 95% | 99% | 100% |
| 3 | 2,245 | 31% | 53% | 67% | 72% | 89% | 95% |
| 4 | 8,105 | 8% | 20% | 32% | 40% | 63% | 78% |
| 5 | 16,064 | 2% | 6% | 12% | 18% | 35% | 51% |
| 6 | 16,776 | 1% | 2% | 4% | 8% | 16% | 26% |
| 7 | 8,562 | 0% | 1% | 1% | 4% | 8% | 12% |
| 8 | 1,680 | 0% | 0% | 1% | 0% | 5% | 8% |

## Median precision vs cell size (family bootstrap, 300 draws x 8 random cells per size)

Random cells drawn from (a) all families and (b) families with income < $250k (no wealthy-oversample cases). Value = median over cells of the 90% bootstrap half-width divided by the cell median.

| families | (a) all | (b) income < 250k |
|---:|---:|---:|
| 30 | ±95% | ±101% |
| 50 | ±79% | ±90% |
| 100 | ±60% | ±53% |
| 200 | ±41% | ±31% |
| 400 | ±25% | ±26% |
