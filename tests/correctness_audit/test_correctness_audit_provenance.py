"""Correctness audit: data provenance and fabricated inputs across sports.

Each test names its finding (AUD-xx) from
docs/audits/2026-12-31-correctness-audit-phase-two.md. Defects that need a
product or scoring decision are expressed as the invariant the product should
meet and marked ``xfail``; ``strict=True`` where the code belongs to the pick
pipeline, ``strict=False`` where the fix belongs to another branch's files.
Characterization tests pin current policy so any change to it is deliberate.
"""

from __future__ import annotations

from typing import Any

import pytest

import dependency_bundle
from basketball_prop_lines_adapter import BasketballPropLinesAdapter
from collect_match_inputs import (
    DeterministicFixtureProvider,
    DeterministicLineupProvider,
    DeterministicOddsProvider,
    DeterministicWeatherProvider,
    MatchInputRequest,
    collect_inputs,
)
from llm_lineup_provider import LLMLineupProvider
from missing_input_enrichment import pick_input_provenance
from mlb_prop_lines_adapter import MLBPropLinesAdapter
from score_player_props import score_props
from tests.conftest import REPO_ROOT, sample_match_inputs
from tests.correctness_audit.catalog_fakes import StaticOddsProvider

ARSENAL_LIVERPOOL = MatchInputRequest(
    home_team="Arsenal", away_team="Liverpool", match_date="2026-05-03", competition="Premier League"
)

AUD_01 = (
    "AUD-01: without THE_ODDS_API_KEY the default odds adapter replays sample data, "
    "inventing sportsbook-attributed lines. Fix belongs to services/catalog (other branch)."
)


class _StaticLineupLLM:
    """Stands in for the search-grounded LLM behind the soccer lineup provider."""

    last_sources: list[Any] = []
    last_grounding_metadata = None

    def generate_structured(self, *, system_prompt: str, user_prompt: str, schema: dict) -> dict:
        def player(name: str, team: str, role: str, passes: float, shots: float) -> dict:
            return {
                "player_name": name, "team": team, "role_tag": role, "expected_minutes": 88,
                "substitution_risk": "low", "expected_passes_per_game": passes, "expected_shots_per_game": shots,
            }

        lineup = {"formation": "4-3-3", "starters": [f"Starter {n}" for n in range(11)], "injuries": [], "suspensions": []}
        return {
            "teams": {"home": lineup, "away": lineup},
            "players": [
                player("Home CM", "home", "CM", 64.0, 1.2), player("Home ST", "home", "ST", 22.0, 3.4),
                player("Home CB", "home", "CB", 71.0, 1.0), player("Away CM", "away", "CM", 58.0, 1.1),
                player("Away ST", "away", "ST", 19.0, 2.9), player("Away CB", "away", "CB", 66.0, 1.0),
            ],
        }


@pytest.mark.xfail(strict=True, reason=(
    "AUD-07: the production soccer bundle always wires DeterministicWeatherProvider and the "
    "report shows its constant weather as a successful provider lookup."
))
def test_audit_soccer_bundle_weather_is_not_reported_as_a_real_lookup(monkeypatch):
    # Arrange
    monkeypatch.setenv("GEMINI_API_KEY", "test-placeholder")
    wired: dict[str, Any] = {}
    monkeypatch.setattr(dependency_bundle, "collect_inputs", lambda request, **providers: wired.update(providers))
    deps = dependency_bundle.build_dependency_bundle(use_llm=False, llm_provider=None, llm_model=None)
    deps["collect_inputs"](ARSENAL_LIVERPOOL)

    # Act: the LLM providers are external I/O, so deterministic stand-ins replace them.
    payload = collect_inputs(
        ARSENAL_LIVERPOOL,
        fixture_provider=DeterministicFixtureProvider(),
        lineup_provider=DeterministicLineupProvider(),
        odds_provider=DeterministicOddsProvider(),
        weather_provider=wired["weather_provider"],
        allow_fixture_fallback=wired["allow_fixture_fallback"],
    )

    # Assert
    weather_status = payload["validation"]["provider_status"]["weather"]
    assert weather_status["fallback_used"] or not weather_status["success"]


def test_audit_soccer_market_agreement_is_shared_by_every_prop_candidate():
    """AUD-08, policy pinned: "market agreement" is the spread of match-result odds, not the prop's."""
    # Arrange
    match_inputs = sample_match_inputs()

    # Act
    agreement = {c["market_agreement_score"] for c in score_props(match_inputs=match_inputs)}
    match_inputs["market"]["sportsbook_snapshots"][0]["odds_decimal"] = 2.1
    widened = {c["market_agreement_score"] for c in score_props(match_inputs=match_inputs)}

    # Assert
    assert len(agreement) == 1
    assert len(widened) == 1
    assert widened != agreement


def test_audit_soccer_llm_lineup_lines_are_derived_from_projections():
    """AUD-09, policy pinned: LLM-path lines are 90% of the model's own projection, so every pick is an over."""
    # Arrange
    lineup_provider = LLMLineupProvider(client=_StaticLineupLLM())

    # Act
    payload = collect_inputs(
        ARSENAL_LIVERPOOL,
        fixture_provider=DeterministicFixtureProvider(),
        lineup_provider=lineup_provider,
        odds_provider=DeterministicOddsProvider(),
        weather_provider=DeterministicWeatherProvider(),
        allow_fixture_fallback=False,
    )
    candidates = score_props(match_inputs=payload)

    # Assert
    for player in payload["players"]:
        assert player["market_lines"]["passes"] == round(player["expected_passes_baseline"] * 0.9, 1)
        assert player["market_lines"]["shots"] == round(player["expected_shots_baseline"] * 0.9, 1)
    assert {candidate["direction"] for candidate in candidates} == {"over"}


@pytest.mark.xfail(strict=True, reason=(
    "AUD-08: the basketball adapter reports market_agreement=1.0 for a line seen at one sportsbook."
))
def test_audit_basketball_single_source_line_does_not_claim_full_market_agreement():
    # Arrange
    provider = StaticOddsProvider(
        [{"player_name": "Jalen Brunson", "market": "points", "line": 27.5, "bookmaker": "FanDuel"}]
    )

    # Act
    lines = BasketballPropLinesAdapter(provider=provider).get_prop_lines(
        players=[{"player_name": "Jalen Brunson", "team": "New York Knicks"}], markets=("points",)
    )

    # Assert
    points = lines["Jalen Brunson"]["points"]
    assert len(points["sources"]) == 1
    assert points["market_agreement"] is None or points["market_agreement"] < 1.0


@pytest.mark.xfail(strict=True, reason=(
    "AUD-06: pick_input_provenance labels every player and line without recorded "
    "provenance as 'official', including replayed sample lines."
))
def test_audit_input_provenance_without_evidence_is_not_labelled_official():
    # Act
    provenance = pick_input_provenance({"players": [], "lines": {}}, player="Aaron Judge", market="hits")

    # Assert
    assert provenance["line"]["source"] != "official"
    assert provenance["player"]["source"] != "official"


@pytest.mark.xfail(strict=False, reason=AUD_01)
def test_audit_mlb_default_odds_adapter_invents_no_line_for_an_unknown_player(monkeypatch):
    # Arrange
    monkeypatch.delenv("THE_ODDS_API_KEY", raising=False)

    # Act
    result = MLBPropLinesAdapter().get_prop_lines(
        game_pk=777001, home_team="Chicago Cubs", away_team="St. Louis Cardinals",
        date="2026-07-01", players=["Imaginary Player"],
    )

    # Assert
    assert [line for line in result.prop_lines if line.player_name == "Imaginary Player"] == []


@pytest.mark.xfail(strict=False, reason=AUD_01)
def test_audit_mlb_default_odds_adapter_returns_no_lines_from_another_game(monkeypatch):
    # Arrange
    monkeypatch.delenv("THE_ODDS_API_KEY", raising=False)

    # Act
    result = MLBPropLinesAdapter().get_prop_lines(
        game_pk=777001, home_team="Chicago Cubs", away_team="St. Louis Cardinals", date="2026-07-01"
    )

    # Assert
    assert result.prop_lines == []


@pytest.mark.xfail(strict=False, reason=AUD_01)
def test_audit_basketball_default_odds_adapter_invents_no_line_for_an_unknown_player(monkeypatch):
    # Arrange
    monkeypatch.delenv("THE_ODDS_API_KEY", raising=False)

    # Act
    lines = BasketballPropLinesAdapter().get_prop_lines(
        players=[{"player_name": "Imaginary Guard", "team": "Utah Jazz"}], markets=("points",)
    )

    # Assert
    assert "Imaginary Guard" not in (lines or {})


def test_audit_env_example_documents_the_odds_api_key_and_replay_behaviour():
    # Act
    env_example = (REPO_ROOT / ".env.example").read_text(encoding="utf-8")

    # Assert
    assert "# THE_ODDS_API_KEY=" in env_example
    assert "not real sportsbook offers" in env_example
