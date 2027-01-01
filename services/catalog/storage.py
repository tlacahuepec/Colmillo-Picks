"""SQLite persistence for normalized sports catalog records.

The store keeps immutable snapshots alongside a current event index. Provider
payload archival and its privacy policy belong to issue #323; this layer stores
only archive references and normalized contract data.
"""

from __future__ import annotations

import json
import logging
import re
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

from services.catalog.contracts import (
    CanonicalRef,
    CatalogEvent,
    CatalogSnapshot,
    SourceObservation,
    catalog_event_from_dict,
    snapshot_from_dict,
    to_catalog_dict,
)
from services.catalog.archive import ArchivePolicy, archive_expiry, prepare_archive, utc_now


logger = logging.getLogger("colmillo.catalog.storage")


def _normalized_key(value: str) -> str:
    """Normalize provider labels for comparisons without inventing an identity."""
    return re.sub(r"[^a-z0-9]+", "_", value.casefold()).strip("_")


_SQLITE_MAX_INTEGER = (1 << 63) - 1
_UPSERT_OBSERVATION = """
    INSERT INTO catalog_observations
        (observation_id,provider,observed_at,source_url,provider_record_id,
         raw_archive_id,extraction_method,provider_version,confidence)
    VALUES (:observation_id,:provider,:observed_at,:source_url,:provider_record_id,
            :raw_archive_id,:extraction_method,:provider_version,:confidence)
    ON CONFLICT(observation_id) DO UPDATE SET
        provider=excluded.provider, observed_at=excluded.observed_at,
        source_url=excluded.source_url, provider_record_id=excluded.provider_record_id,
        raw_archive_id=excluded.raw_archive_id, extraction_method=excluded.extraction_method,
        provider_version=excluded.provider_version, confidence=excluded.confidence
"""


class CatalogRefreshSuperseded(RuntimeError):
    """The refresh attempt no longer owns the right to publish."""


class CatalogStore:
    """Small SQLite repository with idempotent writes and immutable snapshots."""

    def __init__(self, path: str | Path):
        self.path = str(path)
        Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        self._initialize()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        connection = sqlite3.connect(self.path, timeout=5, check_same_thread=False)
        connection.row_factory = sqlite3.Row
        try:
            connection.execute("PRAGMA foreign_keys=ON")
            with connection:
                yield connection
        finally:
            connection.close()

    def _initialize(self) -> None:
        with self._connect() as connection:
            connection.execute("PRAGMA journal_mode=WAL")
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS catalog_events (
                    event_id TEXT PRIMARY KEY,
                    sport TEXT NOT NULL,
                    league TEXT NOT NULL,
                    start_time TEXT NOT NULL,
                    status TEXT NOT NULL,
                    payload TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS catalog_events_start_id
                    ON catalog_events(start_time, event_id);
                CREATE INDEX IF NOT EXISTS catalog_events_sport_start_id
                    ON catalog_events(sport, start_time, event_id);
                DROP INDEX IF EXISTS catalog_events_sport_start;
                CREATE TABLE IF NOT EXISTS catalog_snapshots (
                    snapshot_id TEXT PRIMARY KEY,
                    event_id TEXT NOT NULL REFERENCES catalog_events(event_id),
                    created_at TEXT NOT NULL,
                    as_of TEXT NOT NULL,
                    completeness TEXT NOT NULL,
                    payload TEXT NOT NULL,
                    normalization_version TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS catalog_snapshots_event_created
                    ON catalog_snapshots(event_id, created_at DESC);
                CREATE TABLE IF NOT EXISTS catalog_observations (
                    observation_id TEXT PRIMARY KEY,
                    provider TEXT NOT NULL,
                    observed_at TEXT NOT NULL,
                    source_url TEXT,
                    provider_record_id TEXT,
                    raw_archive_id TEXT,
                    extraction_method TEXT NOT NULL,
                    provider_version TEXT,
                    confidence TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS catalog_observations_provider_time
                    ON catalog_observations(provider, observed_at DESC);
                CREATE TABLE IF NOT EXISTS catalog_job_runs (
                    job_id TEXT PRIMARY KEY,
                    run_date TEXT NOT NULL,
                    state TEXT NOT NULL,
                    started_at TEXT,
                    updated_at TEXT NOT NULL,
                    checkpoint TEXT,
                    summary TEXT,
                    lease_owner TEXT,
                    lease_until TEXT,
                    attempt INTEGER NOT NULL DEFAULT 1
                );
                CREATE TABLE IF NOT EXISTS catalog_raw_archives (
                    archive_id TEXT PRIMARY KEY,
                    provider TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    expires_at TEXT NOT NULL,
                    payload TEXT NOT NULL,
                    warning TEXT NOT NULL,
                    read_count INTEGER NOT NULL DEFAULT 0
                );
                CREATE TABLE IF NOT EXISTS match_discovery_cache (
                    cache_key TEXT PRIMARY KEY,
                    response_json TEXT NOT NULL,
                    confidence TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    expires_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS match_discovery_cache_expiry
                    ON match_discovery_cache(expires_at);
                CREATE TABLE IF NOT EXISTS catalog_sport_settings (
                    sport TEXT PRIMARY KEY,
                    enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)),
                    discovered_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS catalog_league_priorities (
                    sport TEXT NOT NULL,
                    league TEXT NOT NULL,
                    priority INTEGER NOT NULL CHECK(priority >= 0 AND priority <= 100),
                    updated_at TEXT NOT NULL,
                    PRIMARY KEY (sport, league)
                );
                """
            )
            connection.execute("BEGIN IMMEDIATE")
            existing = {row[1] for row in connection.execute("PRAGMA table_info(catalog_job_runs)")}
            for name, definition in (("lease_owner", "TEXT"), ("lease_until", "TEXT"), ("attempt", "INTEGER NOT NULL DEFAULT 1")):
                if name not in existing:
                    connection.execute(f"ALTER TABLE catalog_job_runs ADD COLUMN {name} {definition}")
            connection.execute("""CREATE INDEX IF NOT EXISTS catalog_job_runs_date_attempt
                                  ON catalog_job_runs(run_date, attempt DESC, updated_at DESC)""")
            connection.execute("DROP INDEX IF EXISTS catalog_job_runs_date")
            self._bootstrap_sport_settings(connection)
            self._bootstrap_league_priorities(connection)

    @staticmethod
    def normalize_sport(value: str) -> str:
        """Return the stable key used by catalog persistence policy."""
        normalized = _normalized_key(value)
        if not normalized:
            raise ValueError("sport must contain letters or numbers")
        return normalized

    def _bootstrap_sport_settings(self, connection: sqlite3.Connection) -> None:
        """Seed supported sports once and retain all historical sport discoveries."""
        now = utc_now()
        existing = connection.execute("SELECT COUNT(*) FROM catalog_sport_settings").fetchone()[0]
        if existing:
            return
        enabled_defaults = {"soccer", "basketball", "baseball", "nfl"}
        discovered = {
            self.normalize_sport(row[0])
            for row in connection.execute("SELECT DISTINCT sport FROM catalog_events")
        }
        for sport in sorted(enabled_defaults | discovered):
            connection.execute(
                "INSERT INTO catalog_sport_settings(sport,enabled,discovered_at,updated_at) VALUES (?,?,?,?)",
                (sport, int(sport in enabled_defaults), now, now),
            )

    def _bootstrap_league_priorities(self, connection: sqlite3.Connection) -> None:
        """Seed transparent defaults without overwriting a user's choices."""
        defaults = {
            "soccer": {
                "world_cup": 100, "champions_league": 99, "europa_league": 97,
                "copa_america": 96, "euro": 96, "nations_league": 94,
                "world_cup_qualifying": 93, "concaaf_gold_cup": 92, "afcon": 92,
                "conference_league": 90, "premier_league": 89, "la_liga": 88,
                "bundesliga": 88, "serie_a": 87, "ligue_1": 86, "brasileirao": 84,
                "liga_mx": 83, "mls": 82, "primeira_liga": 80, "eredivisie": 79,
                "argentina_primera": 78, "championship": 76, "scottish_premiership": 74,
                "belgian_pro_league": 72, "turkish_super_lig": 72,
            },
            "nfl": {"nfl": 100},
            "basketball": {"nba": 100, "olympics": 98, "fiba_world_cup": 97,
                           "fiba_americup": 90, "eurobasket": 90, "fiba_asia_cup": 88,
                           "afrobasket": 88, "wnba": 82},
            "baseball": {"mlb": 100, "world_baseball_classic": 98, "premier12": 95,
                         "olympics": 94, "caribbean_series": 86},
        }
        now = utc_now()
        for sport, leagues in defaults.items():
            for league, priority in leagues.items():
                connection.execute(
                    "INSERT OR IGNORE INTO catalog_league_priorities(sport,league,priority,updated_at) VALUES (?,?,?,?)",
                    (sport, league, priority, now),
                )

    def _register_discovered_sport(self, connection: sqlite3.Connection, sport: str) -> str:
        """Record discovery without changing an existing visibility setting."""
        key = self.normalize_sport(sport)
        now = utc_now()
        connection.execute(
            """INSERT INTO catalog_sport_settings(sport,enabled,discovered_at,updated_at)
               VALUES (?,?,?,?) ON CONFLICT(sport) DO NOTHING""",
            (key, 0, now, now),
        )
        return key

    def register_discovered_sport(self, sport: str) -> str:
        with self._connect() as connection:
            return self._register_discovered_sport(connection, sport)

    def set_sport_enabled(self, sport: str, *, enabled: bool) -> dict:
        with self._connect() as connection:
            key = self._register_discovered_sport(connection, sport)
            connection.execute(
                "UPDATE catalog_sport_settings SET enabled=?,updated_at=? WHERE sport=?",
                (int(enabled), utc_now(), key),
            )
        return {"sport": key, "enabled": enabled}

    def is_sport_enabled(self, sport: str) -> bool:
        key = self.normalize_sport(sport)
        with self._connect() as connection:
            row = connection.execute(
                "SELECT enabled FROM catalog_sport_settings WHERE sport=?", (key,)
            ).fetchone()
        return bool(row["enabled"]) if row is not None else False

    def list_sport_settings(self) -> list[dict]:
        with self._connect() as connection:
            rows = connection.execute(
                "SELECT sport,enabled,discovered_at,updated_at FROM catalog_sport_settings ORDER BY sport"
            ).fetchall()
            event_rows = connection.execute("SELECT sport,COUNT(*) AS count FROM catalog_events GROUP BY sport").fetchall()
        counts: dict[str, int] = {}
        for row in event_rows:
            key = self.normalize_sport(row["sport"])
            counts[key] = counts.get(key, 0) + row["count"]
        return [
            {**dict(row), "enabled": bool(row["enabled"]), "retained_events": counts.get(row["sport"], 0)}
            for row in rows
        ]

    def list_league_priorities(self) -> list[dict]:
        with self._connect() as connection:
            rows = connection.execute(
                "SELECT sport,league,priority,updated_at FROM catalog_league_priorities "
                "ORDER BY sport, priority DESC, league"
            ).fetchall()
        return [dict(row) for row in rows]

    def set_league_priority(self, sport: str, league: str, *, priority: int) -> dict:
        sport_key = self.normalize_sport(sport)
        league_key = self.normalize_sport(league)
        if not 0 <= priority <= 100:
            raise ValueError("priority must be between 0 and 100")
        now = utc_now()
        with self._connect() as connection:
            connection.execute(
                """INSERT INTO catalog_league_priorities(sport,league,priority,updated_at)
                   VALUES (?,?,?,?)
                   ON CONFLICT(sport,league) DO UPDATE SET priority=excluded.priority,updated_at=excluded.updated_at""",
                (sport_key, league_key, priority, now),
            )
        return {"sport": sport_key, "league": league_key, "priority": priority, "updated_at": now}

    def delete_league_priority(self, sport: str, league: str) -> bool:
        with self._connect() as connection:
            result = connection.execute(
                "DELETE FROM catalog_league_priorities WHERE sport=? AND league=?",
                (self.normalize_sport(sport), self.normalize_sport(league)),
            )
        return result.rowcount > 0

    def upsert_event(self, event: CatalogEvent) -> None:
        payload = json.dumps(to_catalog_dict(event), allow_nan=False)
        with self._connect() as connection:
            self._register_discovered_sport(connection, event.sport)
            self._upsert_event(connection, event, payload)

    def _upsert_event(
        self, connection: sqlite3.Connection, event: CatalogEvent, payload: str,
    ) -> None:
        """Update the current event index using the caller's transaction."""
        connection.execute(
            """INSERT INTO catalog_events
               (event_id,sport,league,start_time,status,payload,updated_at)
               VALUES (?,?,?,?,?,?,?)
               ON CONFLICT(event_id) DO UPDATE SET
               sport=excluded.sport, league=excluded.league,
               start_time=excluded.start_time, status=excluded.status,
               payload=excluded.payload, updated_at=excluded.updated_at""",
            (event.event_id, event.sport, event.league, event.start_time,
             event.status, payload, datetime.now(timezone.utc).isoformat()),
        )

    def save_observation(self, observation: SourceObservation) -> None:
        with self._connect() as connection:
            connection.execute(_UPSERT_OBSERVATION, to_catalog_dict(observation))

    def save_snapshot(self, snapshot: CatalogSnapshot) -> None:
        """Commit a new snapshot and its references atomically; replayed IDs are no-ops."""
        self._save_snapshot(snapshot, refresh_job_id=None)

    def save_refresh_snapshot(self, snapshot: CatalogSnapshot, *, job_id: str) -> bool:
        """Return False for disabled sports; a superseded job cannot write any records."""
        return self._save_snapshot(snapshot, refresh_job_id=job_id)

    def _save_snapshot(self, snapshot: CatalogSnapshot, *, refresh_job_id: str | None) -> bool:
        """Fence refresh effects and snapshot publication in the same write transaction."""
        record = to_catalog_dict(snapshot)
        payload = json.dumps(record, allow_nan=False)
        event_payload = json.dumps(record["event"], allow_nan=False)
        with self._connect() as connection:
            connection.execute("BEGIN IMMEDIATE")
            if refresh_job_id is not None:
                active = connection.execute(
                    "SELECT 1 FROM catalog_job_runs WHERE job_id=? AND state='running'", (refresh_job_id,),
                ).fetchone()
                if not active:
                    raise CatalogRefreshSuperseded("Catalog refresh no longer owns this attempt.")
                key = self._register_discovered_sport(connection, snapshot.event.sport)
                if not connection.execute(
                    "SELECT enabled FROM catalog_sport_settings WHERE sport=?", (key,),
                ).fetchone()["enabled"]:
                    return False
            if connection.execute(
                "SELECT 1 FROM catalog_snapshots WHERE snapshot_id=?", (snapshot.snapshot_id,)
            ).fetchone():
                return True
            if refresh_job_id is None:
                self._register_discovered_sport(connection, snapshot.event.sport)
            self._upsert_event(connection, snapshot.event, event_payload)
            connection.executemany(_UPSERT_OBSERVATION, record["source_observations"])
            connection.execute(
                """INSERT INTO catalog_snapshots
                   (snapshot_id,event_id,created_at,as_of,completeness,payload,normalization_version)
                   VALUES (?,?,?,?,?,?,?)""",
                (snapshot.snapshot_id, snapshot.event.event_id, snapshot.created_at,
                 snapshot.as_of, snapshot.completeness.value, payload,
                 snapshot.normalization_version),
            )
            return True

    def get_discovery_cache(self, cache_key: str, *, now: str) -> dict | None:
        with self._connect() as connection:
            row = connection.execute(
                "SELECT response_json,confidence,created_at,expires_at FROM match_discovery_cache WHERE cache_key=? AND expires_at>?",
                (cache_key, now),
            ).fetchone()
        if row is None:
            return None
        response = self._decode_snapshot(row["response_json"])
        response["cache_status"] = "cached"
        response["cache_confidence"] = row["confidence"]
        response["cache_expires_at"] = row["expires_at"]
        return response

    def save_discovery_cache(
        self, *, cache_key: str, response: dict, confidence: str, created_at: str, expires_at: str,
    ) -> None:
        payload = json.dumps(response, ensure_ascii=True, allow_nan=False)
        with self._connect() as connection:
            connection.execute("DELETE FROM match_discovery_cache WHERE expires_at<=?", (created_at,))
            connection.execute(
                """INSERT INTO match_discovery_cache(cache_key,response_json,confidence,created_at,expires_at)
                   VALUES(?,?,?,?,?)
                   ON CONFLICT(cache_key) DO UPDATE SET response_json=excluded.response_json,
                   confidence=excluded.confidence,created_at=excluded.created_at,expires_at=excluded.expires_at""",
                (cache_key, payload, confidence, created_at, expires_at),
            )

    def clear_discovery_cache(self, cache_key: str) -> bool:
        with self._connect() as connection:
            result = connection.execute("DELETE FROM match_discovery_cache WHERE cache_key=?", (cache_key,))
        return bool(result.rowcount)

    @staticmethod
    def _decode_snapshot(payload: str) -> dict:
        value = json.loads(payload)
        if not isinstance(value, dict):
            raise ValueError("Stored catalog snapshot is not an object")
        return value

    def get_snapshot(self, snapshot_id: str) -> dict | None:
        with self._connect() as connection:
            row = connection.execute(
                "SELECT payload FROM catalog_snapshots WHERE snapshot_id=?", (snapshot_id,)
            ).fetchone()
        return self._decode_snapshot(row["payload"]) if row else None

    def get_latest_snapshot(self, event_id: str) -> dict | None:
        with self._connect() as connection:
            return self._latest_snapshot(connection, event_id)

    def _latest_snapshot(self, connection: sqlite3.Connection, event_id: str) -> dict | None:
        row = connection.execute(
            """SELECT payload FROM catalog_snapshots
               WHERE event_id=? ORDER BY created_at DESC, snapshot_id DESC LIMIT 1""",
            (event_id,),
        ).fetchone()
        return self._decode_snapshot(row["payload"]) if row else None

    def get_latest_snapshot_object(self, event_id: str) -> CatalogSnapshot | None:
        """Return the latest snapshot for event_id as a typed CatalogSnapshot."""
        record = self.get_latest_snapshot(event_id)
        return snapshot_from_dict(record) if record is not None else None

    @staticmethod
    def _team_match_score(team: CanonicalRef | None, target: str) -> int:
        """Rank an exact name/alias above a partial name, with zero denoting no match."""
        if not team or not target:
            return 0
        names = (team.canonical_id, team.canonical_id.rsplit(":", 1)[-1],
                 team.display_name, *team.provider_ids.values())
        candidates = {_normalized_key(name) for name in names if isinstance(name, str) and name}
        if target in candidates:
            return 2
        return int(any(min(len(target), len(name)) >= 3 and (target in name or name in target)
                       for name in candidates))

    def find_snapshot(
        self,
        *,
        sport: str,
        home_team: str,
        away_team: str,
        event_date: str,
    ) -> CatalogSnapshot | None:
        """Find the latest CatalogSnapshot matching sport, teams, and event date."""
        try:
            norm_sport = self.normalize_sport(sport)
            day = datetime.fromisoformat(event_date).date().isoformat()
        except ValueError:
            logger.warning("catalog_lookup_invalid_request")
            return None

        home, away = _normalized_key(home_team), _normalized_key(away_team)
        with self._connect() as connection:
            connection.execute("BEGIN")
            rows = connection.execute(
                """SELECT e.event_id,e.payload,EXISTS(
                       SELECT 1 FROM catalog_snapshots s WHERE s.event_id=e.event_id
                   ) AS published FROM catalog_events e WHERE e.sport=? AND e.start_time GLOB ?""",
                (norm_sport, day + "*"),
            )
            best_rank = (0, False)
            matching_event_id: str | None = None
            for row in rows:
                try:
                    event = catalog_event_from_dict(self._decode_snapshot(row["payload"]))
                except (ValueError, KeyError, TypeError, AttributeError) as exc:
                    logger.warning("catalog_event_invalid", extra={"exception_type": type(exc).__name__})
                    continue
                h = self._team_match_score(event.home_team, home)
                a = self._team_match_score(event.away_team, away)
                if h and a:
                    # Publication breaks identity ties; it must not outrank a better fixture match.
                    published = bool(row["published"])
                    rank = (h + a, published)
                    if rank > best_rank:
                        best_rank = rank
                        matching_event_id = row["event_id"] if published else None
                    elif rank == best_rank:
                        matching_event_id = None
            if matching_event_id is None:
                return None
            record = self._latest_snapshot(connection, matching_event_id)
            return snapshot_from_dict(record) if record is not None else None

    def list_events(self, *, sport: str | None = None, start_from: str | None = None,
                    start_to: str | None = None, limit: int = 100, offset: int = 0,
                    include_disabled: bool = False) -> list[dict]:
        """Read one ordered page, applying visibility before limit and offset."""
        conditions, params = [], []
        if sport:
            conditions.append("e.sport=?")
            params.append(sport)
        if start_from:
            conditions.append("e.start_time>=?")
            params.append(start_from)
        if start_to:
            conditions.append("e.start_time<?")
            params.append(start_to)
        where = " WHERE " + " AND ".join(conditions) if conditions else ""
        with self._connect() as connection:
            join = ""
            if not include_disabled:
                # Historical event rows retain provider spellings; settings use normalized keys.
                connection.create_function("sport_key", 1, self.normalize_sport, deterministic=True)
                join = " JOIN catalog_sport_settings s ON s.sport=sport_key(e.sport) AND s.enabled=1"
            rows = connection.execute(
                "SELECT e.payload FROM catalog_events e" + join + where
                + " ORDER BY e.start_time,e.event_id LIMIT ? OFFSET ?",
                (*params, min(max(limit, 1), 1000), min(max(offset, 0), _SQLITE_MAX_INTEGER)),
            ).fetchall()
        return [self._decode_snapshot(row["payload"]) for row in rows]

    def health(self, *, operational: bool = False) -> dict:
        with self._connect() as connection:
            counts = connection.execute(
                """SELECT (SELECT COUNT(*) FROM catalog_events) AS events,
                          (SELECT COUNT(*) FROM catalog_snapshots) AS snapshots,
                          (SELECT COUNT(*) FROM catalog_observations) AS observations"""
            ).fetchone()
            result = {"available": True, "path": self.path, **dict(counts)}
            if operational:
                result["raw_archives"] = connection.execute(
                    "SELECT COUNT(*) FROM catalog_raw_archives"
                ).fetchone()[0]
                result["jobs_by_state"] = {row["state"]: row["count"] for row in connection.execute(
                    "SELECT state, COUNT(*) AS count FROM catalog_job_runs GROUP BY state"
                )}
        return result

    def save_raw_archive(self, *, provider: str, payload: object,
                         created_at: str | None = None,
                         policy: ArchivePolicy = ArchivePolicy()) -> str:
        created = created_at or utc_now()
        archive_id, encoded = prepare_archive(payload, policy=policy)
        with self._connect() as connection:
            connection.execute(
                "INSERT OR IGNORE INTO catalog_raw_archives (archive_id,provider,created_at,expires_at,payload,warning) VALUES (?,?,?,?,?,?)",
                (archive_id, provider, created, archive_expiry(created, policy), encoded,
                 "Provider source archive; may contain unverified or sensitive source material."),
            )
        return archive_id

    def get_raw_archive(self, archive_id: str) -> dict | None:
        with self._connect() as connection:
            row = connection.execute("SELECT archive_id,provider,created_at,expires_at,payload,warning FROM catalog_raw_archives WHERE archive_id=?", (archive_id,)).fetchone()
            if not row:
                return None
            connection.execute("UPDATE catalog_raw_archives SET read_count=read_count+1 WHERE archive_id=?", (archive_id,))
        result = dict(row)
        result["payload"] = json.loads(result["payload"])
        return result

    def purge_expired_archives(self, *, now: str | None = None) -> int:
        with self._connect() as connection:
            result = connection.execute("DELETE FROM catalog_raw_archives WHERE expires_at<=?", (now or utc_now(),))
        return result.rowcount

    def acquire_job(self, *, job_id: str, run_date: str, now: str,
                    lease_until: str, force: bool = False) -> bool:
        """Claim one daily run, or reclaim it after its lease expires."""
        with self._connect() as connection:
            connection.execute("BEGIN IMMEDIATE")
            row = connection.execute(
                """SELECT job_id,state,lease_until,attempt,checkpoint FROM catalog_job_runs
                   WHERE run_date=? ORDER BY attempt DESC, updated_at DESC LIMIT 1""",
                (run_date,),
            ).fetchone()
            if row and row["state"] == "success" and not force:
                return False
            if row and row["state"] == "running" and (row["lease_until"] or "") > now:
                return False
            attempt = (row["attempt"] if row else 0) + 1
            if row and row["state"] == "running":
                connection.execute(
                    """UPDATE catalog_job_runs SET state='interrupted',updated_at=?,
                       lease_until=NULL WHERE job_id=?""", (now, row["job_id"]),
                )
            checkpoint = row["checkpoint"] if row and row["state"] != "success" else None
            connection.execute(
                """INSERT INTO catalog_job_runs
                   (job_id,run_date,state,started_at,updated_at,checkpoint,lease_owner,lease_until,attempt)
                   VALUES (?,?,'running',?,?,?,?,?,?)""",
                (job_id, run_date, now, now, checkpoint, job_id, lease_until, attempt),
            )
            return True

    def update_job(self, job_id: str, *, now: str, checkpoint: str | None = None,
                   lease_until: str | None = None, state: str | None = None,
                   summary: str | None = None) -> bool:
        """Update only the claimed job; stale workers cannot mutate a new attempt."""
        assignments, values = ["updated_at=?"], [now]
        for column, value in (("checkpoint", checkpoint), ("lease_until", lease_until),
                              ("state", state), ("summary", summary)):
            if value is not None:
                assignments.append(f"{column}=?")
                values.append(value)
        values.append(job_id)
        with self._connect() as connection:
            result = connection.execute(
                "UPDATE catalog_job_runs SET " + ",".join(assignments) + " WHERE job_id=? AND state='running'",
                values,
            )
        return bool(result.rowcount)

    def get_job(self, job_id: str) -> dict | None:
        with self._connect() as connection:
            row = connection.execute("SELECT * FROM catalog_job_runs WHERE job_id=?", (job_id,)).fetchone()
        return dict(row) if row else None
