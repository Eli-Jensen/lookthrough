"""Reproduce the Fed's published 2025 net-worth medians/means from public microdata.

Targets
  A. Fed public-data Table 4 (scf2025_tables_public_nominal_historical.xlsx),
     built by the Fed from the same public microdata -> should match exactly.
  B. Bulletin Table 2 (scf26.pdf, "Changes in U.S. Family Finances from 2022 to
     2025"), built from INTERNAL data (unswapped, untrimmed weights) -> close only.

Writes reproduction.md (markdown tables) next to this file.
Run: uv run python -I reproduce.py
"""

from __future__ import annotations

import sys
from pathlib import Path

import openpyxl

sys.path.insert(0, str(Path(__file__).resolve().parent))  # run with python -I
import scf  # noqa: E402

XLSX = scf.RAW / "scf2025_tables_public_nominal_historical.xlsx"

# Table-4 section header -> (extract variable, number of categories 1..k)
SECTIONS = {
    "Percentile of income": ("INCCAT", 6),
    "Age of reference person (years)": ("AGECL", 6),
    "Family structure": ("FAMSTRUCT", 5),
    "Education of reference person": ("EDCL", 4),
    "Race or ethnicity of respondent": ("RACECL4", 4),
    "Current work status of reference person": ("OCCAT1", 4),
    "Current occupation of reference person": ("OCCAT2", 4),
    "Housing status": ("HOUSECL", 2),
    "Percentile of net worth": ("NWCAT", 5),
}

# Bulletin Table 2, 2025 column, thousands of 2025 dollars (scf26.pdf p.11).
BULLETIN = {
    "All families": (215.9, 1241.5),
    "Less than 35": (33.0, 135.4),
    "35–44": (155.6, 681.9),
    "45–54": (253.7, 1244.5),
    "55–64": (411.9, 1878.0),
    "65–74": (431.3, 1897.6),
    "75 or more": (504.9, 1962.2),
}


def fed_table4():
    ws = openpyxl.load_workbook(XLSX, read_only=True, data_only=True)["Table 4"]
    rows = list(ws.iter_rows(values_only=True))
    year_row = rows[2]
    col = year_row.index(2025)  # median col; mean is col+1
    out, section, k = [], None, 0
    for r in rows[5:]:
        label = (r[0] or "").strip()
        if not label or label.startswith("NOTE") or label.startswith("†"):
            continue
        if label == "All families":
            out.append((None, None, label, r[col], r[col + 1]))
        elif label in SECTIONS:
            section, k = label, 0
        elif section:
            k += 1
            out.append((section, k, label, r[col], r[col + 1]))
    return out


def fmt(x):
    return f"{x:,.1f}"


def main():
    d = scf.load()
    lines = ["## A. vs Fed public-data Table 4 (2025, thousands of $)", ""]
    lines.append("| Group | Fed median | Ours (pooled) | Ours (avg of 5) | Fed mean | Ours mean | n fam |")
    lines.append("|---|---:|---:|---:|---:|---:|---:|")
    worst_med = worst_mean = 0.0
    for section, code, label, fmed, fmean in fed_table4():
        sub = d if section is None else d[d[SECTIONS[section][0]] == code]
        med = scf.median(sub, "NETWORTH") / 1000
        avg = scf.median(sub, "NETWORTH", "avg") / 1000
        mn = scf.mean(sub, "NETWORTH") / 1000
        worst_med = max(worst_med, abs(round(med, 2) - fmed))
        worst_mean = max(worst_mean, abs(round(mn, 2) - fmean))
        name = label if section is None else f"{SECTIONS[section][0]}={code} {label}"
        lines.append(
            f"| {name} | {fmt(fmed)} | {fmt(med)} | {fmt(avg)} | {fmt(fmean)} | {fmt(mn)} | {scf.n_families(sub)} |"
        )
    lines += ["", f"Max |ours - Fed| (pooled median) = {worst_med:.3f}k; mean = {worst_mean:.3f}k", ""]

    lines += ["## B. vs Bulletin Table 2 (internal data, 2025, thousands of $)", ""]
    lines.append("| Group | Bulletin median | Ours (pooled) | Ours (avg of 5) | Bulletin mean | Ours mean |")
    lines.append("|---|---:|---:|---:|---:|---:|")
    for i, (label, (bmed, bmean)) in enumerate(BULLETIN.items()):
        sub = d if i == 0 else d[d["AGECL"] == i]
        lines.append(
            f"| {label} | {fmt(bmed)} | {fmt(scf.median(sub, 'NETWORTH') / 1000)} | "
            f"{fmt(scf.median(sub, 'NETWORTH', 'avg') / 1000)} | {fmt(bmean)} | {fmt(scf.mean(sub, 'NETWORTH') / 1000)} |"
        )
    text = "\n".join(lines) + "\n"
    (scf.HERE / "reproduction.md").write_text(text)
    print(text)


if __name__ == "__main__":
    main()
