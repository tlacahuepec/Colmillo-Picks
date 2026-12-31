from datetime import datetime, timezone

from services.catalog.contracts import CatalogEvent, CatalogField, CatalogSnapshot
from services.catalog.read_service import CatalogFirstReader


def test_catalog_reader_uses_fresh_local_snapshot_without_refresh():
    snapshot = CatalogSnapshot(
        "s1", CatalogEvent("nfl:event:1", "nfl", "nfl", "2026-09-11T18:00:00Z"),
        "2026-09-11T11:50:00Z", "2026-09-11T11:50:00Z",
        fields=(CatalogField("markets", {}, "2026-09-11T11:50:00Z"),),
    )
    refreshes = []
    result = CatalogFirstReader(
        lookup=lambda *args: snapshot,
        refresh=lambda *args: refreshes.append(args),
    ).read(sport="nfl", home_team="A", away_team="B", event_date="2026-09-11",
           requested_resources=(), now=datetime(2026, 9, 11, 12, tzinfo=timezone.utc))
    assert result.source == "catalog"
    assert result.refresh_resources == ()
    assert refreshes == []


def test_catalog_reader_refreshes_only_stale_resources():
    snapshot = CatalogSnapshot(
        "s1", CatalogEvent("nfl:event:1", "nfl", "nfl", "2026-09-11T18:00:00Z"),
        "2026-09-11T10:00:00Z", "2026-09-11T10:00:00Z",
        fields=(CatalogField("markets", {}, "2026-09-11T10:00:00Z"),),
    )
    calls = []
    result = CatalogFirstReader(
        lookup=lambda *args: snapshot,
        refresh=lambda *args: calls.append(args) or snapshot,
    ).read(sport="nfl", home_team="A", away_team="B", event_date="2026-09-11",
           requested_resources=("lineups",), now=datetime(2026, 9, 11, 12, tzinfo=timezone.utc))
    assert result.source == "refreshed"
    assert calls[0][-1] == ("lineups", "markets")


def test_requested_fresh_fields_do_not_trigger_provider_calls():
    now = datetime(2026, 9, 11, 12, tzinfo=timezone.utc)
    snapshot = CatalogSnapshot(
        "s1", CatalogEvent("nfl:event:1", "nfl", "nfl", "2026-09-11T18:00:00Z"),
        now.isoformat(), now.isoformat(),
        fields=(CatalogField("markets.moneyline", -110, now.isoformat()),),
    )
    calls = []
    reader = CatalogFirstReader(lookup=lambda *_: snapshot, refresh=lambda *args: calls.append(args))
    match = dict(sport="nfl", home_team="A", away_team="B", event_date="2026-09-11", now=now)
    fresh = reader.read(**match, requested_resources=("markets", "markets.moneyline"))
    assert (fresh.source, fresh.refresh_resources, calls) == ("catalog", (), [])
    partial = reader.read(**match, requested_resources=("markets.moneyline", "markets.spread"))
    assert partial.refresh_resources == ("markets.spread",)
    assert [call[-1] for call in calls] == [("markets.spread",)]


def test_explicitly_incomplete_resource_is_not_treated_as_a_fresh_hit():
    now = datetime(2026, 9, 11, 12, tzinfo=timezone.utc)
    snapshot = CatalogSnapshot(
        "s", CatalogEvent("e", "nfl", "nfl", now.isoformat()), now.isoformat(), now.isoformat(),
        fields=(CatalogField("markets.home", -110, now.isoformat()),), missing_fields=("markets",),
    )
    result = CatalogFirstReader(lookup=lambda *_: snapshot).read(
        sport="nfl", home_team="A", away_team="B", event_date="2026-09-11",
        requested_resources=("markets",), now=now,
    )
    assert (result.source, result.refresh_resources) == ("catalog_stale", ("markets",))


def test_missing_descendant_invalidates_requested_groups_but_not_a_known_sibling():
    now = datetime(2026, 9, 11, 12, tzinfo=timezone.utc)
    snapshot = CatalogSnapshot(
        "s", CatalogEvent("e", "nfl", "nfl", now.isoformat()), now.isoformat(), now.isoformat(),
        fields=(CatalogField("markets.live.moneyline", -110, now.isoformat()),),
        missing_fields=("markets.live.spread",),
    )
    reader = CatalogFirstReader(lookup=lambda *_: snapshot)
    match = dict(sport="nfl", home_team="A", away_team="B", event_date="2026-09-11", now=now)
    for group in ("markets", "markets.live"):
        result = reader.read(**match, requested_resources=(group,))
        assert (result.source, result.refresh_resources) == ("catalog_stale", (group,))
    assert reader.read(**match, requested_resources=("markets.live.moneyline",)).source == "catalog"
