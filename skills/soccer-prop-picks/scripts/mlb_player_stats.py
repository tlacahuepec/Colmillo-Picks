"""Validated per-game MLB statistics for the baseball scorer.

The scorer reads ``<stat>_per_game`` and ``<stat>_last5_per_game`` for each
market, the season and last-five rate stats listed in docs/mlb-architecture.md.
Season rates are season totals divided by games played. Recent rates average the
five most recent valid games before the game date, or every valid game when fewer
were played, as the NFL scorer does. Missing or malformed values are left out,
never defaulted, so the scorer flags the input as missing.
"""

from __future__ import annotations

import math
import re
from collections.abc import Callable
from datetime import date, datetime
from statistics import fmean
from typing import Any

from mlb_provider_ports import MLBPlayerStatsResult

RECENT_GAMES = 5
STAT_GROUP_BY_ROLE: dict[str, str] = {"batter": "hitting", "pitcher": "pitching"}

_OUTS_PER_INNING = 3
# StatsAPI writes innings as whole innings plus outs: "6.2" is six innings and two outs.
_INNINGS_NOTATION = re.compile(r"(\d+)(?:\.([012]))?")


def _count(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if not math.isfinite(value) or value < 0 or not float(value).is_integer():
        return None
    return float(value)


def _outs_recorded(innings_pitched: Any) -> float | None:
    if isinstance(innings_pitched, bool) or not isinstance(innings_pitched, (str, int, float)):
        return None
    notation = _INNINGS_NOTATION.fullmatch(str(innings_pitched))
    if notation is None:
        return None
    whole_innings, extra_outs = notation.groups()
    return float(int(whole_innings) * _OUTS_PER_INNING + int(extra_outs or 0))


_RATE_SOURCES: dict[str, dict[str, tuple[str, Callable[[Any], float | None]]]] = {
    "batter": {
        "hits": ("hits", _count),
        "tb": ("totalBases", _count),
        "runs": ("runs", _count),
        "rbi": ("rbi", _count),
        "hr": ("homeRuns", _count),
        "bb": ("baseOnBalls", _count),
        "k": ("strikeOuts", _count),
    },
    "pitcher": {
        "k": ("strikeOuts", _count),
        "bb": ("baseOnBalls", _count),
        "outs": ("inningsPitched", _outs_recorded),
    },
}


def rate_stats_from_player_stats(
    stats: MLBPlayerStatsResult, *, role: str, before_date: str
) -> dict[str, float]:
    """Return the scorer inputs that one player's StatsAPI record supports.

    ``role`` is "batter" or "pitcher". Only game logs dated before ``before_date``
    (YYYY-MM-DD) count toward recent form, so the game being scored never does.
    """
    sources = _RATE_SOURCES.get(role)
    if sources is None or not stats.meta.available:
        return {}
    games_played = _count(stats.season_stats.get("gamesPlayed"))
    recent_logs = _logs_before(stats.game_log, _parse_date(before_date))
    rates: dict[str, float] = {}
    for prefix, (field, convert) in sources.items():
        season_total = convert(stats.season_stats.get(field))
        if games_played and season_total is not None:
            rates[f"{prefix}_per_game"] = season_total / games_played
        recent = [value for value in (convert(log.get(field)) for log in recent_logs) if value is not None]
        if recent:
            rates[f"{prefix}_last5_per_game"] = fmean(recent[:RECENT_GAMES])
    return rates


def _logs_before(game_log: list[dict[str, Any]], cutoff: date | None) -> list[dict[str, Any]]:
    if cutoff is None:
        return []
    dated = [
        (played_on, log)
        for log in game_log
        if isinstance(log, dict)
        and (played_on := _parse_date(log.get("date"))) is not None
        and played_on < cutoff
    ]
    dated.sort(key=lambda item: item[0], reverse=True)
    return [log for _, log in dated]


def _parse_date(value: Any) -> date | None:
    if not isinstance(value, str):
        return None
    try:
        return datetime.strptime(value, "%Y-%m-%d").date()
    except ValueError:
        return None
