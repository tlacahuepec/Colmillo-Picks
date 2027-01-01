"""Correctness audit: provider failure behaviour on the default paths.

Failures are injected only at external boundaries (an LLM lineup provider, the
odds feed and the StatsAPI collection service). Each check asks whether the
failure stops the run explicitly with its cause, or is disclosed when a
fallback is explicitly allowed, rather than being silently papered over.
"""

from __future__ import annotations

import logging
from typing import Any

import pytest

from baseball_module import BaseballDataQualityError, BaseballModule
from basketball_prop_lines_adapter import BasketballPropLinesAdapter
from collect_match_inputs import (
    DeterministicFixtureProvider,
    DeterministicOddsProvider,
    DeterministicWeatherProvider,
    MatchInputRequest,
    collect_inputs,
)
from provider_resolution import ProviderResolutionError
from services.catalog.providers import ProviderResult, ProviderStatus
from tests.correctness_audit.recorded_statsapi import recorded_collection_service

ARSENAL_LIVERPOOL = MatchInputRequest(
    home_team="Arsenal", away_team="Liverpool", match_date="2026-05-03", competition="Premier League"
)


class _TimingOutLineupProvider:
    def get_lineups_and_availability(self, fixture: dict[str, Any]) -> dict[str, Any]:
        raise TimeoutError("lineup provider timed out")


class _UnavailableOddsFeed:
    provider_name = "unavailable-odds"

    def fetch(self, request: Any) -> ProviderResult:
        return ProviderResult(
            provider=self.provider_name, status=ProviderStatus.UNAVAILABLE,
            retrieved_at="2026-06-15T18:00:00Z", facts={},
        )


class _UnreachableOddsFeed:
    provider_name = "unreachable-odds"

    def fetch(self, request: Any) -> ProviderResult:
        raise ConnectionError("odds feed unreachable")


def _collect_soccer(*, allow_fallback: bool) -> dict[str, Any]:
    return collect_inputs(
        ARSENAL_LIVERPOOL,
        fixture_provider=DeterministicFixtureProvider(),
        lineup_provider=_TimingOutLineupProvider(),
        odds_provider=DeterministicOddsProvider(),
        weather_provider=DeterministicWeatherProvider(),
        allow_fixture_fallback=allow_fallback,
    )


def test_audit_soccer_strict_mode_rejects_a_failed_lineup_provider_with_its_cause():
    # Act
    with pytest.raises(ProviderResolutionError) as raised:
        _collect_soccer(allow_fallback=False)

    # Assert
    lineup_status = raised.value.context.provider_status["lineup"]
    assert (lineup_status["success"], lineup_status["fallback_used"]) == (False, False)
    assert "timed out" in lineup_status["error_summary"]


def test_audit_soccer_fallback_mode_discloses_the_substituted_lineup():
    # Act
    payload = _collect_soccer(allow_fallback=True)

    # Assert
    lineup_status = payload["validation"]["provider_status"]["lineup"]
    assert (lineup_status["success"], lineup_status["fallback_used"]) == (False, True)


def test_audit_baseball_without_a_collection_service_fails_explicitly():
    # Act
    with pytest.raises(BaseballDataQualityError) as raised:
        BaseballModule().collect_inputs(
            home_team="New York Yankees", away_team="Boston Red Sox", match_date="2026-06-15"
        )

    # Assert
    assert raised.value.reason == "collection_service_unavailable"


@pytest.mark.parametrize("odds_feed", [_UnavailableOddsFeed(), _UnreachableOddsFeed()], ids=["unavailable", "unreachable"])
def test_audit_baseball_recorded_game_without_prop_lines_fails_explicitly(odds_feed):
    # Arrange
    module = BaseballModule(collection_service=recorded_collection_service(odds_provider=odds_feed))
    inputs = module.collect_inputs(
        home_team="New York Yankees", away_team="Boston Red Sox", match_date="2026-06-15", league="mlb"
    )

    # Act
    with pytest.raises(BaseballDataQualityError) as raised:
        module.score(inputs, markets=("hits",))

    # Assert
    assert raised.value.reason == "missing_prop_lines"


@pytest.mark.xfail(strict=True, reason=(
    "AUD-15: BasketballPropLinesAdapter catches every exception and returns None without "
    "logging it, so an outage looks the same as a game with no lines."
))
def test_audit_basketball_odds_feed_failure_is_logged(caplog):
    # Act
    with caplog.at_level(logging.WARNING):
        lines = BasketballPropLinesAdapter(provider=_UnreachableOddsFeed()).get_prop_lines(
            players=[{"player_name": "Jalen Brunson", "team": "New York Knicks"}], markets=("points",)
        )

    # Assert
    assert lines is None
    assert [record for record in caplog.records if record.levelno >= logging.WARNING]
