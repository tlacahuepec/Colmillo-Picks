"""AUD-02: MLB scoring receives validated per-game statistics from StatsAPI.

Uses the recorded StatsAPI responses in tests/fixtures/mlb (Red Sox at Yankees,
first pitch 2026-06-15T23:05:00Z). Person requests are routed by player ID; only
Aaron Judge (592450) and Gerrit Cole (543037) have recorded responses, so every
other player is "not found" and must not receive statistics. The recorded
schedule also lists Chris Sale under Cole's ID, which identity validation must
reject. Per the MLB architecture doc, rate stats are per game, from the season
and from the most recent games.
"""

from __future__ import annotations

import json
import math
import re
from pathlib import Path
from typing import Any, Callable

import httpx
import pytest

from baseball_module import BaseballModule
from baseball_scoring import score_baseball_props
from missing_input_enrichment import GeminiMissingInputEnrichmentProvider, merge_enriched_inputs
from mlb_collection import MLBCollectionService
from mlb_player_stats import rate_stats_from_player_stats
from mlb_prop_lines_adapter import MLBPropLinesAdapter
from mlb_provider_ports import MLBPlayerStatsResult, MLBProviderMeta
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
from services.catalog.providers import ProviderResult, ProviderStatus
from sport_enrichment_config import get_enrichment_config

FIXTURES = Path(__file__).parent / "fixtures" / "mlb"
RECORDED_PEOPLE = {592450: "player_stats_batter.json", 543037: "player_stats_pitcher.json"}
JUDGE_ID, COLE_ID = 592450, 543037
OFFERED_LINES = [
    {"player_name": "Aaron Judge", "market": "hits", "line": 2.5},
    {"player_name": "Gerrit Cole", "market": "pitcher_outs", "line": 21.5},
    {"player_name": "Chris Sale", "market": "pitcher_outs", "line": 21.5},
]


def _fixture(name: str) -> dict[str, Any]:
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


def _recorded_statsapi(request: httpx.Request) -> httpx.Response:
    path = request.url.path
    if "schedule" in path:
        return httpx.Response(200, json=_fixture("schedule_with_pitchers.json"))
    if "feed/live" in path:
        return httpx.Response(200, json=_fixture("game_feed_live.json"))
    if "venues" in path:
        return httpx.Response(200, json=_fixture("venue.json"))
    if "roster" in path:
        return httpx.Response(200, json=_fixture("team_roster.json"))
    if "/people/" in path:
        recorded = RECORDED_PEOPLE.get(int(path.rsplit("/", 1)[-1]))
        return httpx.Response(200, json=_fixture(recorded) if recorded else {"people": []})
    return httpx.Response(404)


class _OfferedLinesFeed:
    """In-memory odds feed offering fixed prop lines."""

    provider_name = "offered-lines"

    def fetch(self, request: Any) -> ProviderResult:
        return ProviderResult(
            provider=self.provider_name, status=ProviderStatus.AVAILABLE,
            retrieved_at="2026-06-15T18:00:00Z", facts={"player_props": OFFERED_LINES},
        )


def _collect_recorded_game(
    handler: Callable[[httpx.Request], httpx.Response], config: StatsAPIConfig | None = None
) -> tuple[BaseballModule, dict[str, Any]]:
    client = httpx.Client(transport=httpx.MockTransport(handler))
    config = config or StatsAPIConfig()
    service = MLBCollectionService(
        schedule=StatsAPIScheduleAdapter(client=client, config=config),
        pitchers=StatsAPIPitcherAdapter(client=client, config=config),
        lineups=StatsAPILineupsAdapter(client=client, config=config),
        player_stats=StatsAPIPlayerStatsAdapter(client=client, config=config),
        splits=StatsAPISplitsAdapter(client=client, config=config),
        bullpen=StatsAPIBullpenAdapter(client=client, config=config),
        weather=StatsAPIWeatherAdapter(client=client, config=config),
        ballpark=StatsAPIBallparkAdapter(client=client, config=config),
        prop_lines=MLBPropLinesAdapter(provider=_OfferedLinesFeed()),
    )
    module = BaseballModule(collection_service=service)
    inputs = module.collect_inputs(
        home_team="New York Yankees", away_team="Boston Red Sox", match_date="2026-06-15", league="mlb"
    )
    return module, inputs


@pytest.fixture
def recorded_game() -> tuple[BaseballModule, dict[str, Any]]:
    return _collect_recorded_game(_recorded_statsapi)


def _player(inputs: dict[str, Any], *, player_id: int, name: str) -> dict[str, Any]:
    return next(p for p in inputs["players"] if p.get("player_id") == player_id and p["player_name"] == name)


def _stats(season: dict[str, Any], game_log: list[dict[str, Any]] | None = None) -> MLBPlayerStatsResult:
    return MLBPlayerStatsResult(
        meta=MLBProviderMeta(available=True), player_id=1, player_name="Test Player",
        season_stats=season, game_log=game_log or [],
    )


def test_recorded_batter_receives_season_and_recent_per_game_rates(recorded_game):
    # Arrange
    _, inputs = recorded_game

    # Act
    judge = _player(inputs, player_id=JUDGE_ID, name="Aaron Judge")

    # Assert: season totals over 65 games; recent form over the 3 logged games before 15 June.
    assert judge["hits_per_game"] == pytest.approx(78 / 65)
    assert judge["tb_per_game"] == pytest.approx(159 / 65)
    assert judge["hr_per_game"] == pytest.approx(25 / 65)
    assert judge["hits_last5_per_game"] == pytest.approx(5 / 3)
    assert judge["tb_last5_per_game"] == pytest.approx(12 / 3)
    assert judge["k_last5_per_game"] == pytest.approx(3 / 3)


def test_recorded_pitcher_receives_outs_and_strikeout_rates_from_the_pitching_group(recorded_game):
    # Arrange
    _, inputs = recorded_game

    # Act
    cole = _player(inputs, player_id=COLE_ID, name="Gerrit Cole")

    # Assert: 98.1 innings is 295 outs over 15 games; the last two starts were 7.0 and 6.2 innings.
    assert cole["outs_per_game"] == pytest.approx(295 / 15)
    assert cole["k_per_game"] == pytest.approx(115 / 15)
    assert cole["outs_last5_per_game"] == pytest.approx((21 + 20) / 2)
    assert "hits_per_game" not in cole


def test_players_without_a_verified_stats_record_receive_no_statistics(recorded_game):
    # Arrange
    _, inputs = recorded_game

    # Act
    sale = _player(inputs, player_id=COLE_ID, name="Chris Sale")
    unrecorded_judge = _player(inputs, player_id=665487, name="Aaron Judge")

    # Assert
    assert not [key for key in sale if key.endswith("per_game")]
    assert not [key for key in unrecorded_judge if key.endswith("per_game")]


def test_recorded_game_picks_are_projected_from_statistics(recorded_game):
    # Arrange
    module, inputs = recorded_game

    # Act
    picks = module.score(inputs, markets=("hits", "pitcher_outs"))

    # Assert: with statistics both projections sit below the offered lines. Pitcher risk
    # flags are not asserted: this branch still reads only player_type (QA finding DEF-03).
    by_player = {(p["player"], p["market"]): p for p in picks}
    judge_with_stats = [p for p in picks if p["player"] == "Aaron Judge" and not p["explainability"]["risk_flags"]]
    assert [p["direction"] for p in judge_with_stats] == ["under"]
    assert by_player[("Gerrit Cole", "pitcher_outs")]["direction"] == "under"
    assert by_player[("Chris Sale", "pitcher_outs")]["explainability"]["risk_flags"] == ["missing_data"]


def test_recorded_game_reports_partial_statistics_coverage(recorded_game):
    # Arrange
    _, inputs = recorded_game

    # Act
    stats_status = inputs["data_quality"]["stats_status"]

    # Assert: only 2 of the 20 lineup and probable-pitcher slots have a verified record.
    assert stats_status == "partial"


def test_unreachable_stats_provider_is_called_once_and_reported_unavailable():
    # Arrange
    people_requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if "/people/" in request.url.path:
            people_requests.append(request)
            raise httpx.ConnectError("statsapi people endpoint unreachable", request=request)
        return _recorded_statsapi(request)

    # Act
    _, inputs = _collect_recorded_game(handler, StatsAPIConfig(max_retries=0))

    # Assert
    assert len(people_requests) == 1
    assert people_requests[0].url.params["hydrate"].endswith(",season=2026)")
    assert inputs["data_quality"]["stats_status"] == "unavailable"
    assert not [key for player in inputs["players"] for key in player if key.endswith("per_game")]


@pytest.mark.parametrize(
    ("season", "expected_keys"),
    [
        ({"gamesPlayed": 10, "hits": -3, "totalBases": "n/a", "runs": math.nan, "homeRuns": True, "rbi": 5},
         {"rbi_per_game"}),
        ({"gamesPlayed": 0, "hits": 4, "rbi": 5}, set()),
        ({"gamesPlayed": "ten", "hits": 4}, set()),
    ],
    ids=["invalid-counts", "zero-games", "invalid-games"],
)
def test_invalid_season_values_are_dropped_not_defaulted(season, expected_keys):
    # Act
    rates = rate_stats_from_player_stats(_stats(season), role="batter", before_date="2026-06-15")

    # Assert
    assert set(rates) == expected_keys


def test_recent_form_uses_the_five_latest_valid_games_before_the_game_date():
    # Arrange
    game_log = [{"date": f"2026-06-{day:02d}", "hits": day} for day in range(5, 14)]
    game_log += [
        {"date": "2026-06-15", "hits": 40},
        {"date": "2026-06-16", "hits": 50},
        {"date": "not-a-date", "hits": 60},
        {"date": "2026-06-14", "hits": -1},
    ]

    # Act
    rates = rate_stats_from_player_stats(
        _stats({"gamesPlayed": 9, "hits": 9}, game_log), role="batter", before_date="2026-06-15"
    )

    # Assert: 9, 10, 11, 12 and 13 hits on 9 to 13 June.
    assert rates["hits_last5_per_game"] == pytest.approx(11.0)


@pytest.mark.parametrize(
    ("innings_pitched", "expected_outs_per_game"),
    [("98.1", 295 / 15), ("6.2", 20 / 15), (7, 21 / 15), ("6.3", None), ("-1.0", None)],
)
def test_innings_pitched_notation_is_converted_to_outs(innings_pitched, expected_outs_per_game):
    # Act
    rates = rate_stats_from_player_stats(
        _stats({"gamesPlayed": 15, "inningsPitched": innings_pitched}), role="pitcher", before_date="2026-06-15"
    )

    # Assert
    if expected_outs_per_game is None:
        assert "outs_per_game" not in rates
    else:
        assert rates["outs_per_game"] == pytest.approx(expected_outs_per_game)


def test_player_stats_request_only_the_requested_stat_group():
    # Arrange
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json=_fixture("player_stats_pitcher.json"))

    adapter = StatsAPIPlayerStatsAdapter(client=httpx.Client(transport=httpx.MockTransport(handler)))

    # Act
    result = adapter.get_player_stats(player_id=COLE_ID, season=2026, group="pitching")

    # Assert
    hydrate = seen[0].url.params["hydrate"]
    assert hydrate == "stats(group=[pitching],type=[season,gameLog],season=2026)"
    assert (result.meta.available, result.player_name) == (True, "Gerrit Cole")


def test_player_stats_select_the_requested_group_from_a_two_way_player():
    # Arrange
    two_way = _fixture("player_stats_pitcher.json")
    batting = _fixture("player_stats_batter.json")["people"][0]["stats"]
    two_way["people"][0]["stats"] = batting + two_way["people"][0]["stats"]
    client = httpx.Client(transport=httpx.MockTransport(lambda request: httpx.Response(200, json=two_way)))

    # Act
    result = StatsAPIPlayerStatsAdapter(client=client).get_player_stats(player_id=COLE_ID, group="pitching")

    # Assert
    assert result.season_stats["inningsPitched"] == "98.1"
    assert [entry["date"] for entry in result.game_log] == ["2026-06-10", "2026-06-04"]


def test_player_stats_for_a_different_person_are_rejected():
    # Arrange
    client = httpx.Client(transport=httpx.MockTransport(
        lambda request: httpx.Response(200, json=_fixture("player_stats_pitcher.json"))
    ))

    # Act
    result = StatsAPIPlayerStatsAdapter(client=client).get_player_stats(player_id=111, group="pitching")

    # Assert
    assert result.meta.available is False
    assert result.meta.error_message == "player_mismatch"


def test_baseball_enrichment_requests_the_fields_the_scorer_reads():
    # Arrange
    config = get_enrichment_config("baseball")
    assert config is not None

    for market, fields in config.required_fields_per_market.items():
        match_inputs: dict[str, Any] = {"players": [{"player_name": "Enriched", "type": "batter", "batting_order": 3}]}
        merge_enriched_inputs(match_inputs, {"players": [{"player_name": "Enriched", **{f: 0.2 for f in fields}}]})
        player = dict(match_inputs["players"][0], **{f"line_{market}": 1.5})

        # Act
        pick = score_baseball_props([player], markets=(market,))[0]

        # Assert: enriched values below the line must drive an under with no missing-data flag.
        assert (market, pick["direction"], pick["explainability"]["risk_flags"]) == (market, "under", [])


def test_baseball_enrichment_prompt_names_every_required_field():
    # Arrange
    config = get_enrichment_config("baseball")
    assert config is not None
    required = {field for fields in config.required_fields_per_market.values() for field in fields}

    # Act
    prompt = GeminiMissingInputEnrichmentProvider._build_system_prompt(sport="baseball")

    # Assert
    assert {field for field in required if not re.search(rf"\b{field}\b", prompt)} == set()
