"""Verified start times that schedule automatic outcome grading.

The worker grades a pick a fixed delay after ``scheduled_kickoff_utc``. Storing
an invented time (the deterministic soccer fixture's 19:45, or an uncited LLM
answer) could grade a game before it ends, so only these sources count:

- soccer: ``match.kickoff_utc`` when the fixture provider succeeded without
  fallback and cited at least one source;
- baseball: ``game_time_utc`` from the MLB StatsAPI schedule;
- NFL: ``game.kickoff_utc`` on a game verified with search citations.

Basketball tip-off times come from an uncited LLM answer and are not used.
Every time must carry a UTC offset; naive times are ambiguous and rejected.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime, timezone
from typing import Any


def verified_kickoff_utc(*, sport: str, match_inputs: Mapping[str, Any]) -> datetime | None:
    """Return the verified start time in UTC, or None when grading can't be scheduled."""
    if sport == "soccer":
        return _soccer_kickoff(match_inputs)
    if sport == "baseball":
        return _baseball_first_pitch(match_inputs)
    if sport == "nfl":
        return _nfl_kickoff(match_inputs)
    return None


def _soccer_kickoff(match_inputs: Mapping[str, Any]) -> datetime | None:
    provider_status = _mapping(_mapping(match_inputs.get("validation")).get("provider_status"))
    fixture_status = _mapping(provider_status.get("fixture"))
    cited = _mapping(match_inputs.get("sources")).get("fixture")
    if fixture_status.get("success") is not True or fixture_status.get("fallback_used") is not False or not cited:
        return None
    return _aware_utc(_mapping(match_inputs.get("match")).get("kickoff_utc"))


def _baseball_first_pitch(match_inputs: Mapping[str, Any]) -> datetime | None:
    if _mapping(match_inputs.get("data_quality")).get("source") != "mlb_statsapi":
        return None
    return _aware_utc(match_inputs.get("game_time_utc"))


def _nfl_kickoff(match_inputs: Mapping[str, Any]) -> datetime | None:
    game = _mapping(match_inputs.get("game"))
    if not game.get("source_urls"):
        return None
    return _aware_utc(game.get("kickoff_utc"))


def _mapping(value: Any) -> Mapping[str, Any]:
    return value if isinstance(value, Mapping) else {}


def _aware_utc(value: Any) -> datetime | None:
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        return None
    return parsed.astimezone(timezone.utc)
