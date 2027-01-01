"""AUD-01: odds come from the live API or an explicitly requested replay, never a silent default.

Without ``THE_ODDS_API_KEY`` the adapter used to replay bundled sample games and
invent lines for any requested player, labelled as real sportsbook offers.
"""

from __future__ import annotations

import httpx
import pytest

from basketball_prop_lines_adapter import BasketballPropLinesAdapter
from mlb_prop_lines_adapter import MLBPropLinesAdapter
from services.catalog.odds_provider import TheOddsApiAdapter, TheOddsApiConfig
from services.catalog.providers import ProviderErrorCategory, ProviderRequest, ProviderStatus

CUBS_CARDINALS = ProviderRequest(
    sport="baseball",
    resource="odds",
    requested_at="2026-07-01T16:00:00Z",
    date="2026-07-01",
    parameters={"home_team": "Chicago Cubs", "away_team": "St. Louis Cardinals", "players": "Imaginary Player"},
)
YANKEES_RED_SOX_REPLAY = ProviderRequest(
    sport="baseball",
    resource="odds",
    requested_at="2025-05-24T12:00:00Z",
    parameters={"home_team": "New York Yankees", "away_team": "Boston Red Sox"},
)


@pytest.fixture(autouse=True)
def no_odds_api_key(monkeypatch):
    monkeypatch.delenv("THE_ODDS_API_KEY", raising=False)


def _network_forbidden(request: httpx.Request) -> httpx.Response:
    raise AssertionError(f"unexpected call to {request.url.host}")


def test_adapter_without_a_key_reports_missing_credentials_and_invents_nothing():
    # Act
    result = TheOddsApiAdapter().fetch(CUBS_CARDINALS)

    # Assert
    assert result.status is ProviderStatus.UNAVAILABLE
    assert result.error_category is ProviderErrorCategory.AUTHENTICATION
    assert result.retryable is False
    assert dict(result.facts) == {}


def test_explicit_replay_never_calls_the_live_api_even_when_a_key_is_set(monkeypatch):
    # Arrange
    monkeypatch.setenv("THE_ODDS_API_KEY", "test-placeholder")
    client = httpx.Client(transport=httpx.MockTransport(_network_forbidden))
    adapter = TheOddsApiAdapter(TheOddsApiConfig(replay=True), client=client)

    # Act
    result = adapter.fetch(YANKEES_RED_SOX_REPLAY)

    # Assert
    assert result.status is ProviderStatus.AVAILABLE
    assert result.quota_units == 0


def test_mlb_prop_lines_without_a_key_are_unavailable_and_invent_no_lines():
    # Act
    result = MLBPropLinesAdapter().get_prop_lines(
        game_pk=777001, home_team="Chicago Cubs", away_team="St. Louis Cardinals",
        date="2026-07-01", players=["Imaginary Player"],
    )

    # Assert
    assert result.meta.available is False
    assert result.meta.error_message == ProviderErrorCategory.AUTHENTICATION.value
    assert result.prop_lines == []


def test_basketball_prop_lines_without_a_key_are_unavailable():
    # Act
    lines = BasketballPropLinesAdapter().get_prop_lines(
        players=[{"player_name": "Imaginary Guard", "team": "Utah Jazz"}], markets=("points",)
    )

    # Assert
    assert lines is None
