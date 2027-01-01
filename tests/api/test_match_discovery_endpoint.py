"""Tests for the sport-aware match discovery API."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from services.api import db as db_module
from services.api import main as api_main


_TEST_API_KEY = "match-discovery-key"


@pytest.fixture(autouse=True)
def isolated_db(tmp_path, monkeypatch) -> None:
    db_module.configure_engine(f"sqlite:///{tmp_path / 'colmillo-discovery.db'}")
    monkeypatch.setenv("COLMILLO_RUNS_DB_PATH", str(tmp_path / "runs-ledger.db"))
    monkeypatch.setenv("COLMILLO_CATALOG_DB", str(tmp_path / "catalog.db"))


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("XAI_API_KEY", raising=False)
    monkeypatch.delenv("GROK_API_KEY", raising=False)
    monkeypatch.delenv("SOCCER_FIXTURE_LLM_API_KEY", raising=False)
    monkeypatch.delenv("COLMILLO_UI_ORIGIN", raising=False)
    monkeypatch.setenv("COLMILLO_API_KEY", _TEST_API_KEY)
    monkeypatch.setenv("COLMILLO_WORKER_MODE", "external")
    test_client = TestClient(api_main.create_app())
    test_client.headers.update({"X-API-Key": _TEST_API_KEY})
    return test_client


class _FakeDiscoveryClient:
    def __init__(self, response: dict) -> None:
        self._response = response
        self.calls: list[dict] = []

    def discover_matches(
        self,
        *,
        date_utc: str,
        sports: list[str],
        limit_per_sport: int,
        timezone: str | None = None,
    ) -> dict:
        self.calls.append({
            "date_utc": date_utc,
            "sports": sports,
            "limit_per_sport": limit_per_sport,
        })
        return self._response


def _api_response() -> dict:
    return {
        "date_utc": "2026-06-01",
        "generated_at_utc": "2026-06-01T12:00:00Z",
        "limit_per_sport": 3,
        "results": {
            "soccer": {
                "matches": [
                    {
                        "sport": "soccer",
                        "home_team": "Arsenal",
                        "away_team": "Liverpool",
                        "event_date": "2026-06-01",
                        "league": "premier_league",
                        "competition": "Premier League",
                        "kickoff_utc": "2026-06-01T19:00:00Z",
                        "importance": "high",
                        "notes": "Title-race leverage",
                        "source_provider": "fake",
                        "source_model": "fake-model",
                        "sources": [{"label": "fixture list", "url": "https://example.com"}],
                        "data_quality": {"confidence": "medium", "missing_fields": []},
                    }
                ],
                "error": None,
                "data_quality": {"status": "ok"},
            }
        },
    }


def test_post_matches_discover_returns_grouped_sport_matches(
    monkeypatch: pytest.MonkeyPatch,
    client: TestClient,
) -> None:
    fake_client = _FakeDiscoveryClient(_api_response())
    monkeypatch.setattr(api_main, "_build_match_discovery_client", lambda _: fake_client)

    response = client.post(
        "/matches/discover",
        json={
            "date": "2026-06-01",
            "sports": ["soccer"],
            "limit_per_sport": 3,
            "llm_provider": "gemini",
            "llm_model": "gemini-2.5-flash",
        },
    )

    assert response.status_code == 200
    body = response.json()
    assert body["results"]["soccer"]["matches"][0]["home_team"] == "Arsenal"
    assert body["results"]["soccer"]["matches"][0]["away_team"] == "Liverpool"
    assert body["results"]["soccer"]["matches"][0]["source_provider"] == "fake"
    assert body["results"]["soccer"]["matches"][0]["data_quality"]["confidence"] == "medium"
    assert fake_client.calls == [{
        "date_utc": "2026-06-01",
        "sports": ["soccer"],
        "limit_per_sport": 3,
    }]


def test_catalog_league_priority_can_be_saved_and_listed(client: TestClient) -> None:
    initial = client.get("/catalog/league-priorities")
    assert initial.status_code == 200
    assert any(item["league"] == "europa_league" for item in initial.json()["items"])

    updated = client.put(
        "/catalog/league-priorities",
        json={"sport": "soccer", "league": "Liga MX", "priority": 93},
    )
    assert updated.status_code == 200
    assert updated.json()["league"] == "liga_mx"
    assert updated.json()["priority"] == 93

    assert client.delete("/catalog/league-priorities/soccer/liga_mx").json() == {"deleted": True}


def test_post_matches_discover_returns_400_for_unsupported_sport(client: TestClient) -> None:
    response = client.post(
        "/matches/discover",
        json={"date": "2026-06-01", "sports": ["cricket"], "limit_per_sport": 3},
    )

    assert response.status_code == 400
    assert "cricket" in response.json()["detail"]


def test_post_matches_discover_validates_limit_per_sport(client: TestClient) -> None:
    response = client.post(
        "/matches/discover",
        json={"date": "2026-06-01", "sports": ["soccer"], "limit_per_sport": 11},
    )

    assert response.status_code == 422
    assert "limit_per_sport" in str(response.json()["detail"])


def test_post_matches_discover_preserves_partial_sport_errors(
    monkeypatch: pytest.MonkeyPatch,
    client: TestClient,
) -> None:
    response_payload = _api_response()
    response_payload["results"]["basketball"] = {
        "matches": [],
        "error": "provider timeout",
        "data_quality": {"status": "error"},
    }
    fake_client = _FakeDiscoveryClient(response_payload)
    monkeypatch.setattr(api_main, "_build_match_discovery_client", lambda _: fake_client)

    response = client.post(
        "/matches/discover",
        json={
            "date": "2026-06-01",
            "sports": ["soccer", "basketball"],
            "limit_per_sport": 3,
        },
    )

    assert response.status_code == 200
    body = response.json()
    assert body["results"]["soccer"]["matches"]
    assert body["results"]["basketball"]["matches"] == []
    assert body["results"]["basketball"]["error"] == "provider timeout"


def test_partial_provider_error_is_not_cached_and_can_recover(
    monkeypatch: pytest.MonkeyPatch,
    client: TestClient,
) -> None:
    failed = _api_response()
    failed["results"]["basketball"] = {"matches": [], "error": "invalid JSON", "data_quality": {"status": "error"}}
    recovered = _api_response()
    fake_client = _FakeDiscoveryClient(failed)
    monkeypatch.setattr(api_main, "_build_match_discovery_client", lambda _: fake_client)
    payload = {"date": "2026-06-01", "sports": ["soccer", "basketball"], "limit_per_sport": 3}

    first = client.post("/matches/discover", json=payload)
    fake_client._response = recovered
    second = client.post("/matches/discover", json=payload)

    assert first.status_code == 200
    assert first.json()["cache_status"] == "uncached"
    assert first.json()["cache_confidence"] == "partial"
    assert second.status_code == 200
    assert second.json()["cache_status"] == "refreshed"
    assert len(fake_client.calls) == 2


def test_unverified_discovery_is_not_cached_as_an_empty_schedule(
    monkeypatch: pytest.MonkeyPatch,
    client: TestClient,
) -> None:
    unverified = _api_response()
    unverified["results"]["soccer"] = {
        "matches": [],
        "error": None,
        "data_quality": {
            "status": "unavailable",
            "verified_count": 0,
            "rejected_counts": {"missing_citation": 1},
            "reason": "No verifiable upcoming fixtures were returned.",
        },
    }
    recovered = _api_response()
    fake_client = _FakeDiscoveryClient(unverified)
    monkeypatch.setattr(api_main, "_build_match_discovery_client", lambda _: fake_client)
    payload = {"date": "2026-06-01", "sports": ["soccer"], "limit_per_sport": 3}

    first = client.post("/matches/discover", json=payload)
    fake_client._response = recovered
    second = client.post("/matches/discover", json=payload)

    assert first.status_code == 200
    assert first.json()["cache_status"] == "uncached"
    assert first.json()["cache_confidence"] == "partial"
    assert second.status_code == 200
    assert second.json()["cache_status"] == "refreshed"
    assert len(fake_client.calls) == 2


def test_match_discovery_reuses_cache_and_can_discard_it(
    monkeypatch: pytest.MonkeyPatch,
    client: TestClient,
) -> None:
    fake_client = _FakeDiscoveryClient(_api_response())
    monkeypatch.setattr(api_main, "_build_match_discovery_client", lambda _: fake_client)
    payload = {"date": "2026-06-01", "sports": ["soccer"], "limit_per_sport": 3}

    first = client.post("/matches/discover", json=payload)
    second = client.post("/matches/discover", json=payload)
    discarded = client.request("DELETE", "/matches/discover/cache", json=payload)

    assert first.status_code == 200
    assert first.json()["cache_status"] == "refreshed"
    assert second.status_code == 200
    assert second.json()["cache_status"] == "cached"
    assert len(fake_client.calls) == 1
    assert discarded.json() == {"discarded": True}


def test_match_discovery_does_not_reuse_a_different_model_cache(
    monkeypatch: pytest.MonkeyPatch,
    client: TestClient,
) -> None:
    fake_client = _FakeDiscoveryClient(_api_response())
    monkeypatch.setattr(api_main, "_build_match_discovery_client", lambda _: fake_client)
    payload = {"date": "2026-06-01", "sports": ["soccer"], "limit_per_sport": 3}

    first = client.post("/matches/discover", json={**payload, "llm_model": "model-a"})
    second = client.post("/matches/discover", json={**payload, "llm_model": "model-b"})

    assert first.json()["cache_status"] == "refreshed"
    assert second.json()["cache_status"] == "refreshed"
    assert len(fake_client.calls) == 2


def test_cache_deletion_obeys_browser_auth_and_discovery_validation(monkeypatch) -> None:
    origin = "https://ui.example.test"
    monkeypatch.setenv("COLMILLO_UI_ORIGIN", origin)
    monkeypatch.setenv("COLMILLO_API_KEY", _TEST_API_KEY)
    route = "/matches/discover/cache"
    invalid = {"date": "2030-02-30", "sports": ["soccer"]}
    with TestClient(api_main.create_app(), raise_server_exceptions=False) as client:
        assert client.request("DELETE", route, json=invalid).status_code == 401
        preflight = client.options(route, headers={
            "Origin": origin, "Access-Control-Request-Method": "DELETE",
            "Access-Control-Request-Headers": "X-API-Key, Content-Type",
        })
        assert preflight.status_code == 200
        assert preflight.headers["access-control-allow-origin"] == origin
        client.headers.update({"X-API-Key": _TEST_API_KEY})
        deletion = client.request("DELETE", route, json=invalid)
        discovery = client.post("/matches/discover", json=invalid)
        assert deletion.status_code == discovery.status_code == 400
        assert deletion.json()["detail"] == discovery.json()["detail"]


def test_discovery_cache_uses_effective_model_and_nfl_timezone(monkeypatch, client) -> None:
    fake = _FakeDiscoveryClient(_api_response())
    monkeypatch.setattr(api_main, "_build_match_discovery_client", lambda _: fake)
    monkeypatch.setenv("COLMILLO_LLM_PROVIDER", "gemini")
    monkeypatch.setenv("GEMINI_MODEL", "Model-A")
    monkeypatch.setenv("COLMILLO_TIMEZONE", "America/Chicago")
    payload = {"date": "2030-01-01", "sports": ["nfl"]}

    def request(**options):
        response = client.post("/matches/discover", json={**payload, **options})
        assert response.status_code == 200
        return response.json()["cache_status"]

    assert request() == "refreshed"
    assert request(llm_model="Model-A", timezone="America/Chicago") == "cached"
    monkeypatch.setenv("GEMINI_MODEL", "Model-B")
    assert request() == "refreshed"
    monkeypatch.setenv("COLMILLO_TIMEZONE", "UTC")
    assert request() == "refreshed"
    assert len(fake.calls) == 3
