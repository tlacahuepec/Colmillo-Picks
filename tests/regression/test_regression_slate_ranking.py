"""Regression tests for DEF-10: slate ranking robustness.

A NaN score became a NaN sort key, so Best Today ordering depended on input
order (the ranking contract promises determinism). ``risk_flags`` of ``None``
crashed candidate conversion and a bare string was split into characters.
"""

from __future__ import annotations

from itertools import permutations

import pytest

from slate_ranking import candidate_from_pick, rank_slate_candidates


def test_candidate_from_pick_nan_score_is_flagged_invalid():
    # Act
    candidate = candidate_from_pick(
        {"player": "Jalen Brunson", "market": "points", "score": float("nan")}, sport="basketball"
    )

    # Assert
    assert candidate is not None
    assert candidate.raw_score is None
    assert candidate.normalized_score == 0.0
    assert "invalid_score" in candidate.risk_flags


def test_rank_slate_candidates_nan_score_order_is_independent_of_input_order():
    # Arrange
    picks = [
        {"player": "Nan Score", "market": "points", "score": float("nan"), "confidence": "high"},
        {"player": "Best", "market": "points", "score": 0.9, "confidence": "high"},
        {"player": "Middle", "market": "points", "score": 0.5, "confidence": "high"},
    ]
    candidates = [candidate_from_pick(pick, sport="basketball") for pick in picks]

    # Act
    orderings = {
        tuple(candidate.player for candidate in rank_slate_candidates(list(order)))
        for order in permutations(candidates)
    }

    # Assert
    assert orderings == {("Best", "Middle", "Nan Score")}


@pytest.mark.parametrize(
    ("raw_flags", "expected_flags"),
    [(None, ()), ("injury_doubt", ("injury_doubt",)), (("a", "b"), ("a", "b"))],
)
def test_candidate_from_pick_non_list_risk_flags_are_normalized(raw_flags, expected_flags):
    # Arrange
    pick = {"player": "A", "market": "points", "score": 0.7, "explainability": {"risk_flags": raw_flags}}

    # Act
    candidate = candidate_from_pick(pick, sport="basketball")

    # Assert
    assert candidate is not None
    assert candidate.risk_flags == expected_flags
