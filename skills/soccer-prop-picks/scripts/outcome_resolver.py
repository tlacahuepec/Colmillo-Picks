"""Outcome resolution engine for settled picks.

Compares post-match stats against pick lines to determine win/loss/push/void,
then records results via the outcome recorder.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Protocol

from llm_post_match_stats import LLMPostMatchStatsProvider, PostMatchPlayerStat

_GRADABLE_DIRECTIONS = frozenset({"over", "under"})


class OutcomeRecorder(Protocol):
    """Protocol for recording resolved outcomes."""

    def __call__(self, pick_id: str, outcomes: list[dict[str, Any]]) -> Any: ...


@dataclass
class ResolutionResult:
    """Encapsulates a resolution outcome string."""

    value: str

    @classmethod
    def from_comparison(cls, *, actual: float | int, line: float, direction: str) -> str:
        side = str(direction or "").strip().lower()
        if side not in _GRADABLE_DIRECTIONS:
            return cls.void()
        if actual == line:
            return "push"
        if side == "over":
            return "win" if actual > line else "loss"
        return "win" if actual < line else "loss"

    @classmethod
    def void(cls) -> str:
        return "void"


class OutcomeResolver:
    """Resolves pick outcomes using LLM-fetched post-match stats."""

    def __init__(
        self,
        *,
        stats_provider: LLMPostMatchStatsProvider,
        outcome_recorder: OutcomeRecorder,
    ) -> None:
        self._stats_provider = stats_provider
        self._outcome_recorder = outcome_recorder

    def resolve(
        self,
        *,
        pick_id: str,
        picks: list[dict[str, Any]],
        game_status: str | None = None,
        match_description: str | None = None,
    ) -> list[dict[str, Any]]:
        """Grade picks against post-match stats and record any results.

        ``match_description`` should identify the fixture (teams, sport, kickoff)
        so the stats provider can find the right box score.
        """
        if game_status == "postponed":
            results = [
                {"rank": p["rank"], "player": p["player"], "market": p["market"], "result": "void"}
                for p in picks
            ]
            if results:
                self._outcome_recorder(pick_id, results)
            return results

        try:
            all_stats = self._stats_provider.fetch_player_stats(
                match_description=match_description or f"pick-{pick_id}",
                picks=picks,
            )
        except ValueError:
            return [
                {"rank": p["rank"], "player": p["player"], "market": p["market"], "result": "void"}
                for p in picks
            ]

        stats_by_key: dict[tuple[str, str], PostMatchPlayerStat] = {
            _stat_key(s.player, s.market): s for s in all_stats
        }

        results: list[dict[str, Any]] = []
        for pick in picks:
            key = _stat_key(pick["player"], pick["market"])
            stat = stats_by_key.get(key)

            if stat is None:
                results.append({
                    "rank": pick["rank"],
                    "player": pick["player"],
                    "market": pick["market"],
                    "result": ResolutionResult.void(),
                })
                continue

            if stat.confidence != "high":
                continue

            outcome = ResolutionResult.from_comparison(
                actual=stat.actual_value,
                line=pick["line"],
                direction=pick["direction"],
            )
            results.append({
                "rank": pick["rank"],
                "player": pick["player"],
                "market": pick["market"],
                "result": outcome,
            })

        if results:
            self._outcome_recorder(pick_id, results)

        return results


def build_match_description(
    *,
    title: str,
    sport: str | None = None,
    competition: str | None = None,
    kickoff_utc: datetime | str | None = None,
) -> str:
    """Describe a settled match so the stats provider can locate its box score.

    Example: ``"Juve vs Milan (soccer; Serie A; kickoff 2026-05-03T18:45:00Z)"``.
    """
    context = [value.strip() for value in (sport, competition) if value and value.strip()]
    kickoff = _format_kickoff_utc(kickoff_utc)
    if kickoff:
        context.append(f"kickoff {kickoff}")
    label = title.strip()
    return f"{label} ({'; '.join(context)})" if context else label


def _format_kickoff_utc(kickoff_utc: datetime | str | None) -> str:
    if isinstance(kickoff_utc, datetime):
        # SQLite drops tzinfo even on timezone-aware columns; stored kickoffs are UTC.
        aware = kickoff_utc if kickoff_utc.tzinfo else kickoff_utc.replace(tzinfo=timezone.utc)
        return aware.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return str(kickoff_utc or "").strip()


def _stat_key(player: str, market: str) -> tuple[str, str]:
    """Match LLM-reported stats to picks regardless of letter case and spacing."""
    return (" ".join(str(player).split()).casefold(), " ".join(str(market).split()).casefold())
