"""AUD-03: successful picks carry a verified kickoff, so automatic grading runs.

Nothing stored ``scheduled_kickoff_utc``, so ``list_unresolved_picks`` never
returned a pick and the worker never graded one. Only start times from a
verified source are stored: an invented time would schedule grading before
the game ends.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any
from unittest.mock import MagicMock

import pytest

from services.api import db as db_module
from services.api import main as api_main
from services.api.scheduled_kickoff import verified_kickoff_utc
from services.worker import main as worker_main

KICKOFF = datetime(2026, 6, 15, 23, 5, tzinfo=timezone.utc)
FIXTURE_SOURCES = {"fixture": [{"url": "https://example.com/fixture", "title": "Fixture list"}]}
FIXTURE_FOUND = {"fixture": {"attempted": True, "success": True, "fallback_used": False, "error_summary": ""}}


def _soccer_inputs(*, kickoff: Any = "2026-06-15T23:05:00Z", sources: Any = FIXTURE_SOURCES,
                   fixture_status: Any = FIXTURE_FOUND) -> dict[str, Any]:
    return {"match": {"kickoff_utc": kickoff}, "validation": {"provider_status": fixture_status}, "sources": sources}


@pytest.fixture(autouse=True)
def isolated_db(tmp_path) -> None:
    db_module.configure_engine(f"sqlite:///{tmp_path / 'kickoff-grading.db'}")


@pytest.fixture(autouse=True)
def quiet_ledger(monkeypatch: pytest.MonkeyPatch) -> None:
    ledger = MagicMock()
    ledger.start_run.return_value = MagicMock(id="run-1")
    monkeypatch.setattr(api_main, "_build_run_ledger", lambda: ledger)


def _run_job(monkeypatch: pytest.MonkeyPatch, request: dict[str, Any], match_inputs: dict[str, Any]) -> str:
    result = {
        "scores": [{"rank": 1, "player": "Aaron Judge", "market": "hits", "line": 1.5, "direction": "over"}],
        "match_inputs": match_inputs,
        "steps": [{"name": "collect", "status": "success", "duration_ms": 1}],
        "report_markdown": "# Report",
        "trace": {},
    }
    monkeypatch.setattr(api_main, "_run_sport_module_pipeline", lambda req: result)
    monkeypatch.setattr(api_main, "build_dependency_bundle", lambda **kwargs: {})
    monkeypatch.setattr(api_main, "run_pipeline_with_payload", lambda *, request, deps: result)
    row = db_module.create_pending_pick_run(request_payload=dict(request))
    assert api_main._execute_pipeline_job(pick_id=row.id, request_dict=dict(request), bundle_kwargs={}) is True
    return row.id


def _unresolved_ids(settled_before: datetime) -> list[str]:
    return [pick.id for pick in db_module.list_unresolved_picks(settled_before=settled_before)]


def test_mlb_job_with_statsapi_first_pitch_reaches_the_grading_worker(monkeypatch):
    # Arrange
    first_pitch = datetime.now(timezone.utc).replace(microsecond=0) - timedelta(hours=4)
    pick_id = _run_job(
        monkeypatch,
        {"sport": "baseball", "_sport_module_path": True, "home_team": "NYY", "away_team": "BOS"},
        {"game_time_utc": first_pitch.isoformat().replace("+00:00", "Z"), "data_quality": {"source": "mlb_statsapi"}},
    )
    graded: list[str] = []
    monkeypatch.setattr(worker_main, "_attempt_resolution", lambda pick: graded.append(pick.id))

    # Act
    resolved = worker_main.run_resolution_cycle()

    # Assert
    assert (resolved, graded) == (1, [pick_id])


def test_cited_soccer_kickoff_is_stored_in_utc(monkeypatch):
    # Arrange: 15:00 at UTC+2 is 13:00 UTC.
    pick_id = _run_job(
        monkeypatch,
        {"match_query": "Arsenal vs Chelsea 2026-05-03"},
        _soccer_inputs(kickoff="2026-05-03T15:00:00+02:00"),
    )

    # Act
    before_kickoff = _unresolved_ids(datetime(2026, 5, 3, 12, 59, tzinfo=timezone.utc))
    after_kickoff = _unresolved_ids(datetime(2026, 5, 3, 13, 1, tzinfo=timezone.utc))

    # Assert
    assert (before_kickoff, after_kickoff) == ([], [pick_id])


def test_deterministic_soccer_fixture_never_schedules_grading(monkeypatch):
    # Arrange: the deterministic fixture provider reports success but cites nothing.
    _run_job(monkeypatch, {"match_query": "Arsenal vs Chelsea 2026-05-03"},
             _soccer_inputs(kickoff="2026-05-03T19:45:00Z", sources={"fixture": []}))

    # Act
    unresolved = _unresolved_ids(datetime(2027, 1, 1, tzinfo=timezone.utc))

    # Assert
    assert unresolved == []


@pytest.mark.parametrize(
    ("sport", "match_inputs", "expected"),
    [
        ("soccer", _soccer_inputs(), KICKOFF),
        ("soccer", _soccer_inputs(sources={"fixture": []}), None),
        ("soccer", _soccer_inputs(sources={}), None),
        ("soccer", _soccer_inputs(fixture_status={"fixture": {"success": True, "fallback_used": True}}), None),
        ("soccer", _soccer_inputs(fixture_status={"fixture": {"success": False, "fallback_used": False}}), None),
        ("soccer", _soccer_inputs(kickoff="2026-06-15T23:05:00"), None),
        ("soccer", _soccer_inputs(kickoff="TBD"), None),
        ("soccer", _soccer_inputs(kickoff=None), None),
        ("soccer", {"match": "not a mapping", "validation": [], "sources": None}, None),
        ("baseball", {"game_time_utc": "2026-06-15T23:05:00Z", "data_quality": {"source": "mlb_statsapi"}}, KICKOFF),
        ("baseball", {"game_time_utc": "2026-06-15T23:05:00Z", "data_quality": {"source": "deterministic_fallback"}}, None),
        ("baseball", {"game_time_utc": "", "data_quality": {"source": "mlb_statsapi"}}, None),
        ("nfl", {"game": {"kickoff_utc": "2026-06-15T19:05:00-04:00", "source_urls": ["https://nfl.com/g"]}}, KICKOFF),
        ("nfl", {"game": {"kickoff_utc": "2026-06-15T23:05:00Z", "source_urls": []}}, None),
        ("nfl", {"game": None}, None),
        ("basketball", {"game": {"tipoff_utc": "2026-06-15T23:05:00Z"}}, None),
        ("hockey", {"game_time_utc": "2026-06-15T23:05:00Z"}, None),
    ],
    ids=[
        "soccer-cited", "soccer-uncited", "soccer-no-sources", "soccer-fallback", "soccer-provider-failed",
        "soccer-naive", "soccer-unparseable", "soccer-missing", "soccer-malformed",
        "mlb-statsapi", "mlb-sample-data", "mlb-missing",
        "nfl-cited-offset", "nfl-uncited", "nfl-unverified-game",
        "basketball-uncited-llm", "unsupported-sport",
    ],
)
def test_only_verified_start_times_are_used(sport, match_inputs, expected):
    # Act
    kickoff = verified_kickoff_utc(sport=sport, match_inputs=match_inputs)

    # Assert
    assert kickoff == expected
    assert kickoff is None or kickoff.utcoffset() == timedelta(0)
