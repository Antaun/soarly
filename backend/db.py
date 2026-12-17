"""PostgreSQL persistence backend for Soarly (activated when DATABASE_URL is set).

Designed for stateless multi-instance Cloud Run deployments (e.g. Neon or Supabase
free-tier PostgreSQL). Falls back to local atomic JSON in `backend.storage` when
`DATABASE_URL` is unset.
"""

from __future__ import annotations

from datetime import datetime, timezone
import logging
import os
import threading
from typing import Callable

from backend.models import AppSettings, FareAlert, PriceSnapshot, SearchHistoryEntry

logger = logging.getLogger(__name__)

MAX_HISTORY_ITEMS = 30
MAX_PRICE_SNAPSHOTS = 1500
SNAPSHOT_DEDUP_WINDOW_SECONDS = 600
DEFAULT_ALERT_LOCK_SECONDS = 300

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS app_settings (
    id TEXT PRIMARY KEY,
    payload JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS search_history (
    search_id TEXT PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL,
    payload JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_search_history_created_at
    ON search_history (created_at DESC);

CREATE TABLE IF NOT EXISTS price_snapshots (
    id TEXT PRIMARY KEY,
    route_key TEXT NOT NULL,
    origin TEXT NOT NULL,
    destination TEXT NOT NULL,
    departure_date TEXT NOT NULL,
    currency TEXT NOT NULL,
    estimated_true_total DOUBLE PRECISION NOT NULL,
    fetched_at TIMESTAMPTZ NOT NULL,
    payload JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_price_snapshots_route_fetched
    ON price_snapshots (route_key, fetched_at DESC);
CREATE INDEX IF NOT EXISTS idx_price_snapshots_od_fetched
    ON price_snapshots (origin, destination, fetched_at DESC);

CREATE TABLE IF NOT EXISTS fare_alerts (
    id TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    check_interval_hours INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    last_checked_at TIMESTAMPTZ NULL,
    locked_until TIMESTAMPTZ NULL,
    payload JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fare_alerts_due
    ON fare_alerts (status, last_checked_at, locked_until);
"""

_pool_lock = threading.Lock()
_pool = None
_pool_dsn: str | None = None
_schema_initialized = False


def get_database_url() -> str:
    return (os.getenv("DATABASE_URL") or os.getenv("SOARLY_DATABASE_URL") or "").strip()


def _parse_iso(ts: str | None) -> datetime:
    if not ts:
        return datetime.now(timezone.utc)
    try:
        dt = datetime.fromisoformat(ts.replace("Z", "+00:00"))
        return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return datetime.now(timezone.utc)


def _parse_iso_optional(ts: str | None) -> datetime | None:
    if not ts:
        return None
    try:
        dt = datetime.fromisoformat(ts.replace("Z", "+00:00"))
        return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _get_pool():
    """Return a lazily initialized psycopg ConnectionPool for DATABASE_URL."""
    global _pool, _pool_dsn, _schema_initialized

    dsn = get_database_url()
    if not dsn:
        raise RuntimeError("DATABASE_URL is not configured")

    with _pool_lock:
        if _pool is not None and _pool_dsn == dsn:
            return _pool

        if _pool is not None:
            try:
                _pool.close()
            except Exception:  # noqa: BLE001
                pass
            _pool = None
            _schema_initialized = False

        from psycopg.rows import dict_row
        from psycopg_pool import ConnectionPool

        _pool = ConnectionPool(
            conninfo=dsn,
            min_size=1,
            max_size=int(os.getenv("SOARLY_DB_MAX_POOL", "5")),
            open=True,
            kwargs={
                "row_factory": dict_row,
                "connect_timeout": 8,
            },
        )
        _pool_dsn = dsn
        _ensure_schema_with_pool(_pool)
        _schema_initialized = True
        return _pool


def _ensure_schema_with_pool(pool) -> None:
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(SCHEMA_SQL)
        conn.commit()


def close_db_pool() -> None:
    """Close the PostgreSQL connection pool cleanly on application shutdown."""
    global _pool, _pool_dsn, _schema_initialized
    with _pool_lock:
        if _pool is not None:
            try:
                _pool.close()
            except Exception as exc:  # noqa: BLE001
                logger.warning("Error closing PostgreSQL pool: %s", exc)
            _pool = None
            _pool_dsn = None
            _schema_initialized = False


def _jsonb(payload: dict):
    from psycopg.types.json import Jsonb

    return Jsonb(payload)


def pg_load_settings() -> AppSettings:
    pool = _get_pool()
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT payload FROM app_settings WHERE id = 'default'")
            row = cur.fetchone()
    if not row:
        default = AppSettings()
        pg_save_settings(default)
        return default
    return AppSettings.model_validate(row["payload"])


def pg_save_settings(settings: AppSettings) -> AppSettings:
    # Never persist raw API keys into PostgreSQL records — secrets belong in env / Secret Manager.
    sanitized = settings.model_copy(
        update={
            "gemini_api_key": None,
            "gemini_key_configured": False,
            "gemini_key_hint": None,
            "gemini_key_from_env": False,
            "duffel_api_token": None,
            "duffel_token_configured": False,
            "duffel_token_hint": None,
            "duffel_token_from_env": False,
            "serpapi_api_key": None,
            "serpapi_key_configured": False,
            "serpapi_key_hint": None,
            "serpapi_key_from_env": False,
        }
    )
    pool = _get_pool()
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO app_settings (id, payload, updated_at)
                VALUES ('default', %s, NOW())
                ON CONFLICT (id)
                DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()
                """,
                (_jsonb(sanitized.model_dump(mode="json")),),
            )
        conn.commit()
    return sanitized


def pg_load_history() -> list[SearchHistoryEntry]:
    pool = _get_pool()
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT payload FROM search_history
                ORDER BY created_at DESC
                LIMIT %s
                """,
                (MAX_HISTORY_ITEMS,),
            )
            rows = cur.fetchall()
    return [SearchHistoryEntry.model_validate(r["payload"]) for r in rows]


def pg_append_history(entry: SearchHistoryEntry) -> list[SearchHistoryEntry]:
    pool = _get_pool()
    created_dt = _parse_iso(entry.fetched_at)
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO search_history (search_id, created_at, payload)
                VALUES (%s, %s, %s)
                ON CONFLICT (search_id)
                DO UPDATE SET created_at = EXCLUDED.created_at, payload = EXCLUDED.payload
                """,
                (entry.search_id, created_dt, _jsonb(entry.model_dump(mode="json"))),
            )
            cur.execute(
                """
                DELETE FROM search_history
                WHERE search_id NOT IN (
                    SELECT search_id FROM search_history
                    ORDER BY created_at DESC
                    LIMIT %s
                )
                """,
                (MAX_HISTORY_ITEMS,),
            )
        conn.commit()
    return pg_load_history()


def pg_delete_history(search_id: str) -> list[SearchHistoryEntry]:
    pool = _get_pool()
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM search_history WHERE search_id = %s", (search_id,))
        conn.commit()
    return pg_load_history()


def pg_load_price_snapshots() -> list[PriceSnapshot]:
    pool = _get_pool()
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT payload FROM (
                    SELECT fetched_at, payload FROM price_snapshots
                    ORDER BY fetched_at DESC
                    LIMIT %s
                ) sub
                ORDER BY fetched_at ASC
                """,
                (MAX_PRICE_SNAPSHOTS,),
            )
            rows = cur.fetchall()
    return [PriceSnapshot.model_validate(r["payload"]) for r in rows]


def pg_append_price_snapshot(snapshot: PriceSnapshot) -> list[PriceSnapshot]:
    pool = _get_pool()
    new_dt = _parse_iso(snapshot.fetched_at)
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT estimated_true_total, fetched_at
                FROM price_snapshots
                WHERE route_key = %s
                ORDER BY fetched_at DESC
                LIMIT 1
                """,
                (snapshot.route_key,),
            )
            latest = cur.fetchone()
            if latest is not None:
                prev_total = round(float(latest["estimated_true_total"]), 2)
                prev_dt = latest["fetched_at"]
                if (
                    prev_total == round(float(snapshot.estimated_true_total), 2)
                    and prev_dt is not None
                    and abs((new_dt - prev_dt).total_seconds()) <= SNAPSHOT_DEDUP_WINDOW_SECONDS
                ):
                    return pg_load_price_snapshots()

            cur.execute(
                """
                INSERT INTO price_snapshots (
                    id, route_key, origin, destination, departure_date,
                    currency, estimated_true_total, fetched_at, payload
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (id)
                DO UPDATE SET
                    estimated_true_total = EXCLUDED.estimated_true_total,
                    fetched_at = EXCLUDED.fetched_at,
                    payload = EXCLUDED.payload
                """,
                (
                    snapshot.id,
                    snapshot.route_key,
                    snapshot.origin.strip().upper(),
                    snapshot.destination.strip().upper(),
                    snapshot.departure_date,
                    snapshot.currency.strip().upper(),
                    float(snapshot.estimated_true_total),
                    new_dt,
                    _jsonb(snapshot.model_dump(mode="json")),
                ),
            )
            cur.execute(
                """
                DELETE FROM price_snapshots
                WHERE id NOT IN (
                    SELECT id FROM price_snapshots
                    ORDER BY fetched_at DESC
                    LIMIT %s
                )
                """,
                (MAX_PRICE_SNAPSHOTS,),
            )
        conn.commit()
    return pg_load_price_snapshots()


def pg_query_price_snapshots(
    *,
    origin: str,
    destination: str,
    departure_date: str | None = None,
    currency: str | None = None,
    cabin: str | None = None,
    trip_type: str | None = None,
    adults: int | None = None,
    limit: int = 60,
) -> list[PriceSnapshot]:
    pool = _get_pool()
    clauses = ["origin = %s", "destination = %s"]
    params: list[object] = [origin.strip().upper(), destination.strip().upper()]
    if departure_date is not None:
        clauses.append("departure_date = %s")
        params.append(departure_date)
    if currency is not None:
        clauses.append("currency = %s")
        params.append(currency.strip().upper())
    if cabin is not None:
        clauses.append("LOWER(payload->>'cabin') = %s")
        params.append(cabin.strip().lower())
    if trip_type is not None:
        clauses.append("LOWER(payload->>'trip_type') = %s")
        params.append(trip_type.strip().lower())
    if adults is not None:
        clauses.append("COALESCE((payload->>'adults')::int, 1) = %s")
        params.append(int(adults))

    where_sql = " AND ".join(clauses)
    params.append(max(1, limit))

    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                f"""
                SELECT payload FROM (
                    SELECT fetched_at, payload
                    FROM price_snapshots
                    WHERE {where_sql}
                    ORDER BY fetched_at DESC
                    LIMIT %s
                ) sub
                ORDER BY fetched_at ASC
                """,
                tuple(params),
            )
            rows = cur.fetchall()
    return [PriceSnapshot.model_validate(r["payload"]) for r in rows]


def pg_load_alerts() -> list[FareAlert]:
    pool = _get_pool()
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT payload FROM fare_alerts
                ORDER BY created_at DESC
                """
            )
            rows = cur.fetchall()
    return [FareAlert.model_validate(r["payload"]) for r in rows]


def pg_save_alerts(alerts: list[FareAlert]) -> list[FareAlert]:
    pool = _get_pool()
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM fare_alerts")
            for alert in alerts:
                cur.execute(
                    """
                    INSERT INTO fare_alerts (
                        id, status, check_interval_hours, created_at,
                        last_checked_at, locked_until, payload
                    )
                    VALUES (%s, %s, %s, %s, %s, NULL, %s)
                    """,
                    (
                        alert.id,
                        alert.status,
                        max(1, int(alert.check_interval_hours)),
                        _parse_iso(alert.created_at),
                        _parse_iso_optional(alert.last_checked_at),
                        _jsonb(alert.model_dump(mode="json")),
                    ),
                )
        conn.commit()
    return alerts


def pg_create_alert(alert: FareAlert) -> FareAlert:
    pool = _get_pool()
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO fare_alerts (
                    id, status, check_interval_hours, created_at,
                    last_checked_at, locked_until, payload
                )
                VALUES (%s, %s, %s, %s, %s, NULL, %s)
                """,
                (
                    alert.id,
                    alert.status,
                    max(1, int(alert.check_interval_hours)),
                    _parse_iso(alert.created_at),
                    _parse_iso_optional(alert.last_checked_at),
                    _jsonb(alert.model_dump(mode="json")),
                ),
            )
        conn.commit()
    return alert


def pg_update_alert(
    alert_id: str,
    patch_fn: Callable[[FareAlert], FareAlert],
) -> FareAlert | None:
    pool = _get_pool()
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT payload FROM fare_alerts WHERE id = %s FOR UPDATE",
                (alert_id,),
            )
            row = cur.fetchone()
            if row is None:
                conn.rollback()
                return None
            existing = FareAlert.model_validate(row["payload"])
            updated = patch_fn(existing)
            cur.execute(
                """
                UPDATE fare_alerts
                SET status = %s,
                    check_interval_hours = %s,
                    last_checked_at = %s,
                    locked_until = NULL,
                    payload = %s
                WHERE id = %s
                """,
                (
                    updated.status,
                    max(1, int(updated.check_interval_hours)),
                    _parse_iso_optional(updated.last_checked_at),
                    _jsonb(updated.model_dump(mode="json")),
                    alert_id,
                ),
            )
        conn.commit()
    return updated


def pg_delete_alert(alert_id: str) -> list[FareAlert]:
    pool = _get_pool()
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM fare_alerts WHERE id = %s", (alert_id,))
        conn.commit()
    return pg_load_alerts()


def pg_claim_due_alerts(
    *,
    limit: int = 10,
    lock_seconds: int = DEFAULT_ALERT_LOCK_SECONDS,
) -> list[FareAlert]:
    """Atomically claim due active alerts with FOR UPDATE SKIP LOCKED.

    Sets `locked_until` so concurrent Cloud Run instances or overlapping Cloud Scheduler
    triggers never double-evaluate the same alert.
    """
    pool = _get_pool()
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, payload
                FROM fare_alerts
                WHERE status = 'active'
                  AND (locked_until IS NULL OR locked_until <= NOW())
                  AND (
                    last_checked_at IS NULL
                    OR last_checked_at <= NOW() - (GREATEST(1, check_interval_hours) * INTERVAL '1 hour')
                  )
                ORDER BY last_checked_at NULLS FIRST, created_at ASC
                LIMIT %s
                FOR UPDATE SKIP LOCKED
                """,
                (max(1, limit),),
            )
            rows = cur.fetchall()
            if not rows:
                conn.commit()
                return []

            ids = [r["id"] for r in rows]
            cur.execute(
                """
                UPDATE fare_alerts
                SET locked_until = NOW() + make_interval(secs => %s)
                WHERE id = ANY(%s)
                """,
                (max(30, int(lock_seconds)), ids),
            )
        conn.commit()
    return [FareAlert.model_validate(r["payload"]) for r in rows]
