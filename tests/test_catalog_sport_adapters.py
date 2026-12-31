"""Tests for provider-backed catalog sport adapters."""

from datetime import datetime

import pytest

from services.catalog.contracts import Confidence, SourceObservation
from services.catalog.providers import ProviderResult, ProviderStatus
from services.catalog.read_service import CatalogFirstReader
from services.catalog.sport_adapters import (
    BasketballCatalogAdapter, MlbCatalogAdapter, NflCatalogAdapter, SoccerCatalogAdapter,
)


class FakeProvider:
    provider_name = "fixture"

    def __init__(self, facts):
        self.facts = facts

    def fetch(self, request):
        return ProviderResult(
            provider=self.provider_name, status=ProviderStatus.AVAILABLE,
            retrieved_at="2026-09-11T12:00:00Z", facts=self.facts,
            observation=SourceObservation(f"obs:{request.resource}", self.provider_name, "2026-09-11T12:00:00Z"),
        )


def test_soccer_adapter_normalizes_schedule_and_intelligence():
    adapter = SoccerCatalogAdapter(
        schedule_provider=FakeProvider({"matches": [{"id": "42", "home": "A", "away": "B", "start_time": "2026-09-11T18:00:00Z"}]}),
        providers={
            "lineups": FakeProvider({"lineups": [{"team_id": "a", "status": "confirmed", "players": [{"id": "p1", "name": "Player"}]}]}),
            "injuries": FakeProvider({"injuries": [{"player_id": "p2", "player": "Out", "status": "out"}]}),
            "markets": FakeProvider({"odds": {"home": 1.8}}),
        },
        clock=lambda: "2026-09-11T12:00:00Z",
    )
    event = adapter.discover("2026-09-11")[0]
    snapshot = adapter.normalize(event, adapter.collect(event))
    assert event.event_id == "soccer:event:42"
    assert len(snapshot.lineups) == 1
    assert len(snapshot.injuries) == 1
    assert snapshot.field("odds") is not None
    assert snapshot.missing_fields == ("form", "weather")
    assert adapter.validate(snapshot) == ["form", "weather"]


@pytest.mark.parametrize("adapter_type", [
    SoccerCatalogAdapter, BasketballCatalogAdapter, MlbCatalogAdapter, NflCatalogAdapter,
])
def test_irregular_lineup_preserves_known_team_without_inventing_players(adapter_type):
    adapter = adapter_type(
        schedule_provider=FakeProvider({"matches": [{"id": "1", "home": "A", "away": "B"}]}),
        providers={"lineups": FakeProvider({"lineups": [
            {"team": "A", "status": "confirmed", "players": ["Player A"]},
            {"team": "B", "status": "awaiting announcement", "players": "TBD"},
        ]})},
    )
    event, = adapter.discover("2030-01-01")
    snapshot = adapter.normalize(event, adapter.collect(event))
    known, uncertain = snapshot.lineups
    assert known.status == Confidence.CONFIRMED and known.players[0].display_name == "Player A"
    assert (uncertain.team_id, uncertain.status, uncertain.players) == ("B", Confidence.UNKNOWN, ())
    assert "lineups" in adapter.validate(snapshot)


@pytest.mark.parametrize("roster", [{}, {"players": []}])
def test_empty_roster_remains_refreshable_without_losing_the_opposing_lineup(roster):
    now = "2026-09-11T12:00:00Z"
    adapter = SoccerCatalogAdapter(
        schedule_provider=FakeProvider({"matches": [{"id": "1", "home": "A", "away": "B"}]}),
        providers={"lineups": FakeProvider({"lineups": [
            {"team": "A", "status": "confirmed", "players": ["Starter"]},
            {"team": "B", "status": "confirmed", **roster},
        ]})}, clock=lambda: now,
    )
    event, = adapter.discover("2026-09-11")
    snapshot = adapter.normalize(event, adapter.collect(event))
    calls = []
    reader = CatalogFirstReader(lookup=lambda *_: snapshot, refresh=lambda *args: calls.append(args[-1]))
    result = reader.read(sport="soccer", home_team="A", away_team="B", event_date="2026-09-11",
                         requested_resources=("lineups",), now=datetime.fromisoformat(now))
    assert result.source == "catalog_stale" and calls == [("lineups",)]
    assert result.snapshot.lineups[0].players[0].display_name == "Starter"
