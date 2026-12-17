"""Persistence facade for Soarly — PostgreSQL when DATABASE_URL is set, local atomic JSON otherwise."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import threading
from typing import Callable
import uuid

from backend import db as pg_db
from backend.models import AppSettings, FareAlert, PriceSnapshot, SearchHistoryEntry

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.getenv("SOARLY_DATA_DIR") or (ROOT_DIR / "data"))
SETTINGS_FILE = DATA_DIR / "settings.json"
HISTORY_FILE = DATA_DIR / "history.json"
PRICE_HISTORY_FILE = DATA_DIR / "price_history.json"
ALERTS_FILE = DATA_DIR / "alerts.json"

MAX_HISTORY_ITEMS = 30
MAX_PRICE_SNAPSHOTS = 1500
SNAPSHOT_DEDUP_WINDOW_SECONDS = 600
DEFAULT_ALERT_LOCK_SECONDS = 300

_local_alert_lock_guard = threading.Lock()
_local_alert_locks: dict[str, datetime] = {}


def is_postgres_enabled() -> bool:
    return bool(pg_db.get_database_url())


def storage_backend_name() -> str:
    return "postgres" if is_postgres_enabled() else "local-json"


def clear_local_alert_locks() -> None:
    with _local_alert_lock_guard:
        _local_alert_locks.clear()


def _ensure_data_dir() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)


def _write_json_atomic(path: Path, payload: object) -> None:
    _ensure_data_dir()
    tmp_path = path.with_name(f"{path.name}.{uuid.uuid4().hex[:8]}.tmp")
    tmp_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    tmp_path.replace(path)


def _parse_iso(ts: str) -> datetime | None:
    try:
        dt = datetime.fromisoformat(ts.replace("Z", "+00:00"))
        return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def make_route_key(
    *,
    origin: str,
    destination: str,
    trip_type: str,
    departure_date: str,
    return_date: str | None = None,
    cabin: str = "economy",
    currency: str = "AED",
) -> str:
    return "|".join(
        [
            origin.strip().upper(),
            destination.strip().upper(),
            trip_type.strip().lower(),
            departure_date.strip(),
            (return_date or "").strip(),
            cabin.strip().lower(),
            currency.strip().upper(),
        ]
    )


def _mask_secret(secret: str | None) -> str | None:
    clean = (secret or "").strip()
    if not clean:
        return None
    if len(clean) <= 8:
        return "••••"
    return f"{clean[:4]}••••{clean[-4:]}"


def _apply_env_secrets(settings: AppSettings) -> AppSettings:
    env_gemini = (os.getenv("GEMINI_API_KEY") or "").strip()
    env_duffel = (os.getenv("DUFFEL_API_TOKEN") or "").strip()
    env_serpapi = (os.getenv("SERPAPI_API_KEY") or "").strip()
    updates: dict = {}
    if env_gemini and not settings.gemini_api_key:
        updates["gemini_api_key"] = env_gemini
        updates["gemini_key_from_env"] = True
    if env_duffel and not settings.duffel_api_token:
        updates["duffel_api_token"] = env_duffel
        updates["duffel_token_from_env"] = True
    if env_serpapi and not settings.serpapi_api_key:
        updates["serpapi_api_key"] = env_serpapi
        updates["serpapi_key_from_env"] = True
    return settings.model_copy(update=updates) if updates else settings


def redact_settings_for_client(settings: AppSettings) -> AppSettings:
    """Return a client-safe copy of AppSettings with raw secrets stripped."""
    env_gemini = bool((os.getenv("GEMINI_API_KEY") or "").strip())
    env_duffel = bool((os.getenv("DUFFEL_API_TOKEN") or "").strip())
    env_serpapi = bool((os.getenv("SERPAPI_API_KEY") or "").strip())
    return settings.model_copy(
        update={
            "gemini_api_key": None,
            "gemini_key_configured": bool((settings.gemini_api_key or "").strip()),
            "gemini_key_hint": None,
            "gemini_key_from_env": env_gemini,
            "duffel_api_token": None,
            "duffel_token_configured": bool((settings.duffel_api_token or "").strip()),
            "duffel_token_hint": None,
            "duffel_token_from_env": env_duffel,
            "serpapi_api_key": None,
            "serpapi_key_configured": bool((settings.serpapi_api_key or "").strip()),
            "serpapi_key_hint": None,
            "serpapi_key_from_env": env_serpapi,
        }
    )


def merge_and_save_settings(incoming: AppSettings) -> AppSettings:
    """Persist settings while preserving existing stored secrets when omitted by the client."""
    existing = load_settings()
    env_gemini = (os.getenv("GEMINI_API_KEY") or "").strip()
    env_duffel = (os.getenv("DUFFEL_API_TOKEN") or "").strip()
    env_serpapi = (os.getenv("SERPAPI_API_KEY") or "").strip()
    use_pg = is_postgres_enabled()

    next_gemini = (incoming.gemini_api_key or "").strip() or None
    if env_gemini or use_pg:
        # Never persist secrets in env-managed deployments or PostgreSQL records
        next_gemini = None
    elif next_gemini is None and existing.gemini_api_key:
        next_gemini = existing.gemini_api_key

    next_duffel = (incoming.duffel_api_token or "").strip() or None
    if env_duffel or use_pg:
        next_duffel = None
    elif next_duffel is None and existing.duffel_api_token:
        next_duffel = existing.duffel_api_token

    next_serpapi = (incoming.serpapi_api_key or "").strip() or None
    if env_serpapi or use_pg:
        next_serpapi = None
    elif next_serpapi is None and existing.serpapi_api_key:
        next_serpapi = existing.serpapi_api_key

    to_store = incoming.model_copy(
        update={
            "gemini_api_key": next_gemini,
            "gemini_key_configured": False,
            "gemini_key_hint": None,
            "gemini_key_from_env": False,
            "duffel_api_token": next_duffel,
            "duffel_token_configured": False,
            "duffel_token_hint": None,
            "duffel_token_from_env": False,
            "serpapi_api_key": next_serpapi,
            "serpapi_key_configured": False,
            "serpapi_key_hint": None,
            "serpapi_key_from_env": False,
        }
    )
    save_settings(to_store)
    return load_settings()


def load_settings() -> AppSettings:
    if is_postgres_enabled():
        return _apply_env_secrets(pg_db.pg_load_settings())
    _ensure_data_dir()
    if not SETTINGS_FILE.exists():
        settings = AppSettings()
        save_settings(settings)
        return _apply_env_secrets(settings)
    try:
        raw = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
        return _apply_env_secrets(AppSettings.model_validate(raw))
    except Exception:  # noqa: BLE001
        return AppSettings()


def save_settings(settings: AppSettings) -> AppSettings:
    if is_postgres_enabled():
        return pg_db.pg_save_settings(settings)
    _write_json_atomic(SETTINGS_FILE, settings.model_dump(mode="json"))
    return settings


def load_history() -> list[SearchHistoryEntry]:
    if is_postgres_enabled():
        return pg_db.pg_load_history()
    _ensure_data_dir()
    if not HISTORY_FILE.exists():
        return []
    try:
        raw = json.loads(HISTORY_FILE.read_text(encoding="utf-8"))
        return [SearchHistoryEntry.model_validate(item) for item in raw]
    except Exception:  # noqa: BLE001
        return []


def append_history(entry: SearchHistoryEntry) -> list[SearchHistoryEntry]:
    if is_postgres_enabled():
        return pg_db.pg_append_history(entry)
    history = load_history()
    history = [h for h in history if h.search_id != entry.search_id]
    history.insert(0, entry)
    history = history[:MAX_HISTORY_ITEMS]
    _write_json_atomic(HISTORY_FILE, [h.model_dump(mode="json") for h in history])
    return history


def delete_history(search_id: str) -> list[SearchHistoryEntry]:
    if is_postgres_enabled():
        return pg_db.pg_delete_history(search_id)
    history = [h for h in load_history() if h.search_id != search_id]
    _write_json_atomic(HISTORY_FILE, [h.model_dump(mode="json") for h in history])
    return history


def load_price_snapshots() -> list[PriceSnapshot]:
    if is_postgres_enabled():
        return pg_db.pg_load_price_snapshots()
    _ensure_data_dir()
    if not PRICE_HISTORY_FILE.exists():
        return []
    try:
        raw = json.loads(PRICE_HISTORY_FILE.read_text(encoding="utf-8"))
        return [PriceSnapshot.model_validate(item) for item in raw]
    except Exception:  # noqa: BLE001
        return []


def append_price_snapshot(snapshot: PriceSnapshot) -> list[PriceSnapshot]:
    if is_postgres_enabled():
        return pg_db.pg_append_price_snapshot(snapshot)
    snapshots = load_price_snapshots()
    new_dt = _parse_iso(snapshot.fetched_at)
    for existing in reversed(snapshots):
        if existing.route_key != snapshot.route_key:
            continue
        if round(existing.estimated_true_total, 2) != round(snapshot.estimated_true_total, 2):
            break
        old_dt = _parse_iso(existing.fetched_at)
        if new_dt and old_dt and abs((new_dt - old_dt).total_seconds()) <= SNAPSHOT_DEDUP_WINDOW_SECONDS:
            return snapshots
        break

    snapshots.append(snapshot)
    snapshots = snapshots[-MAX_PRICE_SNAPSHOTS:]
    _write_json_atomic(PRICE_HISTORY_FILE, [s.model_dump(mode="json") for s in snapshots])
    return snapshots


def query_price_snapshots(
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
    if is_postgres_enabled():
        return pg_db.pg_query_price_snapshots(
            origin=origin,
            destination=destination,
            departure_date=departure_date,
            currency=currency,
            cabin=cabin,
            trip_type=trip_type,
            adults=adults,
            limit=limit,
        )
    orig_u = origin.strip().upper()
    dest_u = destination.strip().upper()
    curr_u = currency.strip().upper() if currency else None
    cabin_l = cabin.strip().lower() if cabin else None
    trip_l = trip_type.strip().lower() if trip_type else None
    matched = [
        s
        for s in load_price_snapshots()
        if s.origin.upper() == orig_u
        and s.destination.upper() == dest_u
        and (departure_date is None or s.departure_date == departure_date)
        and (curr_u is None or s.currency.upper() == curr_u)
        and (cabin_l is None or s.cabin.lower() == cabin_l)
        and (trip_l is None or s.trip_type.lower() == trip_l)
        and (adults is None or s.adults == adults)
    ]
    matched.sort(key=lambda s: s.fetched_at)
    return matched[-max(1, limit):]


def load_alerts() -> list[FareAlert]:
    if is_postgres_enabled():
        return pg_db.pg_load_alerts()
    _ensure_data_dir()
    if not ALERTS_FILE.exists():
        return []
    try:
        raw = json.loads(ALERTS_FILE.read_text(encoding="utf-8"))
        return [FareAlert.model_validate(item) for item in raw]
    except Exception:  # noqa: BLE001
        return []


def save_alerts(alerts: list[FareAlert]) -> list[FareAlert]:
    if is_postgres_enabled():
        return pg_db.pg_save_alerts(alerts)
    _write_json_atomic(ALERTS_FILE, [a.model_dump(mode="json") for a in alerts])
    return alerts


def create_alert(alert: FareAlert) -> FareAlert:
    if is_postgres_enabled():
        return pg_db.pg_create_alert(alert)
    alerts = load_alerts()
    alerts.insert(0, alert)
    save_alerts(alerts)
    return alert


def update_alert(
    alert_id: str,
    patch_fn: Callable[[FareAlert], FareAlert],
) -> FareAlert | None:
    if is_postgres_enabled():
        return pg_db.pg_update_alert(alert_id, patch_fn)
    alerts = load_alerts()
    updated: FareAlert | None = None
    next_alerts: list[FareAlert] = []
    for item in alerts:
        if item.id == alert_id:
            updated = patch_fn(item)
            next_alerts.append(updated)
        else:
            next_alerts.append(item)
    if updated is None:
        return None
    save_alerts(next_alerts)
    with _local_alert_lock_guard:
        _local_alert_locks.pop(alert_id, None)
    return updated


def delete_alert(alert_id: str) -> list[FareAlert]:
    if is_postgres_enabled():
        return pg_db.pg_delete_alert(alert_id)
    alerts = [a for a in load_alerts() if a.id != alert_id]
    with _local_alert_lock_guard:
        _local_alert_locks.pop(alert_id, None)
    return save_alerts(alerts)


def claim_due_alerts(
    *,
    limit: int = 10,
    lock_seconds: int = DEFAULT_ALERT_LOCK_SECONDS,
    now: datetime | None = None,
) -> list[FareAlert]:
    """Atomically claim due active alerts so concurrent workers cannot double-evaluate them."""
    if is_postgres_enabled():
        return pg_db.pg_claim_due_alerts(limit=limit, lock_seconds=lock_seconds)

    ref_now = now or datetime.now(timezone.utc)
    lock_until = ref_now + timedelta(seconds=max(30, int(lock_seconds)))
    claimed: list[FareAlert] = []

    with _local_alert_lock_guard:
        # Prune expired locks
        expired = [k for k, exp in _local_alert_locks.items() if exp <= ref_now]
        for k in expired:
            _local_alert_locks.pop(k, None)

        for alert in load_alerts():
            if len(claimed) >= max(1, limit):
                break
            if alert.status != "active":
                continue
            if alert.id in _local_alert_locks:
                continue
            if alert.last_checked_at is not None:
                last_dt = _parse_iso(alert.last_checked_at)
                if last_dt is not None:
                    elapsed_hours = (ref_now - last_dt).total_seconds() / 3600.0
                    if elapsed_hours < max(1, int(alert.check_interval_hours)):
                        continue
            _local_alert_locks[alert.id] = lock_until
            claimed.append(alert)

    return claimed
