from __future__ import annotations

import json

import httpx
import pytest

from services.catalog.fanatics_markets import FanaticsMarketsCollector, FanaticsMarketsError


def fake_client(response: httpx.Response) -> httpx.Client:
    return httpx.Client(transport=httpx.MockTransport(lambda _: response))


def test_collects_typed_prediction_markets_from_public_embedded_json() -> None:
    html = """
    <script type="application/json">
      {"eventId":"mlb-1","sport":"baseball","league":"MLB",
       "homeTeam":"New York Yankees","awayTeam":"Boston Red Sox",
       "startTime":"2026-09-15T19:00:00Z","markets":[{
         "marketId":"moneyline-1","marketType":"Moneyline","volume":"$12k",
         "selections":[{"name":"Yankees","price":"55 cents"}]}]}
    </script>
    """
    collector = FanaticsMarketsCollector(client=fake_client(httpx.Response(200, text=html)))

    result = collector.collect(run_date="2026-09-15")

    assert len(result.snapshots) == 1
    snapshot = result.snapshots[0]
    assert snapshot.event.home_team.display_name == "New York Yankees"
    assert snapshot.prediction_markets[0].market_type == "Moneyline"
    assert snapshot.prediction_markets[0].displayed_price == "55 cents"
    assert "official_odds" in snapshot.missing_fields


def test_collects_nextjs_server_component_event_and_probability() -> None:
    payload = json.dumps({
        "id": "mlb-1", "series": "MLB", "startTime": 1789585200000,
        "status": "UPCOMING", "matchupProps": {
            "sideA": {"name": "Chicago White Sox"}, "sideB": {"name": "Cleveland Guardians"},
        },
        "markets": {"moneyline": [{"marketId": "m-1", "title": "Chicago White Sox", "probability": 0.42, "totalVolume": "1200"}]},
    })
    html = f"<script>self.__next_f.push([1,{json.dumps(payload)}])</script>"
    collector = FanaticsMarketsCollector(client=fake_client(httpx.Response(200, text=html)))

    result = collector.collect(run_date="2026-09-16")

    assert result.snapshots[0].event.sport == "baseball"
    assert result.snapshots[0].prediction_markets[0].displayed_price == "42%"


def test_normalizes_known_soccer_leagues_to_the_catalog_sport_key() -> None:
    html = """
    <script type="application/json">
      {"eventId":"mls-1","series":"MLS","homeTeam":"Austin FC","awayTeam":"LA Galaxy",
       "startTime":"2026-09-15T19:00:00Z"}
    </script>
    """
    collector = FanaticsMarketsCollector(client=fake_client(httpx.Response(200, text=html)))

    result = collector.collect(run_date="2026-09-15")

    assert result.snapshots[0].event.sport == "soccer"


@pytest.mark.parametrize("status", [403, 429])
def test_rejects_access_limited_pages(status: int) -> None:
    collector = FanaticsMarketsCollector(client=fake_client(httpx.Response(status)))

    with pytest.raises(FanaticsMarketsError, match="rejected collection"):
        collector.collect(run_date="2026-09-15")


def test_collector_stops_at_the_byte_budget_and_does_not_close_borrowed_client(monkeypatch):
    from services.catalog import fanatics_markets

    consumed = []

    def chunks():
        for chunk in [b"1234", b"5678", b"remaining"]:
            consumed.append(chunk)
            yield chunk

    monkeypatch.setattr(fanatics_markets, "_MAX_RESPONSE_BYTES", 5)
    response = httpx.Response(200, content=chunks())
    with fake_client(response) as client:
        with pytest.raises(FanaticsMarketsError, match="collection limit"):
            FanaticsMarketsCollector(client=client).collect(run_date="2030-01-01")
        assert response.is_closed and not client.is_closed
    assert consumed == [b"1234", b"5678"]


def test_collector_closes_its_own_client_after_provider_failure(monkeypatch):
    from services.catalog import fanatics_markets

    owned = fake_client(httpx.Response(503))
    monkeypatch.setattr(fanatics_markets.httpx, "Client", lambda **_: owned)
    with pytest.raises(FanaticsMarketsError, match="HTTP 503"):
        FanaticsMarketsCollector().collect(run_date="2030-01-01")
    assert owned.is_closed
