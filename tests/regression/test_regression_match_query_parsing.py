"""Regression tests for match-query parsing and team-name normalization.

DEF-01: a bare hyphen was tried as the team separator before " vs " / " v ",
so hyphenated club names (Paris Saint-Germain, Al-Hilal) were split apart.
DEF-02: ``str.capitalize`` lowercased deliberate casing (PSG -> Psg).
"""

from __future__ import annotations

import pytest

from tests.conftest import load_script_module


@pytest.fixture(scope="module")
def pipeline():
    return load_script_module("run_match_pick_pipeline.py")


@pytest.fixture(scope="module")
def normalizers():
    return load_script_module("normalizers.py")


@pytest.mark.parametrize(
    ("query", "expected_teams"),
    [
        ("Paris Saint-Germain - Lyon 2026-05-03", ("Paris Saint-Germain", "Lyon")),
        ("psg vs saint-etienne 2026-05-03", ("Psg", "Saint-etienne")),
        ("Al-Hilal v Al-Nassr 2026-05-03", ("Al-Hilal", "Al-Nassr")),
        ("Real Madrid - Atletico-Madrid 2026-05-03", ("Real Madrid", "Atletico-Madrid")),
    ],
)
def test_parse_match_query_hyphenated_team_names_stay_intact(pipeline, query, expected_teams):
    # Act
    parsed = pipeline.parse_match_query(query)

    # Assert
    assert (parsed.home_team, parsed.away_team) == expected_teams
    assert parsed.match_date == "2026-05-03"


@pytest.mark.parametrize(
    ("query", "expected_teams"),
    [
        ("juve-milan 2026-05-03", ("Juve", "Milan")),
        ("juve -milan 2026-05-03", ("Juve", "Milan")),
        ("  juve   -   milan   2026-05-03  ", ("Juve", "Milan")),
    ],
)
def test_parse_match_query_unspaced_hyphen_still_separates_simple_names(pipeline, query, expected_teams):
    # Act
    parsed = pipeline.parse_match_query(query)

    # Assert
    assert (parsed.home_team, parsed.away_team) == expected_teams


@pytest.mark.parametrize(
    ("query", "expected_teams"),
    [
        ("PSG - Lyon 2026-05-03", ("PSG", "Lyon")),
        ("AC Milan vs RB Leipzig 2026-05-03", ("AC Milan", "RB Leipzig")),
        ("arsenal - liverpool 2026-05-03", ("Arsenal", "Liverpool")),
    ],
)
def test_parse_match_query_deliberate_capitalization_is_preserved(pipeline, query, expected_teams):
    # Act
    parsed = pipeline.parse_match_query(query)

    # Assert
    assert (parsed.home_team, parsed.away_team) == expected_teams


@pytest.mark.parametrize(
    ("raw_name", "expected"),
    [
        ("PSG", "PSG"),
        ("AC Milan", "AC Milan"),
        ("Paris Saint-Germain", "Paris Saint-Germain"),
        ("  bayern   munich ", "Bayern Munich"),
    ],
)
def test_normalize_team_name_deliberate_capitalization_is_preserved(normalizers, raw_name, expected):
    # Act
    normalized = normalizers.normalize_team_name(raw_name)

    # Assert
    assert normalized == expected


def test_parse_match_query_blank_team_is_rejected(pipeline):
    # Act / Assert
    with pytest.raises(ValueError, match="Team name cannot be empty"):
        pipeline.parse_match_query(" - milan 2026-05-03")
