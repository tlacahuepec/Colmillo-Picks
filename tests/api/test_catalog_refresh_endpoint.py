"""Manual catalog-refresh endpoint tests."""

from __future__ import annotations

from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient

from services.api import db as db_module
from services.api import main as api_main
from services.catalog.contracts import CanonicalRef, CatalogEvent, CatalogSnapshot
from services.catalog.storage import CatalogStore


def test_catalog_refresh_queues_and_reports_completed_job(tmp_path, monkeypatch) -> None:
    db_module.configure_engine(f"sqlite:///{tmp_path / 'api.db'}")
    monkeypatch.setenv("COLMILLO_API_KEY", "test-key")
    monkeypatch.setenv("COLMILLO_CATALOG_DB", str(tmp_path / "catalog.db"))

    def complete(store, *, job_id: str, run_date: str) -> None:
        assert run_date == "2026-09-15"
        assert store.update_job(job_id, now="2026-09-15T00:00:01Z", state="success", summary='{"snapshots": 1}')

    monkeypatch.setattr(api_main, "run_fanatics_refresh", complete)
    client = TestClient(api_main.create_app())
    client.headers.update({"X-API-Key": "test-key"})

    response = client.post("/catalog/refresh", json={"date": "2026-09-15"})

    assert response.status_code == 202
    job = client.get(f"/catalog/jobs/{response.json()['job_id']}")
    assert job.status_code == 200
    assert job.json()["state"] == "success"
    assert job.json()["summary"] == {"snapshots": 1}


def test_catalog_refresh_rejects_invalid_date(tmp_path, monkeypatch) -> None:
    db_module.configure_engine(f"sqlite:///{tmp_path / 'api.db'}")
    monkeypatch.setenv("COLMILLO_API_KEY", "test-key")
    monkeypatch.setenv("COLMILLO_CATALOG_DB", str(tmp_path / "catalog.db"))
    client = TestClient(api_main.create_app())
    client.headers.update({"X-API-Key": "test-key"})

    response = client.post("/catalog/refresh", json={"date": "15-09-2026"})

    assert response.status_code == 422


def test_catalog_refresh_defaults_to_customer_calendar_day(tmp_path, monkeypatch) -> None:
    db_module.configure_engine(f"sqlite:///{tmp_path / 'api.db'}")
    monkeypatch.setenv("COLMILLO_API_KEY", "test-key")
    monkeypatch.setenv("COLMILLO_CATALOG_DB", str(tmp_path / "catalog.db"))
    monkeypatch.setenv("COLMILLO_TIMEZONE", "America/Chicago")
    monkeypatch.setattr(api_main, "run_fanatics_refresh", lambda *_args, **_kwargs: None)
    client = TestClient(api_main.create_app())
    client.headers.update({"X-API-Key": "test-key"})

    response = client.post("/catalog/refresh", json={})

    assert response.status_code == 202
    job = client.get(f"/catalog/jobs/{response.json()['job_id']}")
    assert job.json()["run_date"] == api_main._catalog_refresh_default_date()


def test_refresh_retry_keeps_both_job_urls_pollable(tmp_path, monkeypatch) -> None:
    db_module.configure_engine(f"sqlite:///{tmp_path / 'api.db'}")
    monkeypatch.setenv("COLMILLO_API_KEY", "test-key")
    monkeypatch.setenv("COLMILLO_CATALOG_DB", str(tmp_path / "catalog.db"))

    def fail(store, *, job_id: str, run_date: str) -> None:
        assert store.update_job(job_id, now=run_date, state="failed", summary="fixture failure")

    monkeypatch.setattr(api_main, "run_fanatics_refresh", fail)
    with TestClient(api_main.create_app(), headers={"X-API-Key": "test-key"}) as client:
        payload = {"date": "2030-01-01"}
        first = client.post("/catalog/refresh", json=payload)
        second = client.post("/catalog/refresh", json=payload)
        assert first.status_code == second.status_code == 202
        for attempt, job in enumerate((first, second), start=1):
            response = client.get(f"/catalog/jobs/{job.json()['job_id']}")
            assert response.status_code == 200
            assert (response.json()["attempt"], response.json()["summary"]) == (attempt, "fixture failure")


def test_catalog_settings_can_enable_a_discovered_sport(tmp_path, monkeypatch) -> None:
    db_module.configure_engine(f"sqlite:///{tmp_path / 'api.db'}")
    monkeypatch.setenv("COLMILLO_API_KEY", "test-key")
    origin = "https://ui.example.test"
    monkeypatch.setenv("COLMILLO_UI_ORIGIN", origin)
    monkeypatch.setenv("COLMILLO_CATALOG_DB", str(tmp_path / "catalog.db"))
    store = CatalogStore(tmp_path / "catalog.db")
    store.upsert_event(CatalogEvent("tennis:1", "tennis", "atp", "2026-09-15T18:00:00Z"))
    client = TestClient(api_main.create_app())
    client.headers.update({"Origin": origin})

    preflight = client.options("/catalog/settings/tennis", headers={
        "Access-Control-Request-Method": "PUT",
        "Access-Control-Request-Headers": "X-API-Key, Content-Type",
    })
    assert preflight.status_code == 200
    assert preflight.headers["access-control-allow-origin"] == origin
    client.headers.update({"X-API-Key": "test-key"})
    initial = client.get("/catalog/settings")
    assert initial.status_code == 200
    assert {item["sport"] for item in initial.json()["items"] if item["enabled"]} == {
        "baseball", "basketball", "nfl", "soccer"
    }

    assert client.get("/catalog/events").json()["items"] == []
    updated = client.put("/catalog/settings/tennis", json={"enabled": True})
    assert updated.status_code == 200
    assert updated.json() == {"sport": "tennis", "enabled": True}
    page = client.get("/catalog/events", params={"limit": 1}).json()
    assert [item["event_id"] for item in page["items"]] == ["tennis:1"]
    assert (page["limit"], page["offset"], page["catalog"]["events"]) == (1, 0, 1)


@pytest.mark.parametrize("primary", [True, False], ids=["preferred-path", "legacy-path"])
def test_slate_and_http_read_the_same_configured_snapshot(tmp_path, monkeypatch, primary):
    from unittest.mock import Mock
    from match_discovery import MatchDiscoveryClient

    db_module.configure_engine(f"sqlite:///{tmp_path / 'api.db'}")
    monkeypatch.setenv("COLMILLO_API_KEY", "test-key")
    monkeypatch.setenv("COLMILLO_CATALOG_READ_MODE", "shadow")
    monkeypatch.setattr(api_main, "_REPO_ROOT", tmp_path)
    path = tmp_path / "snapshots.db"
    monkeypatch.setenv("COLMILLO_CATALOG_DB_PATH", str(tmp_path / "other.db" if primary else path))
    if primary:
        monkeypatch.setenv("COLMILLO_CATALOG_DB", str(path))
    else:
        monkeypatch.delenv("COLMILLO_CATALOG_DB", raising=False)
    monkeypatch.setattr(MatchDiscoveryClient, "from_env", Mock(spec=MatchDiscoveryClient.from_env))
    now = datetime(2030, 1, 1, tzinfo=timezone.utc)
    event = CatalogEvent("nfl:e", "nfl", "nfl", now.isoformat(),
                         home_team=CanonicalRef("team", "home"), away_team=CanonicalRef("team", "away"))
    CatalogStore(path).save_snapshot(CatalogSnapshot("s", event, now.isoformat(), now.isoformat()))
    with TestClient(api_main.create_app(), headers={"X-API-Key": "test-key"}) as client:
        http = client.get("/catalog/events/nfl:e/snapshot")
        assert http.status_code == 200
    deps = api_main._build_slate_deps({"sports": ["nfl"]})
    result = deps.read_catalog(sport="nfl", home_team="home", away_team="away", event_date="2030-01-01", now=now)
    assert result.snapshot is not None and result.snapshot.snapshot_id == http.json()["snapshot_id"]
