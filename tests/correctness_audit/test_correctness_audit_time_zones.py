"""Correctness audit: time zones.

Clocks are frozen so the checks are deterministic. The evening boundary is
the customer-reported case (customer-complaints audit F10 and story TIME-01):
at 23:30 in New York the UTC date is already tomorrow.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

import run_match_pick_pipeline
from nfl_scoring import score_nfl
from tests.test_nfl import context, offer

NEW_YORK_EVENING = datetime(2026, 7, 1, 3, 30, tzinfo=timezone.utc)  # 23:30 EDT on 30 June
NFL_KICKOFF = datetime(2026, 9, 11, 0, 0, tzinfo=timezone.utc)


def _frozen_clock(instant: datetime) -> type[datetime]:
    class FrozenClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return instant.astimezone(tz) if tz else instant.replace(tzinfo=None)

    return FrozenClock


def _nfl_picks_at(now: datetime, *, kickoff_utc: str) -> list[dict]:
    nfl_context = context()
    nfl_context["game"]["kickoff_utc"] = kickoff_utc
    nfl_context["offers"] = [offer("passing_yards", line=250.5, observed_at=now.isoformat())]
    return score_nfl(nfl_context, markets=("passing_yards",), now=now)


@pytest.mark.parametrize(("keyword", "expected_date"), [("today", "2026-07-01"), ("tomorrow", "2026-07-02")])
def test_audit_relative_match_dates_resolve_against_the_utc_calendar(monkeypatch, keyword, expected_date):
    """AUD-11, policy pinned: a New York user at 23:30 on 30 June asking for "today" gets 1 July."""
    # Arrange
    monkeypatch.setattr(run_match_pick_pipeline, "datetime", _frozen_clock(NEW_YORK_EVENING))

    # Act
    parsed = run_match_pick_pipeline.parse_match_query(f"yankees - red sox {keyword}")

    # Assert
    assert parsed.match_date == expected_date


@pytest.mark.parametrize(
    ("now", "expect_picks"),
    [(NFL_KICKOFF - timedelta(minutes=1), True), (NFL_KICKOFF, False)],
    ids=["one-minute-before-kickoff", "at-kickoff"],
)
def test_audit_nfl_offers_are_scored_only_before_kickoff(now, expect_picks):
    # Act
    picks = _nfl_picks_at(now, kickoff_utc="2026-09-11T00:00:00Z")

    # Assert
    assert bool(picks) is expect_picks


@pytest.mark.parametrize(
    ("now", "expect_picks"),
    [(NFL_KICKOFF - timedelta(minutes=1), True), (NFL_KICKOFF, False)],
    ids=["one-minute-before-kickoff", "at-kickoff"],
)
def test_audit_nfl_kickoff_with_a_utc_offset_is_compared_in_utc(now, expect_picks):
    # Act: 20:00 EDT on 10 September is 00:00 UTC on 11 September.
    picks = _nfl_picks_at(now, kickoff_utc="2026-09-10T20:00:00-04:00")

    # Assert
    assert bool(picks) is expect_picks


def test_audit_nfl_kickoff_without_a_utc_offset_is_rejected():
    # Arrange
    one_hour_before = NFL_KICKOFF - timedelta(hours=1)

    # Act
    with_offset = _nfl_picks_at(one_hour_before, kickoff_utc="2026-09-10T20:00:00-04:00")
    without_offset = _nfl_picks_at(one_hour_before, kickoff_utc="2026-09-10T20:00:00")

    # Assert
    assert with_offset
    assert without_offset == []
