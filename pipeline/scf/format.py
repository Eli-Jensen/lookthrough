"""Prototype the two shipping formats and measure their size -> format.md.

  A. Trimmed microdata: one row per family-implicate (21,800), only the filter
     fields + weight + metrics, columnar. Browser filters and computes exact
     Fed-method percentiles for ANY filter combo (custom age ranges included).
  B. Precomputed percentile tables: every cell of the filter cube (each filter =
     a level or "any") with >= MIN_FAM families, 23 quantile points per metric.

Writes out/ (gitignored) and prints sizes raw / gzip -9 / brotli -11.
Run: uv run python -I format.py
"""

from __future__ import annotations

import gzip
import itertools
import json
import sys
from pathlib import Path

import brotli
import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cells  # noqa: E402
import scf  # noqa: E402

OUT = scf.HERE / "out"
MIN_FAM = 30
QS = [0.01, 0.025] + [round(0.05 * i, 2) for i in range(1, 20)] + [0.975, 0.99]

# Shipped metrics (all from the Fed's summary extract; definitions in FINDINGS.md)
METRICS = {
    "nw": "NETWORTH",
    "fin": "FIN",
    "ret": "RETQLIQ",
    "debt": "DEBT",
    "inc": "INCOME",
    "cash": "CASH",  # LIQ + CDS
    "eq": "EQUITY",
}


def prep(d: pd.DataFrame) -> pd.DataFrame:
    d = d.copy()
    d["CASH"] = d["LIQ"] + d["CDS"]
    return d


def sizes(b: bytes) -> tuple[int, int, int]:
    return len(b), len(gzip.compress(b, 9)), len(brotli.compress(b, quality=11))


def microdata(d: pd.DataFrame) -> dict[str, bytes]:
    # Filters (uint8): age, sex, marital(6), earners(0-2), other adults, educ(EDCL), kids, home
    cols_u8 = {
        "age": d["AGE"], "sex": d["HHSEX"], "mar": d["MARITAL6"], "earn": d["EARNERS_HS"],
        "oth": d["OTHER_ADULTS"].clip(upper=9), "edu": d["EDCL"], "kids": d["KIDS"].clip(upper=9),
        "home": d["HOUSECL"],
    }
    u8 = np.stack([c.to_numpy().astype(np.uint8) for c in cols_u8.values()], axis=1)
    fam = d["YY1"].to_numpy().astype(np.uint16)  # 1..4360, for unweighted family counts
    w = d["WGT"].to_numpy().astype(np.float32)
    # Metrics in $100 units, int32 (max NW 3.5e9 -> 3.5e7 fits). Rows sorted by family.
    m = np.stack([np.round(d[v].to_numpy() / 100).astype(np.int32) for v in METRICS.values()], axis=1)
    # Column-major binary: better compression than row-major.
    binary = b"".join([u8.T.tobytes(), fam.tobytes(), w.tobytes(), m.T.tobytes()])
    js = json.dumps({
        "cols": list(cols_u8) + ["fam", "w"] + list(METRICS),
        "data": [u8[:, i].tolist() for i in range(u8.shape[1])] + [fam.tolist(), np.round(w, 3).tolist()]
        + [m[:, i].tolist() for i in range(m.shape[1])],
    }, separators=(",", ":")).encode()
    return {"micro.bin": binary, "micro.json": js}


def tables(d: pd.DataFrame) -> tuple[bytes, int]:
    d = cells.add_filters(d)
    W = d["WGT"].to_numpy()
    res = []
    for k in range(0, len(cells.FILTERS) + 1):
        for combo in itertools.combinations(cells.FILTERS, k):
            groups = [((), d)] if k == 0 else d.groupby(list(combo), observed=True)
            for key, g in groups:
                if len(g) / 5 < MIN_FAM:
                    continue
                key = key if isinstance(key, tuple) else (key,)
                row = {"f": dict(zip([c[2:] for c in combo], key)), "n": round(len(g) / 5)}
                for short, var in METRICS.items():
                    row[short] = [int(round(v / 100)) for v in scf.wquantile(g[var], g["WGT"], QS)]
                res.append(row)
    return json.dumps(res, separators=(",", ":")).encode(), len(res)


def main():
    OUT.mkdir(exist_ok=True)
    d = prep(scf.load())
    lines = ["| artifact | rows/cells | raw | gzip -9 | brotli -11 |", "|---|---:|---:|---:|---:|"]
    for name, b in microdata(d).items():
        (OUT / name).write_bytes(b)
        r, g, br = sizes(b)
        lines.append(f"| A. microdata `{name}` | {len(d):,} rows | {r / 1024:,.0f} KB | {g / 1024:,.0f} KB | {br / 1024:,.0f} KB |")
    tb, ncell = tables(d)
    (OUT / "tables.json").write_bytes(tb)
    r, g, br = sizes(tb)
    lines.append(f"| B. tables `tables.json` (cells >= {MIN_FAM} fam, {len(QS)} q x {len(METRICS)} metrics) | {ncell:,} cells | {r / 1024:,.0f} KB | {g / 1024:,.0f} KB | {br / 1024:,.0f} KB |")

    # Check: the shipped microdata (float32 weights, $100 ints) still reproduces the Fed medians
    b = (OUT / "micro.bin").read_bytes()
    n, nu8 = len(d), 8
    off = n * nu8 + n * 2
    w = np.frombuffer(b, np.float32, n, off)
    nw = np.frombuffer(b, np.int32, n, off + n * 4) * 100
    age = np.frombuffer(b, np.uint8, n, 0)
    lines += ["", f"Microdata round-trip: overall median NW = {scf.wquantile(nw, w, 0.5)[0]:,.0f}; "
              f"age 35-44 = {scf.wquantile(nw[(age >= 35) & (age < 45)], w[(age >= 35) & (age < 45)], 0.5)[0]:,.0f} "
              "(Fed public tables: 216,100 / 156,000)"]
    text = "\n".join(lines) + "\n"
    (scf.HERE / "format.md").write_text(text)
    print(text)


if __name__ == "__main__":
    main()
