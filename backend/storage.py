"""Local atomic JSON persistence for settings, history, price snapshots, and fare alerts."""

from __future__ import annotations

from datetime import datetime, timezone
import json
import os
from pathlib import Path
from typing import Callable
import uuid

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
    updates: dict = {}
    if env_gemini and not settings.gemini_api_key:
        updates["gemini_api_key"] = env_gemini
        updates["gemini_key_from_env"] = True
    if env_duffel and not settings.duffel_api_token:
        updates["duffel_api_token"] = env_duffel
        updates["duffel_token_from_env"] = True
    return settings.model_copy(update=updates) if updates else settings


def redact_settings_for_client(settings: AppSettings) -> AppSettings:
    """Return a client-safe copy of AppSettings with raw secrets stripped."""
    env_gemini = bool((os.getenv("GEMINI_API_KEY") or "").strip())
    env_duffel = bool((os.getenv("DUFFEL_API_TOKEN") or "").strip())
    return settings.model_copy(
        update={
            "gemini_api_key": None,
            "gemini_key_configured": bool((settings.gemini_api_key or "").strip()),
            "gemini_key_hint": _mask_secret(settings.gemini_api_key),
            "gemini_key_from_env": env_gemini,
            "duffel_api_token": None,
            "duffel_token_configured": bool((settings.duffel_api_token or "").strip()),
            "duffel_token_hint": _mask_secret(settings.duffel_api_token),
            "duffel_token_from_env": env_duffel,
        }
    )


def merge_and_save_settings(incoming: AppSettings) -> AppSettings:
    """Persist settings while preserving existing stored secrets when omitted by the client."""
    existing = load_settings()
    env_gemini = (os.getenv("GEMINI_API_KEY") or "").strip()
    env_duffel = (os.getenv("DUFFEL_API_TOKEN") or "").strip()

    next_gemini = (incoming.gemini_api_key or "").strip() or None
    if env_gemini:
        # Never overwrite or persist an env-managed secret to disk
        next_gemini = None
    elif next_gemini is None and existing.gemini_api_key:
        next_gemini = existing.gemini_api_key

    next_duffel = (incoming.duffel_api_token or "").strip() or None
    if env_duffel:
        next_duffel = None
    elif next_duffel is None and existing.duffel_api_token:
        next_duffel = existing.duffel_api_token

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
        }
    )
    save_settings(to_store)
    return load_settings()


def load_settings() -> AppSettings:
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
    _write_json_atomic(SETTINGS_FILE, settings.model_dump(mode="json"))
    return settings


def load_history() -> list[SearchHistoryEntry]:
    _ensure_data_dir()
    if not HISTORY_FILE.exists():
        return []
    try:
        raw = json.loads(HISTORY_FILE.read_text(encoding="utf-8"))
        return [SearchHistoryEntry.model_validate(item) for item in raw]
    except Exception:  # noqa: BLE001
        return []


def append_history(entry: SearchHistoryEntry) -> list[SearchHistoryEntry]:
    history = load_history()
    history = [h for h in history if h.search_id != entry.search_id]
    history.insert(0, entry)
    history = history[:MAX_HISTORY_ITEMS]
    _write_json_atomic(HISTORY_FILE, [h.model_dump(mode="json") for h in history])
    return history


def delete_history(search_id: str) -> list[SearchHistoryEntry]:
    history = [h for h in load_history() if h.search_id != search_id]
    _write_json_atomic(HISTORY_FILE, [h.model_dump(mode="json") for h in history])
    return history


def load_price_snapshots() -> list[PriceSnapshot]:
    _ensure_data_dir()
    if not PRICE_HISTORY_FILE.exists():
        return []
    try:
        raw = json.loads(PRICE_HISTORY_FILE.read_text(encoding="utf-8"))
        return [PriceSnapshot.model_validate(item) for item in raw]
    except Exception:  # noqa: BLE001
        return []


def append_price_snapshot(snapshot: PriceSnapshot) -> list[PriceSnapshot]:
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
    limit: int = 60,
) -> list[PriceSnapshot]:
    orig_u = origin.strip().upper()
    dest_u = destination.strip().upper()
    curr_u = currency.strip().upper() if currency else None
    matched = [
        s
        for s in load_price_snapshots()
        if s.origin.upper() == orig_u
        and s.destination.upper() == dest_u
        and (departure_date is None or s.departure_date == departure_date)
        and (curr_u is None or s.currency.upper() == curr_u)
    ]
    matched.sort(key=lambda s: s.fetched_at)
    return matched[-max(1, limit):]


def load_alerts() -> list[FareAlert]:
    _ensure_data_dir()
    if not ALERTS_FILE.exists():
        return []
    try:
        raw = json.loads(ALERTS_FILE.read_text(encoding="utf-8"))
        return [FareAlert.model_validate(item) for item in raw]
    except Exception:  # noqa: BLE001
        return []


def save_alerts(alerts: list[FareAlert]) -> list[FareAlert]:
    _write_json_atomic(ALERTS_FILE, [a.model_dump(mode="json") for a in alerts])
    return alerts


def create_alert(alert: FareAlert) -> FareAlert:
    alerts = load_alerts()
    alerts.insert(0, alert)
    save_alerts(alerts)
    return alert


def update_alert(
    alert_id: str,
    patch_fn: Callable[[FareAlert], FareAlert],
) -> FareAlert | None:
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
    return updated


def delete_alert(alert_id: str) -> list[FareAlert]:
    alerts = [a for a in load_alerts() if a.id != alert_id]
    return save_alerts(alerts)
