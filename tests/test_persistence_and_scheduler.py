"""Tests for dual-backend persistence (PostgreSQL + local JSON), decoupled scheduler, and idempotent alert locking."""

from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from backend import db as pg_db
from backend import main as main_mod
from backend import storage
from backend.models import AppSettings, FareAlert, SearchHistoryEntry, SearchRequest


def _sample_alert(alert_id: str = "alrt_test01") -> FareAlert:
    return FareAlert(
        id=alert_id,
        route_label="DXB → COK",
        request=SearchRequest(
            origin="DXB",
            destination="COK",
            departure_date="2026-08-15",
            trip_type="one-way",
            currency="AED",
        ),
        target_true_total=750.0,
        currency="AED",
        check_interval_hours=6,
        status="active",
        created_at="2026-07-01T00:00:00Z",
    )


def test_claim_due_alerts_prevents_double_evaluation_until_unlocked_or_expired(monkeypatch, tmp_path):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.delenv("SOARLY_DATABASE_URL", raising=False)
    monkeypatch.setattr(storage, "DATA_DIR", tmp_path)
    monkeypatch.setattr(storage, "ALERTS_FILE", tmp_path / "alerts.json")
    storage.clear_local_alert_locks()

    alert = _sample_alert("alrt_lock01")
    storage.create_alert(alert)

    t0 = datetime(2026, 7, 1, 12, 0, 0, tzinfo=timezone.utc)
    first_claim = storage.claim_due_alerts(limit=10, lock_seconds=300, now=t0)
    assert [a.id for a in first_claim] == ["alrt_lock01"]

    # Immediate second call while lock is active returns nothing (idempotent)
    second_claim = storage.claim_due_alerts(limit=10, lock_seconds=300, now=t0 + timedelta(seconds=30))
    assert second_claim == []

    # After lock expires (e.g., worker crash), alert can be claimed again
    after_expiry = storage.claim_due_alerts(limit=10, lock_seconds=300, now=t0 + timedelta(seconds=301))
    assert [a.id for a in after_expiry] == ["alrt_lock01"]

    # Updating the alert releases the lock and records last_checked_at
    storage.update_alert(
        "alrt_lock01",
        lambda a: a.model_copy(update={"last_checked_at": (t0 + timedelta(seconds=310)).isoformat()}),
    )
    # Not due yet (interval is 6h)
    not_due = storage.claim_due_alerts(limit=10, lock_seconds=300, now=t0 + timedelta(hours=1))
    assert not_due == []


def test_inprocess_scheduler_disabled_on_cloud_run_and_flag(monkeypatch):
    monkeypatch.delenv("SOARLY_DISABLE_SCHEDULER", raising=False)
    monkeypatch.delenv("SOARLY_ENABLE_INPROCESS_SCHEDULER", raising=False)
    monkeypatch.delenv("K_SERVICE", raising=False)
    assert main_mod._is_inprocess_scheduler_enabled() is True

    monkeypatch.setenv("SOARLY_DISABLE_SCHEDULER", "1")
    assert main_mod._is_inprocess_scheduler_enabled() is False

    monkeypatch.delenv("SOARLY_DISABLE_SCHEDULER", raising=False)
    monkeypatch.setenv("K_SERVICE", "soarly")
    assert main_mod._is_inprocess_scheduler_enabled() is False

    monkeypatch.setenv("SOARLY_ENABLE_INPROCESS_SCHEDULER", "true")
    assert main_mod._is_inprocess_scheduler_enabled() is True


def test_check_due_alerts_auth_with_cron_secret_and_health_metadata(monkeypatch, tmp_path):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.delenv("SOARLY_DATABASE_URL", raising=False)
    monkeypatch.setattr(storage, "DATA_DIR", tmp_path)
    monkeypatch.setattr(storage, "ALERTS_FILE", tmp_path / "alerts.json")
    storage.clear_local_alert_locks()

    monkeypatch.setenv("SOARLY_ACCESS_CODE", "family-pass-123")
    monkeypatch.setenv("SOARLY_CRON_SECRET", "super-cron-token-999")
    monkeypatch.setenv("SOARLY_DISABLE_SCHEDULER", "1")

    client = TestClient(main_mod.app)

    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["storage_backend"] == "local-json"
    assert health.json()["inprocess_scheduler"] is False

    # Rejected without passcode or cron secret
    r_unauth = client.post("/api/alerts/check-due")
    assert r_unauth.status_code == 401

    # Accepted with X-Soarly-Cron-Secret header even when family passcode is set
    r_header = client.post(
        "/api/alerts/check-due",
        headers={"X-Soarly-Cron-Secret": "super-cron-token-999"},
    )
    assert r_header.status_code == 200
    assert r_header.json()["checked_count"] == 0
    assert r_header.json()["storage_backend"] == "local-json"

    # Accepted with Authorization: Bearer <secret>
    r_bearer = client.post(
        "/api/alerts/check-due",
        headers={"Authorization": "Bearer super-cron-token-999"},
    )
    assert r_bearer.status_code == 200

    # Even when SOARLY_ACCESS_CODE is unset, SOARLY_CRON_SECRET still protects the endpoint
    monkeypatch.delenv("SOARLY_ACCESS_CODE", raising=False)
    r_no_secret = client.post("/api/alerts/check-due")
    assert r_no_secret.status_code == 401


def test_postgres_claim_due_alerts_uses_skip_locked_and_strips_secrets(monkeypatch):
    executed: list[tuple[str, object]] = []
    alert = _sample_alert("alrt_pg01")

    class FakeCursor:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def execute(self, sql: str, params=None):
            executed.append((sql, params))

        def fetchall(self):
            return [{"id": alert.id, "payload": alert.model_dump(mode="json")}]

        def fetchone(self):
            return None

    class FakeConn:
        def __init__(self):
            self.committed = False

        def cursor(self):
            return FakeCursor()

        def commit(self):
            self.committed = True

        def rollback(self):
            pass

    fake_conn = FakeConn()

    class FakePool:
        @contextmanager
        def connection(self):
            yield fake_conn

    monkeypatch.setenv("DATABASE_URL", "postgresql://user:pass@localhost:5432/soarly")
    monkeypatch.setattr(pg_db, "_get_pool", lambda: FakePool())

    assert storage.is_postgres_enabled() is True
    assert storage.storage_backend_name() == "postgres"

    claimed = storage.claim_due_alerts(limit=5, lock_seconds=180)
    assert [a.id for a in claimed] == ["alrt_pg01"]
    assert fake_conn.committed is True
    assert any("FOR UPDATE SKIP LOCKED" in sql for sql, _ in executed)
    assert any("SET locked_until" in sql for sql, _ in executed)

    # Saving settings in Postgres mode strips raw API keys before persistence
    executed.clear()
    saved = pg_db.pg_save_settings(
        AppSettings(gemini_api_key="AIzaSyShouldNotBeInDB", duffel_api_token="duffel_secret")
    )
    assert saved.gemini_api_key is None
    assert saved.duffel_api_token is None
    assert len(executed) == 1
    inserted_jsonb = executed[0][1][0]
    assert inserted_jsonb.obj["gemini_api_key"] is None
    assert inserted_jsonb.obj["duffel_api_token"] is None

    # Appending search history in Postgres mode uses SearchHistoryEntry.fetched_at
    executed.clear()
    history_entry = SearchHistoryEntry(
        search_id="srch_pg01",
        origin="SHJ",
        destination="COK",
        trip_type="one-way",
        departure_date="2027-01-20",
        currency="AED",
        adults=1,
        best_base_fare=650.0,
        best_true_total=820.0,
        best_airline="Air Arabia",
        fetched_at="2026-12-17T21:20:00+00:00",
    )
    monkeypatch.setattr(pg_db, "pg_load_history", lambda: [history_entry])
    result_history = pg_db.pg_append_history(history_entry)
    assert len(result_history) == 1
    assert any("INSERT INTO search_history" in sql for sql, _ in executed)
    assert executed[0][1][0] == "srch_pg01"
