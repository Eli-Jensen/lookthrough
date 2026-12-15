"""SCF 2025 loader + Fed-style weighted percentiles across the 5 implicates.

Method (matches the Fed's public-data tables exactly, see FINDINGS.md):
  * The public files hold 5 implicates per family (rows Y1 = YY1*10 + 1..5).
  * WGT in the summary extract is X42001/5 (bulletin.macro.txt line 321), so the
    5 implicates stacked sum to the US family count.
  * Quantile = sort ALL implicate rows together by value, take the first value
    whose cumulative weight share is >= q (the Fed's %PCTL macro, line 3961).
  * Mean = weighted mean over all implicate rows.

Run from pipeline/scf:  uv run python -I scf.py   (prints a quick sanity line)
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

HERE = Path(__file__).resolve().parent
RAW = HERE / "raw"
EXTRACT_CSV = RAW / "ex" / "SCFP2025.csv"  # summary extract (scfp2025excel.zip)
FULL_DTA = RAW / "ex" / "p25i6.dta"  # full public dataset (scf2025s.zip)
CACHE = RAW / "scf2025_merged.parquet"

# Household roster blocks for persons 3..12 (codebook lines 3337ff; same array
# the Fed uses for KIDS, bulletin.macro.txt line 408). Each block: relationship,
# sex (not public), age, marital, lives-here, financially-dependent.
ROSTER_START = [108, 114, 120, 126, 132, 202, 208, 214, 220, 226]

# X4100 / X4700 "current work status" recodes (codebook line 20595) counted as
# an earner: working now (11-17, 96) or with a job but temporarily away and
# expecting to return (20 laid off, 22 sick/maternity leave, 24 sabbatical).
EARNER_CODES = {11, 12, 13, 14, 15, 16, 17, 20, 22, 24, 96}

FULL_COLS = ["y1", "x4100", "x4700", "x8023", "x7001", "x5931"] + [
    f"x{s + k}" for s in ROSTER_START for k in (0, 2, 5)
]


def _derive_full(full: pd.DataFrame) -> pd.DataFrame:
    out = pd.DataFrame({"Y1": full["y1"].astype(int)})
    head = full["x4100"].isin(EARNER_CODES)
    spouse = full["x4700"].isin(EARNER_CODES)
    out["HEAD_EARNER"] = head.astype(int)
    out["SPOUSE_EARNER"] = spouse.astype(int)
    out["EARNERS_HS"] = out["HEAD_EARNER"] + out["SPOUSE_EARNER"]
    # Other PEU adults (age >= 18, financially dependent/shared = 1). The SCF
    # never asks whether they work, so this is only a proxy for a 3rd earner.
    other = np.zeros(len(full), dtype=int)
    for s in ROSTER_START:
        age = full[f"x{s + 2}"].to_numpy()
        dep = full[f"x{s + 5}"].to_numpy()
        other += ((age >= 18) & (dep == 1)).astype(int)
    out["OTHER_ADULTS"] = other
    out["MARITAL6"] = full["x8023"].astype(int)  # 1 married .. 6 never married
    out["PEU_SIZE"] = full["x7001"].astype(int)
    return out


def load(refresh: bool = False) -> pd.DataFrame:
    """Summary extract (362 Fed-defined vars) + a few derived fields from the
    full public file. One row per family-implicate; IMP in 1..5."""
    if CACHE.exists() and not refresh:
        return pd.read_parquet(CACHE)
    ext = pd.read_csv(EXTRACT_CSV)
    full = pd.read_stata(FULL_DTA, columns=FULL_COLS, convert_categoricals=False)
    df = ext.merge(_derive_full(full), on="Y1", how="left", validate="one_to_one")
    assert df["HEAD_EARNER"].notna().all(), "merge on Y1 failed"
    df["IMP"] = df["Y1"] - df["YY1"] * 10
    assert set(df["IMP"].unique()) == {1, 2, 3, 4, 5}
    df.to_parquet(CACHE, index=False)
    return df


def wquantile(x: np.ndarray, w: np.ndarray, qs) -> np.ndarray:
    """Fed %PCTL: first sorted value whose cumulative weight share >= q."""
    x = np.asarray(x, dtype=float)
    w = np.asarray(w, dtype=float)
    o = np.argsort(x, kind="stable")
    x, cw = x[o], np.cumsum(w[o])
    qs = np.atleast_1d(np.asarray(qs, dtype=float))
    idx = np.searchsorted(cw, qs * cw[-1] * (1 - 1e-12), side="left")
    return x[np.minimum(idx, len(x) - 1)]


def median(df: pd.DataFrame, var: str, method: str = "pooled") -> float:
    """method='pooled' = Fed public tables; 'avg' = mean of 5 implicate medians."""
    if method == "pooled":
        return float(wquantile(df[var], df["WGT"], 0.5)[0])
    return float(np.mean([wquantile(g[var], g["WGT"], 0.5)[0] for _, g in df.groupby("IMP")]))


def mean(df: pd.DataFrame, var: str) -> float:
    return float(np.average(df[var], weights=df["WGT"]))


def percentile_rank(df: pd.DataFrame, var: str, value: float) -> float:
    """Weighted share (0-100) of families below `value` (ties count half)."""
    x, w = df[var].to_numpy(float), df["WGT"].to_numpy(float)
    return float(100 * (w[x < value].sum() + 0.5 * w[x == value].sum()) / w.sum())


def n_families(df: pd.DataFrame) -> int:
    """Unweighted respondent families in a cell (distinct YY1, not rows)."""
    return int(df["YY1"].nunique())


if __name__ == "__main__":
    d = load()
    print(f"rows={len(d)} families={n_families(d)} pooled median NW={median(d, 'NETWORTH'):,.0f}")
