"""Tests for Gemini Live API ephemeral token endpoint, rate limiting, and CSP/mic headers."""

from __future__ import annotations

from fastapi.testclient import TestClient

from backend import main as main_mod
from backend.models import AppSettings


def test_voice_token_requires_gemini_key(monkeypatch):
    main_mod._voice_token_requests.clear()
    monkeypatch.delenv("SOARLY_ACCESS_CODE", raising=False)
    monkeypatch.setattr(main_mod, "load_settings", lambda: AppSettings(gemini_api_key=None))

    client = TestClient(main_mod.app)
    res = client.post("/api/voice/token")
    assert res.status_code == 400
    assert "Gemini API key" in res.json()["detail"]


def test_voice_token_mints_ephemeral_token_and_sets_headers(monkeypatch):
    main_mod._voice_token_requests.clear()
    monkeypatch.delenv("SOARLY_ACCESS_CODE", raising=False)
    monkeypatch.setattr(
        main_mod, "load_settings", lambda: AppSettings(gemini_api_key="AIzaSySecretKeyNeverExpose")
    )
    monkeypatch.setattr(
        main_mod,
        "create_live_ephemeral_token",
        lambda api_key: {
            "token": "auth_tokens/ephemeral_test_123",
            "model": "gemini-3.8-live",
            "expires_at": "2026-12-23T19:15:00+00:00",
            "new_session_expires_at": "2026-12-23T19:02:00+00:00",
        },
    )

    client = TestClient(main_mod.app)
    res = client.post("/api/voice/token")
    assert res.status_code == 200
    body = res.json()
    assert body["token"] == "auth_tokens/ephemeral_test_123"
    assert body["model"] == "gemini-3.8-live"
    assert "AIzaSySecretKeyNeverExpose" not in res.text
    assert "microphone=(self)" in res.headers.get("permissions-policy", "")
    assert "wss://generativelanguage.googleapis.com" in res.headers.get(
        "content-security-policy", ""
    )


def test_voice_token_enforces_access_code(monkeypatch):
    main_mod._voice_token_requests.clear()
    monkeypatch.setenv("SOARLY_ACCESS_CODE", "family-secret-code")

    client = TestClient(main_mod.app)
    res = client.post("/api/voice/token")
    assert res.status_code == 401


def test_voice_token_rate_limit(monkeypatch):
    main_mod._voice_token_requests.clear()
    monkeypatch.delenv("SOARLY_ACCESS_CODE", raising=False)
    monkeypatch.setattr(
        main_mod, "load_settings", lambda: AppSettings(gemini_api_key="AIzaSyFakeKey")
    )
    monkeypatch.setattr(
        main_mod,
        "create_live_ephemeral_token",
        lambda api_key: {
            "token": "auth_tokens/ephemeral_test_rl",
            "model": "gemini-3.8-live",
            "expires_at": "2026-12-23T19:15:00+00:00",
            "new_session_expires_at": "2026-12-23T19:02:00+00:00",
        },
    )

    client = TestClient(main_mod.app)
    for _ in range(main_mod._VOICE_TOKEN_MAX_PER_WINDOW):
        ok = client.post("/api/voice/token")
        assert ok.status_code == 200

    blocked = client.post("/api/voice/token")
    assert blocked.status_code == 429
    assert "retry-after" in blocked.headers
