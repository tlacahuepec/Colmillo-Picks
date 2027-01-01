"""Correctness audit: outcome grading and historical hit-rate accuracy.

Grading and hit-rate code lives in services/api and services/worker, which
another branch owns. Defects there are marked ``xfail(strict=False)`` and
exercised through stable entry points: the pipeline job executor, the worker's
resolution step and the database helpers.
"""

from __future__ import annotations

import itertools
from datetime import datetime, timedelta, timezone
from typing import Any
from unittest.mock import patch

import pytest

import services.api.main as api_main
from collect_match_inputs import (
    DeterministicFixtureProvider,
    DeterministicLineupProvider,
    DeterministicOddsProvider,
    DeterministicWeatherProvider,
    MatchInputRequest,
    collect_inputs,
)
from mlb_settlement import grade_prop
from outcome_resolver import ResolutionResult
from render_pick_report import render_report
from run_match_pick_pipeline import parse_match_query
from score_player_props import score_props
from services.api import db as db_module
from services.worker.main import _attempt_resolution

RESOLUTION_DELAY = timedelta(hours=3)


@pytest.fixture(autouse=True)
def isolated_db(tmp_path):
    db_module.configure_engine(f"sqlite:///{tmp_path / 'audit-grading.db'}")


class _FakeStatsLLM:
    """Stands in for the search-grounded LLM that reports final box scores."""

    def __init__(self, stats: list[dict[str, Any]]) -> None:
        self._stats = stats

    def generate_structured(self, prompt: str, schema: dict[str, Any]) -> dict[str, Any]:
        return {"stats": self._stats}


def _deterministic_soccer_deps() -> dict[str, Any]:
    return {
        "parse_match_query": parse_match_query,
        "build_match_input_request": lambda *, parsed, competition: MatchInputRequest(
            home_team=parsed.home_team, away_team=parsed.away_team,
            match_date=parsed.match_date, competition=competition,
        ),
        "collect_inputs": lambda request: collect_inputs(
            request,
            fixture_provider=DeterministicFixtureProvider(),
            lineup_provider=DeterministicLineupProvider(),
            odds_provider=DeterministicOddsProvider(),
            weather_provider=DeterministicWeatherProvider(),
            allow_fixture_fallback=False,
        ),
        "score_props": score_props,
        "render_report": render_report,
        "enrich_with_llm": lambda *, scored_payload, match_inputs: scored_payload,
        "check_availability": None,
    }


def _settled_run(*, sport: str, scores: list[dict[str, Any]]) -> db_module.PickRun:
    row = db_module.create_pending_pick_run(
        request_payload={"match_query": "Yankees vs Red Sox 2026-06-15", "sport": sport, "top_n": len(scores)}
    )
    db_module.mark_pick_success(
        pick_id=row.id, result={"report_markdown": "# Report", "scores": scores, "trace": {}}, latency_ms=10
    )
    with db_module.session_scope() as session:
        session.get(db_module.PickRun, row.id).scheduled_kickoff_utc = datetime(2026, 6, 15, 23, 5, tzinfo=timezone.utc)
    pick = db_module.get_pick_run(row.id)
    assert pick is not None
    return pick


def _resolve_with(pick: db_module.PickRun, stats: list[dict[str, Any]]) -> None:
    with patch("match_discovery.MatchDiscoveryClient.from_env") as from_env:
        from_env.return_value.client = _FakeStatsLLM(stats)
        _attempt_resolution(pick)


def _oracle(actual: float, line: float, direction: str) -> str:
    if actual == line:
        return "push"
    return "win" if (actual > line) == (direction == "over") else "loss"


@pytest.mark.parametrize(
    ("actual", "line", "direction"),
    list(itertools.product((0, 2, 3), (0.5, 2, 2.5), ("over", "under"))),
)
def test_audit_both_graders_agree_with_the_grading_oracle(actual, line, direction):
    # Arrange
    expected = _oracle(actual, line, direction)

    # Act
    resolver_result = ResolutionResult.from_comparison(actual=actual, line=line, direction=direction)
    settlement_result = grade_prop(actual=actual, line=line, direction=direction).value

    # Assert
    assert (resolver_result, settlement_result) == (expected, expected)


def test_audit_hit_rate_counts_wins_over_decided_picks_only():
    # Arrange
    run = _settled_run(sport="baseball", scores=[])
    outcomes = ["win", "win", "loss", "push", "void"]

    # Act
    db_module.record_outcomes(
        pick_id=run.id,
        outcomes=[{"rank": rank, "player": f"Player {rank}", "market": "hits", "result": result}
                  for rank, result in enumerate(outcomes, start=1)],
    )
    summary = db_module.hit_rate_summary()

    # Assert
    assert summary["decided"] == 3
    assert summary["hit_rate"] == pytest.approx(2 / 3)


def test_audit_worker_leaves_nfl_picks_for_manual_grading():
    # Arrange
    run = _settled_run(sport="nfl", scores=[
        {"rank": 1, "player": "Test QB", "market": "passing_yards", "line": 250.5, "direction": "over"}
    ])

    # Act
    with patch("match_discovery.MatchDiscoveryClient.from_env") as from_env:
        _attempt_resolution(run)

    # Assert
    from_env.assert_not_called()
    assert db_module.list_outcomes(run.id) == []


@pytest.mark.xfail(strict=False, reason=(
    "AUD-03: no code ever sets scheduled_kickoff_utc, so list_unresolved_picks never returns "
    "a real run and automated outcome grading never runs. Fix belongs to services/api."
))
def test_audit_settled_pipeline_run_becomes_eligible_for_automatic_grading(monkeypatch):
    # Arrange
    request_dict = {"match_query": "arsenal - liverpool 2026-05-03", "top_n": 3}
    row = db_module.create_pending_pick_run(request_payload=dict(request_dict))
    monkeypatch.setattr(api_main, "build_dependency_bundle", lambda **_: _deterministic_soccer_deps())

    # Act
    succeeded = api_main._execute_pipeline_job(pick_id=row.id, request_dict=request_dict, bundle_kwargs={})
    eligible = db_module.list_unresolved_picks(settled_before=datetime.now(timezone.utc) - RESOLUTION_DELAY)

    # Assert
    assert succeeded is True
    assert [run.id for run in eligible] == [row.id]


@pytest.mark.xfail(strict=False, reason=(
    "AUD-10: picks skipped for low-confidence stats are never retried, because a run with any "
    "recorded outcome drops out of list_unresolved_picks."
))
def test_audit_run_with_ungraded_picks_stays_eligible_for_resolution():
    # Arrange
    run = _settled_run(sport="baseball", scores=[
        {"rank": 1, "player": "Aaron Judge", "market": "hits", "line": 0.5, "direction": "over"},
        {"rank": 2, "player": "Juan Soto", "market": "hits", "line": 0.5, "direction": "over"},
    ])

    # Act
    _resolve_with(run, [
        {"player": "Aaron Judge", "market": "hits", "actual_value": 2, "confidence": "high"},
        {"player": "Juan Soto", "market": "hits", "actual_value": 1, "confidence": "low"},
    ])
    graded_ranks = [outcome.rank for outcome in db_module.list_outcomes(run.id)]
    eligible = db_module.list_unresolved_picks(settled_before=datetime(2026, 6, 16, tzinfo=timezone.utc))

    # Assert
    assert graded_ranks == [1]
    assert [pending.id for pending in eligible] == [run.id]


@pytest.mark.xfail(strict=False, reason=(
    "AUD-17: the worker converts lines with float(entry.get('line', 0)); a null line aborts the "
    "whole run and a missing line is graded against 0."
))
@pytest.mark.parametrize("line_fields", [{"line": None}, {}], ids=["null-line", "missing-line"])
def test_audit_pick_without_a_line_is_not_graded_and_does_not_block_the_run(line_fields):
    # Arrange
    run = _settled_run(sport="baseball", scores=[
        {"rank": 1, "player": "Aaron Judge", "market": "hits", "direction": "over", **line_fields},
        {"rank": 2, "player": "Juan Soto", "market": "hits", "line": 0.5, "direction": "over"},
    ])

    # Act
    _resolve_with(run, [
        {"player": "Aaron Judge", "market": "hits", "actual_value": 2, "confidence": "high"},
        {"player": "Juan Soto", "market": "hits", "actual_value": 1, "confidence": "high"},
    ])

    # Assert
    graded = {outcome.rank: outcome.result for outcome in db_module.list_outcomes(run.id)}
    assert graded.get(2) == "win"
    assert graded.get(1) not in {"win", "loss"}
