"""Tests for optional SOARLY_ACCESS_CODE family passcode gate and auth endpoints."""

from __future__ import annotations

from fastapi.testclient import TestClient

from backend.main import app


def test_family_access_gate_is_open_when_env_unset(monkeypatch):
    monkeypatch.delenv("SOARLY_ACCESS_CODE", raising=False)
    client = TestClient(app)
    res = client.get("/api/auth/status")
    assert res.status_code == 200
    assert res.json() == {"required": False, "unlocked": True}
    assert client.get("/api/health").status_code == 200


def test_family_access_gate_blocks_until_passcode_unlocked(monkeypatch):
    monkeypatch.setenv("SOARLY_ACCESS_CODE", "family2026")
    client = TestClient(app)

    status = client.get("/api/auth/status")
    assert status.status_code == 200
    assert status.json() == {"required": True, "unlocked": False}

    # Protected API blocked before unlock
    assert client.get("/api/settings").status_code == 401
    # Health remains open for Cloud Run probes
    assert client.get("/api/health").status_code == 200

    # Wrong passcode rejected
    bad = client.post("/api/auth/unlock", json={"code": "wrong"})
    assert bad.status_code == 401

    # Correct passcode sets session cookie and unlocks API
    good = client.post("/api/auth/unlock", json={"code": "family2026"})
    assert good.status_code == 200
    assert good.json() == {"ok": True, "unlocked": True}
    assert client.get("/api/auth/status").json() == {"required": True, "unlocked": True}
    assert client.get("/api/settings").status_code == 200
