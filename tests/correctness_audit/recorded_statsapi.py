"""Recorded StatsAPI responses (Red Sox at Yankees, 2026-06-15) served to the real MLB adapters."""

from __future__ import annotations

import json
from typing import Any

import httpx

from mlb_collection import MLBCollectionService
from mlb_prop_lines_adapter import MLBPropLinesAdapter
from mlb_statsapi_adapter import (
    StatsAPIBallparkAdapter,
    StatsAPIBullpenAdapter,
    StatsAPIConfig,
    StatsAPILineupsAdapter,
    StatsAPIPitcherAdapter,
    StatsAPIPlayerStatsAdapter,
    StatsAPIScheduleAdapter,
    StatsAPISplitsAdapter,
    StatsAPIWeatherAdapter,
)
from tests.conftest import REPO_ROOT

MLB_FIXTURES = REPO_ROOT / "tests" / "fixtures" / "mlb"


def recorded_statsapi_response(request: httpx.Request) -> httpx.Response:
    """Answer a StatsAPI request with the matching recorded fixture."""
    path, query = request.url.path, str(request.url.query)
    if "schedule" in path:
        name = "schedule_with_pitchers.json"
    elif "feed/live" in path:
        name = "game_feed_live.json"
    elif "venues" in path:
        name = "venue.json"
    elif "roster" in path:
        name = "team_roster.json"
    elif "people" in path:
        name = "player_stats_pitcher.json" if "pitching" in query else "player_stats_batter.json"
    else:
        return httpx.Response(404)
    return httpx.Response(200, json=json.loads((MLB_FIXTURES / name).read_text(encoding="utf-8")))


def recorded_collection_service(*, odds_provider: Any) -> MLBCollectionService:
    """Build the production MLB collection service on recorded StatsAPI data and the given odds feed."""
    client = httpx.Client(transport=httpx.MockTransport(recorded_statsapi_response))
    config = StatsAPIConfig()
    return MLBCollectionService(
        schedule=StatsAPIScheduleAdapter(client=client, config=config),
        pitchers=StatsAPIPitcherAdapter(client=client, config=config),
        lineups=StatsAPILineupsAdapter(client=client, config=config),
        player_stats=StatsAPIPlayerStatsAdapter(client=client, config=config),
        splits=StatsAPISplitsAdapter(client=client, config=config),
        bullpen=StatsAPIBullpenAdapter(client=client, config=config),
        weather=StatsAPIWeatherAdapter(client=client, config=config),
        ballpark=StatsAPIBallparkAdapter(client=client, config=config),
        prop_lines=MLBPropLinesAdapter(provider=odds_provider),
    )
