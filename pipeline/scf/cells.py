"""Unweighted cell sizes for the planned Compare filters -> cells.md.

Cell size = "families" = rows in cell / 5 (each family contributes one row per
implicate; imputed values can move a family across cells between implicates).
Also reported: distinct families touching the cell (YY1 count), always >= rows/5.
Run: uv run python -I cells.py
"""

from __future__ import annotations

import itertools
import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import scf  # noqa: E402

INC_EDGES = [-np.inf, 25e3, 50e3, 75e3, 100e3, 150e3, 250e3, np.inf]
INC_LABELS = ["<25k", "25-50k", "50-75k", "75-100k", "100-150k", "150-250k", "250k+"]
AGE_EDGES = [0, 25, 35, 45, 55, 65, 75, 200]
AGE_LABELS = ["<25", "25-34", "35-44", "45-54", "55-64", "65-74", "75+"]


def add_filters(d: pd.DataFrame) -> pd.DataFrame:
    d = d.copy()
    d["f_age"] = pd.cut(d["AGE"], AGE_EDGES, right=False, labels=AGE_LABELS)
    d["f_sex"] = d["HHSEX"].map({1: "M", 2: "F"})
    d["f_married"] = d["MARRIED"].map({1: "married/LWP", 2: "single"})
    d["f_earners"] = d["EARNERS_HS"].clip(upper=2).map({0: "0", 1: "1", 2: "2"})
    d["f_inc"] = pd.cut(d["INCOME"], INC_EDGES, right=False, labels=INC_LABELS)
    d["f_edu"] = d["EDCL"].map({1: "<HS", 2: "HS", 3: "some college", 4: "BA+"})
    d["f_kids"] = np.where(d["KIDS"] > 0, "kids", "no kids")
    d["f_home"] = d["HOUSECL"].map({1: "owner", 2: "renter"})
    return d


FILTERS = ["f_age", "f_sex", "f_married", "f_earners", "f_inc", "f_edu", "f_kids", "f_home"]


def kish(sub: pd.DataFrame) -> float:
    """Kish effective sample size, averaged over implicates: (sum w)^2 / sum w^2."""
    if sub.empty:
        return 0.0
    return float(np.mean([g.WGT.sum() ** 2 / (g.WGT**2).sum() for _, g in sub.groupby("IMP")]))


def cell_stats(d, conds):
    m = np.ones(len(d), bool)
    for k, v in conds.items():
        m &= (d[k] == v).to_numpy()
    sub = d[m]
    return len(sub) / 5, sub["YY1"].nunique(), sub["WGT"].sum(), sub


def main():
    d = add_filters(scf.load())
    out = []
    W = d["WGT"].sum()

    # 1. Earners distribution (head + spouse/partner) and 3rd-adult proxy
    out += ["## Earners (head + spouse/partner currently working)", ""]
    out += ["| earners | families (rows/5) | weighted % of US families |", "|---|---:|---:|"]
    for e in [0, 1, 2]:
        s = d[d["EARNERS_HS"] == e]
        out.append(f"| {e} | {len(s) / 5:,.0f} | {100 * s['WGT'].sum() / W:.1f}% |")
    s3 = d[(d["EARNERS_HS"] == 2) & (d["OTHER_ADULTS"] > 0)]
    s_any = d[d["OTHER_ADULTS"] > 0]
    out += [
        "",
        f"Families with >=1 other adult (18+) in the PEU: {len(s_any) / 5:,.0f} unweighted, "
        f"{100 * s_any['WGT'].sum() / W:.1f}% weighted. "
        f"Of those, with 2 working head/spouse (proxy '3+ earners possible'): "
        f"{len(s3) / 5:,.0f} unweighted, {100 * s3['WGT'].sum() / W:.1f}% weighted.",
        "",
    ]
    # Cross-check against the Fed's LF flag (head labor force) in the extract
    agree = (d["HEAD_EARNER"] == 1) <= (d["LF"] == 1)
    out.append(f"Head earner implies Fed LF=1 for {100 * agree.mean():.2f}% of rows "
               f"(LF=1 also includes unemployed/looking, so the reverse is not expected).")
    fem_married = d[(d["MARRIED"] == 1)]
    out += ["", f"Sex of reference person among married/LWP families: "
            f"{100 * fem_married.loc[fem_married.HHSEX == 2, 'WGT'].sum() / fem_married['WGT'].sum():.1f}% female (weighted). "
            "The Fed makes the man the reference person in mixed-sex couples, so a sex filter "
            "is only meaningful for singles.", ""]

    # 2. Representative combos
    examples = [
        {"f_age": "35-44", "f_married": "married/LWP", "f_earners": "2", "f_inc": "100-150k"},
        {"f_age": "35-44", "f_married": "married/LWP", "f_earners": "2", "f_inc": "150-250k"},
        {"f_age": "35-44", "f_married": "married/LWP", "f_earners": "2", "f_inc": "250k+"},
        {"f_age": "35-44", "f_married": "married/LWP", "f_earners": "2"},
        {"f_age": "25-34", "f_married": "single", "f_earners": "1", "f_inc": "50-75k"},
        {"f_age": "25-34", "f_married": "single", "f_sex": "F", "f_edu": "BA+"},
        {"f_age": "45-54", "f_married": "married/LWP", "f_kids": "kids", "f_home": "owner", "f_edu": "BA+"},
        {"f_age": "45-54", "f_married": "married/LWP", "f_kids": "kids", "f_home": "owner", "f_edu": "BA+", "f_inc": "150-250k"},
        {"f_age": "55-64", "f_married": "married/LWP", "f_earners": "1", "f_inc": "100-150k", "f_home": "owner"},
        {"f_age": "65-74", "f_married": "single", "f_sex": "F", "f_home": "owner"},
        {"f_age": "<25"},
        {"f_age": "35-44", "f_sex": "M", "f_married": "married/LWP", "f_earners": "2", "f_inc": "150-250k", "f_edu": "BA+", "f_kids": "kids", "f_home": "owner"},
    ]
    out += ["## Representative cells", "",
            "| filters | families (rows/5) | distinct families | Kish n_eff | weighted families (M) | median NW ($k) |",
            "|---|---:|---:|---:|---:|---:|"]
    for ex in examples:
        n, nd, w, sub = cell_stats(d, ex)
        med = scf.median(sub, "NETWORTH") / 1000 if len(sub) else float("nan")
        label = " × ".join(f"{k[2:]}={v}" for k, v in ex.items())
        out.append(f"| {label} | {n:,.0f} | {nd:,} | {kish(sub):,.0f} | {w / 1e6:.2f} | {med:,.0f} |")

    # 3. Sweep: for k active filters, share of non-empty cells (and of US families) passing guards
    out += ["", "## Sweep over all filter combinations", "",
            "For each number of active filters k, over every combination of k filters and every "
            "non-empty cell: share of cells with >= N families, and share of US families (weighted) "
            "who would land in a cell that passes.", "",
            "| k | cells | cells >=100 | cells >=50 | cells >=30 | US families in cell >=100 | >=50 | >=30 |",
            "|---:|---:|---:|---:|---:|---:|---:|---:|"]
    for k in range(1, len(FILTERS) + 1):
        ncell = n100 = n50 = n30 = 0
        p100 = p50 = p30 = 0.0
        ncombo = 0
        for combo in itertools.combinations(FILTERS, k):
            g = d.groupby(list(combo), observed=True).agg(rows=("YY1", "size"), w=("WGT", "sum"))
            fam = g["rows"] / 5
            ncell += len(g)
            n100 += (fam >= 100).sum(); n50 += (fam >= 50).sum(); n30 += (fam >= 30).sum()
            p100 += g.loc[fam >= 100, "w"].sum() / W
            p50 += g.loc[fam >= 50, "w"].sum() / W
            p30 += g.loc[fam >= 30, "w"].sum() / W
            ncombo += 1
        out.append(
            f"| {k} | {ncell:,} | {100 * n100 / ncell:.0f}% | {100 * n50 / ncell:.0f}% | {100 * n30 / ncell:.0f}% | "
            f"{100 * p100 / ncombo:.0f}% | {100 * p50 / ncombo:.0f}% | {100 * p30 / ncombo:.0f}% |"
        )

    # 4. Precision: family-level bootstrap of the median (resample whole families,
    # keeping their 5 implicate rows). Ignores the SCF's design (replicate weights),
    # so treat as indicative. 8 random cells per size, drawn from all families.
    rng = np.random.default_rng(0)
    out += ["", "## Median precision vs cell size (family bootstrap, 300 draws x 8 random cells per size)", "",
            "Random cells drawn from (a) all families and (b) families with income < $250k "
            "(no wealthy-oversample cases). Value = median over cells of the 90% bootstrap "
            "half-width divided by the cell median.", "",
            "| families | (a) all | (b) income < 250k |", "|---:|---:|---:|"]
    piv_v = d.pivot(index="YY1", columns="IMP", values="NETWORTH").to_numpy()
    piv_w = d.pivot(index="YY1", columns="IMP", values="WGT").to_numpy()
    inc_ok = d.groupby("YY1")["INCOME"].max().to_numpy() < 250e3

    def rel_halfwidth(pool, n):
        res = []
        for _ in range(8):
            fam = rng.choice(pool, n, replace=False)
            v, w = piv_v[fam], piv_w[fam]
            m = scf.wquantile(v.ravel(), w.ravel(), 0.5)[0]
            meds = []
            for _ in range(300):
                b = rng.integers(0, n, n)
                meds.append(scf.wquantile(v[b].ravel(), w[b].ravel(), 0.5)[0])
            lo, hi = np.percentile(meds, [5, 95])
            res.append((hi - lo) / 2 / max(abs(m), 1.0))
        return float(np.median(res))

    all_idx = np.arange(len(piv_v))
    sub_idx = all_idx[inc_ok]
    for n in [30, 50, 100, 200, 400]:
        out.append(f"| {n} | ±{rel_halfwidth(all_idx, n):.0%} | ±{rel_halfwidth(sub_idx, n):.0%} |")

    text = "\n".join(out) + "\n"
    (scf.HERE / "cells.md").write_text(text)
    print(text)


if __name__ == "__main__":
    main()
