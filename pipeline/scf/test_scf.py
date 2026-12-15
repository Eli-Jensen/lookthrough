"""Pins the SCF engine to the Fed's published 2025 figures.
Run: uv run python -I -m pytest -q   (from pipeline/scf; real-data tests skip if raw/ is absent)
"""

import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import scf  # noqa: E402


def test_wquantile_matches_fed_pctl_semantics():
    # first value whose cumulative weight share >= q
    x = np.array([5.0, 1.0, 3.0, 2.0])
    w = np.array([1.0, 1.0, 1.0, 1.0])
    assert scf.wquantile(x, w, 0.5)[0] == 2.0  # cum share 0.25,0.5 -> 2
    assert scf.wquantile(x, w, 0.51)[0] == 3.0
    assert scf.wquantile(x, np.array([1.0, 10.0, 1.0, 1.0]), 0.5)[0] == 1.0


needs_data = pytest.mark.skipif(not scf.EXTRACT_CSV.exists(), reason="SCF raw data not downloaded")


@pytest.fixture(scope="module")
def d():
    return scf.load()


@needs_data
def test_structure(d):
    assert len(d) == 21_800 and scf.n_families(d) == 4_360
    # WGT = X42001/5: the 5 stacked implicates sum to ~US families (Fed: 135.0M in 2025)
    assert 134e6 < d["WGT"].sum() < 136e6


@needs_data
def test_overall_median_net_worth(d):
    # Fed public-data Table 4: 216.1k; Bulletin Table 2 (internal data): 215.9k
    assert scf.median(d, "NETWORTH") == 216_100
    assert round(scf.mean(d, "NETWORTH") / 1000, 1) == 1232.0


@needs_data
@pytest.mark.parametrize(
    "agecl,fed_k", [(1, 32.82), (2, 156.0), (3, 254.67), (4, 411.34), (5, 431.9), (6, 504.6)]
)
def test_median_by_age_matches_fed_public_table(d, agecl, fed_k):
    assert round(scf.median(d[d["AGECL"] == agecl], "NETWORTH") / 1000, 2) == fed_k
