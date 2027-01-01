"""Regression test for DEF-09: one malformed MLB prop line discarded every line.

``float("N/A")`` raised inside the conversion loop and the adapter's outer
exception handler reported the provider as unavailable with zero lines, which
made baseball scoring reject the whole game for missing prop lines.
"""

from __future__ import annotations

from typing import Any

from mlb_prop_lines_adapter import MLBPropLinesAdapter
from services.catalog.providers import ProviderResult, ProviderStatus


class _StaticOddsProvider:
    """In-memory fake of the external odds catalog provider."""

    provider_name = "static-odds"

    def __init__(self, player_props: list[dict[str, Any]]) -> None:
        self._player_props = player_props

    def fetch(self, request: Any) -> ProviderResult:
        return ProviderResult(
            provider=self.provider_name,
            status=ProviderStatus.AVAILABLE,
            retrieved_at="2026-07-01T18:00:00Z",
            facts={"player_props": self._player_props},
        )


def test_get_prop_lines_malformed_line_is_skipped_and_valid_lines_are_kept():
    # Arrange
    provider = _StaticOddsProvider(
        [
            {"player_name": "Aaron Judge", "market": "hits", "line": 1.5},
            {"player_name": "Juan Soto", "market": "hits", "line": "N/A"},
            {"player_name": "Rafael Devers", "market": "total_bases", "line": "2.5"},
            {"player_name": "Gerrit Cole", "market": "strikeouts", "line": {"point": 6.5}},
        ]
    )
    adapter = MLBPropLinesAdapter(provider=provider)

    # Act
    result = adapter.get_prop_lines(
        game_pk=745001, home_team="New York Yankees", away_team="Boston Red Sox", date="2026-07-01"
    )

    # Assert
    assert result.meta.available is True
    assert [(line.player_name, line.market, line.line) for line in result.prop_lines] == [
        ("Aaron Judge", "hits", 1.5),
        ("Rafael Devers", "total_bases", 2.5),
    ]
