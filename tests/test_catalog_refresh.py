"""Catalog refresh policy tests."""

from __future__ import annotations

import json
import logging
from datetime import datetime, timedelta, timezone

from services.catalog.contracts import CatalogEvent, CatalogSnapshot, CompletenessStatus
from services.catalog.fanatics_markets import FanaticsCollectionResult
from services.catalog.refresh import run_fanatics_refresh, start_fanatics_refresh
from services.catalog.storage import CatalogStore


def _snapshot(sport: str) -> CatalogSnapshot:
    event = CatalogEvent(
        event_id=f"{sport}:event:1", sport=sport, league=sport,
        start_time="2026-09-19T18:00:00Z",
    )
    return CatalogSnapshot(
        snapshot_id=f"{sport}:snapshot:1", event=event,
        created_at="2026-09-19T12:00:00Z", as_of="2026-09-19T12:00:00Z",
        completeness=CompletenessStatus.PARTIAL,
    )


def test_refresh_registers_disabled_sports_without_persisting_their_events(tmp_path):
    store = CatalogStore(tmp_path / "catalog.db")
    job_id = start_fanatics_refresh(store, run_date="2026-09-19")
    assert job_id is not None

    class FakeCollector:
        def collect(self, *, run_date: str) -> FanaticsCollectionResult:
            assert run_date == "2026-09-19"
            return FanaticsCollectionResult((_snapshot("baseball"), _snapshot("tennis")), 0)

    run_fanatics_refresh(store, job_id=job_id, run_date="2026-09-19", collector_factory=FakeCollector)

    assert [event["event_id"] for event in store.list_events()] == ["baseball:event:1"]
    settings = {item["sport"]: item for item in store.list_sport_settings()}
    assert settings["tennis"]["enabled"] is False
    assert settings["tennis"]["retained_events"] == 0
    assert json.loads(store.get_job(job_id)["summary"])["skipped_by_sport"] == {"tennis": 1}


def test_unexpected_refresh_failure_records_diagnostic_identity_not_provider_text(tmp_path, caplog):
    store = CatalogStore(tmp_path / "catalog.db")
    job_id = start_fanatics_refresh(store, run_date="2030-01-01")
    assert job_id

    class BrokenCollector:
        def collect(self, *, run_date):
            raise RuntimeError("raw fixture detail")

    with caplog.at_level(logging.ERROR, logger="colmillo.catalog.refresh"):
        run_fanatics_refresh(store, job_id=job_id, run_date="2030-01-01", collector_factory=BrokenCollector)
    job = store.get_job(job_id)
    assert job["state"] == "failed"
    record, = [r for r in caplog.records if getattr(r, "job_id", None) == job_id]
    assert record.exception_type == "RuntimeError"
    assert "raw fixture detail" not in record.getMessage() + job["summary"]


def test_superseded_refresh_cannot_register_sports_or_publish_events(tmp_path):
    store = CatalogStore(tmp_path / "catalog.db")
    start = datetime(2030, 1, 1, 6, tzinfo=timezone.utc)
    run_date = start.date().isoformat()
    first = start_fanatics_refresh(store, run_date=run_date, now=start)
    assert first

    class SlowCollector:
        def collect(self, *, run_date):
            assert start_fanatics_refresh(store, run_date=run_date, now=start + timedelta(hours=1))
            return FanaticsCollectionResult((_snapshot("tennis"), _snapshot("baseball")), 0)

    run_fanatics_refresh(store, job_id=first, run_date=run_date, collector_factory=SlowCollector)
    assert store.list_events(include_disabled=True) == []
    assert "tennis" not in {setting["sport"] for setting in store.list_sport_settings()}
    assert store.get_job(first)["state"] == "interrupted"
