"""MLB collection service — orchestrates provider calls into MLBGameContext."""

from __future__ import annotations

from diagnostics_support import error_info, stage

import logging
import unicodedata
from dataclasses import dataclass
from datetime import datetime, timezone, timedelta

from baseball_domain import (
    BaseballProviderStatus,
    BallparkInfo,
    MLBBattingOrder,
    MLBBattingOrderSlot,
    MLBBullpenArm,
    MLBBullpenState,
    MLBGame,
    MLBGameContext,
    MLBProbablePitcher,
    MLBWeather,
)
from mlb_player_stats import STAT_GROUP_BY_ROLE, rate_stats_from_player_stats
from mlb_provider_ports import (
    BallparkPort,
    BallparkResult,
    BullpenPort,
    BullpenResult,
    MLBLineupsPort,
    MLBLineupsResult,
    MLBPlayerStatsPort,
    MLBPlayerStatsResult,
    MLBPropLinesPort,
    MLBPropLinesResult,
    MLBProviderMeta,
    MLBSchedulePort,
    MLBWeatherPort,
    MLBWeatherResult,
    PlayerSplitsPort,
    ProbablePitcherPort,
    ProbablePitcherResult,
)

logger = logging.getLogger("colmillo.mlb_collection")


@dataclass
class MLBCollectionConfig:
    freshness_threshold_minutes: int = 30
    require_pitcher_for_prediction: bool = True
    require_lineup_for_prediction: bool = True


class MLBCollectionService:
    def __init__(
        self,
        *,
        schedule: MLBSchedulePort,
        pitchers: ProbablePitcherPort,
        lineups: MLBLineupsPort,
        player_stats: MLBPlayerStatsPort,
        splits: PlayerSplitsPort,
        bullpen: BullpenPort,
        weather: MLBWeatherPort,
        ballpark: BallparkPort,
        prop_lines: MLBPropLinesPort | None = None,
        config: MLBCollectionConfig | None = None,
    ) -> None:
        self._schedule = schedule
        self._pitchers = pitchers
        self._lineups = lineups
        self._player_stats = player_stats
        self._splits = splits
        self._bullpen = bullpen
        self._weather = weather
        self._ballpark = ballpark
        self._prop_lines = prop_lines
        self._config = config or MLBCollectionConfig()

    def collect(
        self,
        *,
        game_pk: int,
        game: MLBGame,
        player_ids: list[int] | None = None,
        season: int | None = None,
    ) -> MLBGameContext:
        pitcher_result = self._safe_call_pitchers(game_pk)
        lineup_result = self._safe_call_lineups(game_pk)
        bullpen_home = self._safe_call_bullpen(game.home_team_id, game.game_time_utc[:10] if game.game_time_utc else "")
        bullpen_away = self._safe_call_bullpen(game.away_team_id, game.game_time_utc[:10] if game.game_time_utc else "")
        weather_result = self._safe_call_weather(game_pk, game.game_time_utc)
        ballpark_result = self._safe_call_ballpark(game.venue_id)

        home_pitcher = _build_probable_pitcher(pitcher_result, "home")
        away_pitcher = _build_probable_pitcher(pitcher_result, "away")
        home_order = _build_batting_order(lineup_result, "home")
        away_order = _build_batting_order(lineup_result, "away")
        stats_status = self._attach_rate_stats(
            pitchers=[home_pitcher, away_pitcher],
            orders=[home_order, away_order],
            game=game,
            season=season,
        )
        home_bullpen = _build_bullpen_state(bullpen_home, game.home_team)
        away_bullpen = _build_bullpen_state(bullpen_away, game.away_team)
        weather_model = _build_weather(weather_result)
        ballpark_model = _build_ballpark(ballpark_result)

        player_names: list[str] = []
        if home_pitcher and home_pitcher.player_name:
            player_names.append(home_pitcher.player_name)
        if away_pitcher and away_pitcher.player_name:
            player_names.append(away_pitcher.player_name)
        if home_order:
            player_names.extend(s.player_name for s in home_order.slots if s.player_name)
        if away_order:
            player_names.extend(s.player_name for s in away_order.slots if s.player_name)

        prop_lines_result = self._safe_call_prop_lines(
            game_pk=game_pk,
            home_team=game.home_team,
            away_team=game.away_team,
            date=game.game_time_utc[:10] if game.game_time_utc else "",
            players=player_names,
        )

        provider_status = self._aggregate_status(
            pitcher_result,
            lineup_result,
            weather_result,
            bullpen_home,
            prop_lines_result,
            stats_status=stats_status,
        )

        ctx = MLBGameContext(
            game=game,
            home_probable_pitcher=home_pitcher,
            away_probable_pitcher=away_pitcher,
            home_batting_order=home_order,
            away_batting_order=away_order,
            home_bullpen=home_bullpen,
            away_bullpen=away_bullpen,
            weather=weather_model,
            ballpark=ballpark_model,
            prop_lines=list(prop_lines_result.prop_lines) if prop_lines_result else [],
            provider_status=provider_status,
            retrieved_at_utc=datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        )

        should_reject, reasons = _should_reject(ctx, self._config)
        ctx.should_reject_prediction = should_reject
        ctx.rejection_reasons = reasons

        return ctx

    def _safe_call_pitchers(self, game_pk: int) -> ProbablePitcherResult | None:
        try:
            with stage("mlb_pitchers"):
                result = self._pitchers.get_probable_pitchers(game_pk=game_pk)
            if not result.meta.available:
                logger.warning(
                    "mlb_pitchers_unavailable",
                    extra={"game_pk": game_pk, "provider_status": result.meta.provider_status},
                )
            return result
        except Exception as exc:
            logger.warning("mlb_pitchers_call_failed", extra={"game_pk": game_pk, **error_info(exc)})
            return None

    def _safe_call_lineups(self, game_pk: int) -> MLBLineupsResult | None:
        try:
            with stage("mlb_lineups"):
                result = self._lineups.get_lineups(game_pk=game_pk)
            if not result.meta.available:
                logger.warning(
                    "mlb_lineups_unavailable",
                    extra={"game_pk": game_pk, "provider_status": result.meta.provider_status},
                )
            return result
        except Exception as exc:
            logger.warning("mlb_lineups_call_failed", extra={"game_pk": game_pk, **error_info(exc)})
            return None

    def _safe_call_bullpen(self, team_id: int | None, date: str) -> BullpenResult | None:
        if team_id is None:
            return None
        try:
            with stage("mlb_bullpen"):
                return self._bullpen.get_bullpen_state(team_id=team_id, date=date)
        except Exception as exc:
            logger.warning("mlb_bullpen_call_failed", extra={"team_id": team_id, **error_info(exc)})
            return None

    def _safe_call_weather(self, game_pk: int, game_time_utc: str) -> MLBWeatherResult | None:
        try:
            with stage("mlb_weather"):
                return self._weather.get_weather(game_pk=game_pk, game_time_utc=game_time_utc)
        except Exception as exc:
            logger.warning("mlb_weather_call_failed", extra={"game_pk": game_pk, **error_info(exc)})
            return None

    def _safe_call_ballpark(self, venue_id: int | None) -> BallparkResult | None:
        if venue_id is None:
            return None
        try:
            with stage("mlb_ballpark"):
                return self._ballpark.get_ballpark(venue_id=venue_id)
        except Exception as exc:
            logger.warning("mlb_ballpark_call_failed", extra={"venue_id": venue_id, **error_info(exc)})
            return None

    def _safe_call_prop_lines(
        self,
        game_pk: int,
        home_team: str,
        away_team: str,
        date: str,
        players: list[str] | None = None,
    ) -> MLBPropLinesResult | None:
        if self._prop_lines is None:
            return None
        try:
            with stage("mlb_prop_lines"):
                result = self._prop_lines.get_prop_lines(
                    game_pk=game_pk,
                    home_team=home_team,
                    away_team=away_team,
                    date=date,
                    players=players,
                )
            if not result.meta.available:
                logger.warning(
                    "mlb_prop_lines_unavailable",
                    extra={"game_pk": game_pk, "provider_status": result.meta.provider_status},
                )
            return result
        except Exception as exc:
            logger.warning(
                "mlb_prop_lines_call_failed",
                extra={"game_pk": game_pk, **error_info(exc)},
            )
            return None

    def _attach_rate_stats(
        self,
        *,
        pitchers: list[MLBProbablePitcher | None],
        orders: list[MLBBattingOrder | None],
        game: MLBGame,
        season: int | None,
    ) -> str:
        """Attach StatsAPI per-game rates to each probable pitcher and lineup slot.

        A record is used only when its person ID and name match the slot. The first
        provider failure stops further requests, so an outage costs one timeout
        rather than one per player. Returns the stats provider status.
        """
        game_date = game.game_time_utc[:10] if game.game_time_utc else ""
        stats_season = season if season is not None else _season_of(game_date)
        targets: list[tuple[str, int, MLBProbablePitcher | MLBBattingOrderSlot]] = [
            ("pitcher", pitcher.player_id, pitcher)
            for pitcher in pitchers
            if pitcher is not None and pitcher.player_id is not None
        ] + [
            ("batter", slot.player_id, slot)
            for order in orders
            if order is not None
            for slot in order.slots
            if slot.player_id is not None
        ]
        records: dict[tuple[int, str], MLBPlayerStatsResult | None] = {}
        provider_down = False
        attached = 0
        with stage("mlb_player_stats"):
            for role, player_id, target in targets:
                key = (player_id, STAT_GROUP_BY_ROLE[role])
                if key not in records:
                    records[key] = None if provider_down else self._safe_call_player_stats(player_id, stats_season, key[1])
                    provider_down = provider_down or _provider_down(records[key])
                record = records[key]
                if record is None or not record.meta.available:
                    continue
                if not _describes_player(record, player_id=player_id, player_name=target.player_name):
                    logger.warning("mlb_player_stats_identity_mismatch", extra={"game_pk": game.event_id, "player_id": player_id})
                    continue
                target.rate_stats = rate_stats_from_player_stats(record, role=role, before_date=game_date)
                attached += bool(target.rate_stats)
        status = "ok" if targets and attached == len(targets) else ("partial" if attached else "unavailable")
        logger.info(
            "mlb_player_stats_collected",
            extra={"game_pk": game.event_id, "players": len(targets), "with_stats": attached, "stats_status": status},
        )
        return status

    def _safe_call_player_stats(self, player_id: int, season: int | None, group: str) -> MLBPlayerStatsResult | None:
        try:
            result = self._player_stats.get_player_stats(player_id=player_id, season=season, group=group)
        except Exception as exc:
            logger.warning("mlb_player_stats_call_failed", extra={"player_id": player_id, **error_info(exc)})
            return None
        if not result.meta.available:
            logger.warning(
                "mlb_player_stats_unavailable",
                extra={"player_id": player_id, "provider_status": result.meta.provider_status, "error_message": result.meta.error_message},
            )
        return result

    def _aggregate_status(
        self,
        pitcher_result: ProbablePitcherResult | None,
        lineup_result: MLBLineupsResult | None,
        weather_result: MLBWeatherResult | None,
        bullpen_result: BullpenResult | None,
        prop_lines_result: MLBPropLinesResult | None = None,
        *,
        stats_status: str,
    ) -> BaseballProviderStatus:
        return BaseballProviderStatus(
            stats=stats_status,
            lineup=_meta_to_status(lineup_result.meta if lineup_result else None, self._config.freshness_threshold_minutes),
            weather=_meta_to_status(weather_result.meta if weather_result else None, self._config.freshness_threshold_minutes),
            bullpen=_meta_to_status(bullpen_result.meta if bullpen_result else None, self._config.freshness_threshold_minutes),
            odds=(
                _meta_to_status(prop_lines_result.meta, self._config.freshness_threshold_minutes)
                if prop_lines_result is not None
                else "ok"
            ),
        )


def _provider_down(record: MLBPlayerStatsResult | None) -> bool:
    return record is None or record.meta.error_message == "request_failed"


def _describes_player(record: MLBPlayerStatsResult, *, player_id: int, player_name: str) -> bool:
    return record.player_id == player_id and _name_key(record.player_name or "") == _name_key(player_name)


def _name_key(name: str) -> str:
    # Ignore accents, case and punctuation: "José Ramírez" matches "Jose Ramirez".
    return "".join(ch for ch in unicodedata.normalize("NFKD", name) if ch.isalnum()).casefold()


def _season_of(game_date: str) -> int | None:
    year = game_date[:4]
    return int(year) if len(year) == 4 and year.isdigit() else None


def _meta_to_status(meta: MLBProviderMeta | None, threshold_minutes: int) -> str:
    if meta is None:
        return "unavailable"
    if not meta.available:
        return "unavailable"
    return _check_freshness(meta, threshold_minutes)


def _check_freshness(meta: MLBProviderMeta, threshold_minutes: int) -> str:
    if not meta.available:
        return "unavailable"
    if meta.retrieved_at_utc is None:
        return "ok"
    try:
        retrieved = datetime.fromisoformat(meta.retrieved_at_utc.replace("Z", "+00:00"))
        age = datetime.now(timezone.utc) - retrieved
        if age > timedelta(minutes=threshold_minutes):
            return "stale"
    except (ValueError, TypeError):
        pass
    return "ok"


def _build_probable_pitcher(
    result: ProbablePitcherResult | None, side: str
) -> MLBProbablePitcher | None:
    if result is None or not result.meta.available:
        return None
    pitcher_data = result.home_pitcher if side == "home" else result.away_pitcher
    if pitcher_data is None:
        return None
    return MLBProbablePitcher(
        player_name=pitcher_data.get("fullName", "Unknown"),
        player_id=pitcher_data.get("id"),
        confirmed=pitcher_data.get("confirmed", False),
    )


def _build_batting_order(
    result: MLBLineupsResult | None, side: str
) -> MLBBattingOrder | None:
    if result is None or not result.meta.available:
        return None
    order_data = result.home_order if side == "home" else result.away_order
    if not order_data:
        return MLBBattingOrder(team=side, confirmed=result.confirmed, slots=[])
    slots = [
        MLBBattingOrderSlot(
            position=idx + 1,
            player_name=p.get("fullName", "Unknown"),
            player_id=p.get("id"),
            field_position=p.get("position"),
        )
        for idx, p in enumerate(order_data)
    ]
    return MLBBattingOrder(team=side, confirmed=result.confirmed, slots=slots)


def _build_bullpen_state(
    result: BullpenResult | None, team: str
) -> MLBBullpenState | None:
    if result is None or not result.meta.available:
        return None
    arms = [
        MLBBullpenArm(
            player_name=arm.get("fullName", "Unknown"),
            player_id=arm.get("id"),
            available=arm.get("available", True),
        )
        for arm in result.arms
    ]
    return MLBBullpenState(team=team, arms=arms)


def _build_weather(result: MLBWeatherResult | None) -> MLBWeather | None:
    if result is None or not result.meta.available:
        return None
    return MLBWeather(
        temp_f=result.temp_f,
        wind_mph=result.wind_mph,
        wind_direction=result.wind_direction,
        dome=result.dome,
        source=result.meta.source,
        retrieved_at_utc=result.meta.retrieved_at_utc,
    )


def _build_ballpark(result: BallparkResult | None) -> BallparkInfo | None:
    if result is None or not result.meta.available:
        return None
    return BallparkInfo(
        name=result.venue_name,
        park_factor=result.park_factor,
        hr_factor=result.hr_factor,
    )


def _should_reject(
    ctx: MLBGameContext, config: MLBCollectionConfig
) -> tuple[bool, list[str]]:
    reasons: list[str] = []

    pitcher_confirmed = False
    if ctx.home_probable_pitcher and ctx.home_probable_pitcher.confirmed:
        pitcher_confirmed = True
    if ctx.away_probable_pitcher and ctx.away_probable_pitcher.confirmed:
        pitcher_confirmed = True

    lineup_confirmed = False
    if ctx.home_batting_order and ctx.home_batting_order.confirmed:
        lineup_confirmed = True
    if ctx.away_batting_order and ctx.away_batting_order.confirmed:
        lineup_confirmed = True

    if not pitcher_confirmed and config.require_pitcher_for_prediction:
        reasons.append("no_confirmed_pitcher")
    if not lineup_confirmed and config.require_lineup_for_prediction:
        reasons.append("no_confirmed_lineup")

    should_reject = (
        not pitcher_confirmed
        and not lineup_confirmed
        and config.require_pitcher_for_prediction
        and config.require_lineup_for_prediction
    )

    return should_reject, reasons
