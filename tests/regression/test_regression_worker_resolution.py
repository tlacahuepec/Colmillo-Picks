"""Regression test for DEF-04 at the worker boundary.

The worker resolved settled picks by asking the stats LLM about
``Match: pick-<uuid>``; it now describes the persisted match (query, sport,
competition and kickoff) so the right box score can be found.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
from unittest.mock import patch

import pytest

from services.api import db as db_module
from services.worker.main import _attempt_resolution


@pytest.fixture(autouse=True)
def isolated_db(tmp_path):
    db_module.configure_engine(f"sqlite:///{tmp_path / 'regression-worker.db'}")


class _FakeGroundedStatsLLM:
    """Stands in for the external search-grounded LLM and records its prompts."""

    def __init__(self) -> None:
        self.prompts: list[str] = []

    def generate_structured(self, prompt: str, schema: dict[str, Any]) -> dict[str, Any]:
        self.prompts.append(prompt)
        return {
            "stats": [
                {"player": "Aaron Judge", "market": "hits", "actual_value": 2, "confidence": "high"}
            ]
        }


def _settled_baseball_pick(*, kickoff: datetime) -> db_module.PickRun:
    row = db_module.create_pending_pick_run(
        request_payload={
            "match_query": "Yankees vs Red Sox 2026-07-01",
            "sport": "baseball",
            "league": "mlb",
            "top_n": 1,
        }
    )
    db_module.mark_pick_success(
        pick_id=row.id,
        result={
            "report_markdown": "# Report",
            "scores": [
                {"rank": 1, "player": "Aaron Judge", "market": "hits", "line": 1.5, "direction": "over"}
            ],
            "trace": {},
        },
        latency_ms=10,
    )
    with db_module.session_scope() as session:
        run = session.get(db_module.PickRun, row.id)
        run.scheduled_kickoff_utc = kickoff
    pick = db_module.get_pick_run(row.id)
    assert pick is not None
    return pick


def test_attempt_resolution_prompt_identifies_the_settled_match():
    # Arrange
    pick = _settled_baseball_pick(kickoff=datetime(2026, 7, 1, 23, 5, tzinfo=timezone.utc))
    fake_llm = _FakeGroundedStatsLLM()

    # Act
    with patch("match_discovery.MatchDiscoveryClient.from_env") as from_env:
        from_env.return_value.client = fake_llm
        _attempt_resolution(pick)

    # Assert
    assert len(fake_llm.prompts) == 1
    prompt = fake_llm.prompts[0]
    assert "Match: Yankees vs Red Sox 2026-07-01 (baseball; mlb; kickoff 2026-07-01T23:05:00Z)" in prompt
    assert f"pick-{pick.id}" not in prompt
    outcomes = db_module.list_outcomes(pick.id)
    assert [(outcome.player, outcome.result) for outcome in outcomes] == [("Aaron Judge", "win")]
