"""Persistence tests for the local sports catalog."""

import sqlite3
from contextlib import closing
from dataclasses import replace
from unittest.mock import patch

import pytest

from services.catalog.contracts import (
    CatalogEvent,
    CatalogSnapshot,
    CompletenessStatus,
    PredictionMarketObservation,
    SourceObservation,
)
from services.catalog.storage import CatalogStore


def make_snapshot(snapshot_id="snapshot-1", created_at="2026-09-11T12:00:00+00:00"):
    event = CatalogEvent("nfl:event:1", "nfl", "nfl", "2026-09-11T19:00:00Z")
    return CatalogSnapshot(
        snapshot_id, event, created_at, created_at,
        completeness=CompletenessStatus.COMPLETE,
        source_observations=(SourceObservation("obs-1", "fixture-provider", created_at),),
    )


def test_store_is_idempotent_and_preserves_immutable_snapshots(tmp_path):
    store = CatalogStore(tmp_path / "catalog.db")
    first = make_snapshot()
    store.save_snapshot(first)
    store.save_snapshot(first)
    store.save_snapshot(make_snapshot("snapshot-2", "2026-09-11T13:00:00+00:00"))
    assert store.get_snapshot("snapshot-1")["snapshot_id"] == "snapshot-1"
    assert store.get_latest_snapshot("nfl:event:1")["snapshot_id"] == "snapshot-2"
    assert store.health() == {"available": True, "path": str(tmp_path / "catalog.db"),
                              "events": 1, "snapshots": 2, "observations": 1}


def test_failed_snapshot_rolls_back_event_observations_and_new_sport(tmp_path):
    store = CatalogStore(tmp_path / "catalog.db")
    snapshot = make_snapshot()
    snapshot = replace(snapshot, event=replace(snapshot.event, sport="tennis"))
    with closing(sqlite3.connect(store.path)) as connection:
        connection.execute("""CREATE TRIGGER reject_snapshot BEFORE INSERT ON catalog_snapshots
                              BEGIN SELECT RAISE(ABORT, 'snapshot rejected'); END""")

    with pytest.raises(sqlite3.IntegrityError, match="snapshot rejected"):
        store.save_snapshot(snapshot)

    assert store.list_events(include_disabled=True) == []
    assert store.health()["observations"] == 0
    assert not any(row["sport"] == "tennis" for row in store.list_sport_settings())


def test_replaying_snapshot_does_not_rewind_current_event_or_provenance(tmp_path):
    store = CatalogStore(tmp_path / "catalog.db")
    first = make_snapshot()
    later = replace(
        make_snapshot("snapshot-2", "2026-09-11T23:00:00+00:00"),
        event=replace(first.event, status="final"),
    )
    store.save_snapshot(first)
    store.save_snapshot(later)
    store.save_snapshot(first)

    assert store.list_events()[0]["status"] == "final"
    with closing(sqlite3.connect(store.path)) as connection:
        observed_at, = connection.execute("SELECT observed_at FROM catalog_observations").fetchone()
    assert observed_at == later.created_at


def test_event_listing_filters_and_paginates(tmp_path):
    store = CatalogStore(tmp_path / "catalog.db")
    store.save_snapshot(make_snapshot())
    soccer = CatalogEvent("soccer:event:1", "soccer", "epl", "2026-09-12T18:00:00Z")
    store.upsert_event(soccer)
    assert [event["event_id"] for event in store.list_events(sport="soccer")] == ["soccer:event:1"]
    assert store.list_events(limit=1, offset=1)[0]["event_id"] == "soccer:event:1"


def test_discovery_cache_write_expires_old_keys_without_evicting_live_results(tmp_path):
    store = CatalogStore(tmp_path / "catalog.db")
    for key, created, expires in [
        ("old-version", "2030-01-01", "2030-01-02"),
        ("live", "2030-01-01", "2030-01-03"), ("new", "2030-01-02", "2030-01-03"),
    ]:
        store.save_discovery_cache(cache_key=key, response={"key": key}, confidence="high",
                                   created_at=created, expires_at=expires)
    assert not store.clear_discovery_cache("old-version")
    assert store.get_discovery_cache("live", now="2030-01-02")["key"] == "live"
    assert store.get_discovery_cache("new", now="2030-01-02")["key"] == "new"


@pytest.mark.parametrize(("include_disabled", "expected_id"), [(False, "c"), (True, "b")])
def test_event_page_decodes_only_returned_rows_after_visibility_and_date_filters(
    tmp_path, include_disabled, expected_id,
):
    store = CatalogStore(tmp_path / "catalog.db")
    day = "2026-09-12"
    for event_id, sport, start in [
        ("early", "nfl", "2026-09-11"), ("d", "nfl", day), ("c", "Ice Hockey", day),
        ("b", "nfl", day), ("a", "tennis", day), ("late", "nfl", "2026-09-13"),
    ]:
        store.upsert_event(CatalogEvent(event_id, sport, sport, start + "T18:00:00Z"))
    store.set_sport_enabled("ice-hockey", enabled=True)

    with patch.object(store, "_decode_snapshot", wraps=store._decode_snapshot) as decode:
        page = store.list_events(start_from=day, start_to="2026-09-13", limit=1, offset=1,
                                 include_disabled=include_disabled)

    assert [event["event_id"] for event in page] == [expected_id]
    assert decode.call_count == len(page)


def test_sport_policy_hides_retained_disabled_events_and_can_restore_them(tmp_path):
    store = CatalogStore(tmp_path / "catalog.db")
    tennis = CatalogEvent("tennis:event:1", "tennis", "tennis", "2026-09-12T18:00:00Z")
    store.upsert_event(tennis)

    settings = {item["sport"]: item for item in store.list_sport_settings()}
    assert settings["tennis"]["enabled"] is False
    assert settings["tennis"]["retained_events"] == 1
    assert store.list_events() == []

    store.set_sport_enabled("tennis", enabled=True)
    assert [event["event_id"] for event in store.list_events()] == ["tennis:event:1"]

    store.set_sport_enabled("tennis", enabled=False)
    assert store.list_events() == []


def test_league_priorities_are_seeded_and_can_be_changed(tmp_path):
    store = CatalogStore(tmp_path / "catalog.db")
    defaults = {(item["sport"], item["league"]): item["priority"] for item in store.list_league_priorities()}
    assert defaults[("soccer", "europa_league")] > defaults[("soccer", "mls")]
    assert len([key for key in defaults if key[0] == "soccer"]) >= 20
    assert {"olympics", "fiba_world_cup"}.issubset({key[1] for key in defaults if key[0] == "basketball"})
    assert {"world_baseball_classic", "premier12"}.issubset({key[1] for key in defaults if key[0] == "baseball"})

    saved = store.set_league_priority("soccer", "Liga MX", priority=92)
    assert saved["league"] == "liga_mx"
    priorities = {(item["sport"], item["league"]): item["priority"] for item in store.list_league_priorities()}
    assert priorities[("soccer", "liga_mx")] == 92
    assert store.delete_league_priority("soccer", "liga_mx") is True


def test_prediction_market_observations_are_persisted_separately_from_fields(tmp_path):
    store = CatalogStore(tmp_path / "catalog.db")
    snapshot = make_snapshot()
    snapshot = CatalogSnapshot(
        snapshot.snapshot_id, snapshot.event, snapshot.created_at, snapshot.as_of,
        prediction_markets=(PredictionMarketObservation(
            market_id="market-1", market_type="moneyline", selection="Home",
            displayed_price="52%", volume="1000", status="available",
            observed_at=snapshot.created_at, source_url="https://fanaticsmarkets.com/",
        ),),
    )

    store.save_snapshot(snapshot)

    persisted = store.get_snapshot(snapshot.snapshot_id)
    assert persisted["prediction_markets"][0]["displayed_price"] == "52%"
