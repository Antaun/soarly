"""Security tests ensuring API keys are never exposed in HTTP responses and security headers are set."""

from __future__ import annotations

from fastapi.testclient import TestClient

from backend import storage
from backend.main import app


def test_get_and_put_settings_never_expose_raw_secrets_and_set_security_headers(
    monkeypatch, tmp_path
):
    monkeypatch.setattr(storage, "DATA_DIR", tmp_path)
    monkeypatch.setattr(storage, "SETTINGS_FILE", tmp_path / "settings.json")
    monkeypatch.delenv("SOARLY_ACCESS_CODE", raising=False)
    monkeypatch.setenv("GEMINI_API_KEY", "AIzaSySuperSecretKey9876")
    monkeypatch.setenv("DUFFEL_API_TOKEN", "duffel_live_TopSecretToken4321")

    client = TestClient(app)

    res = client.get("/api/settings")
    assert res.status_code == 200
    assert res.headers.get("x-content-type-options") == "nosniff"
    assert res.headers.get("x-frame-options") == "DENY"
    assert res.headers.get("referrer-policy") == "strict-origin-when-cross-origin"
    assert "default-src 'self'" in (res.headers.get("content-security-policy") or "")

    https_res = client.get("/api/health", headers={"x-forwarded-proto": "https"})
    assert "max-age=31536000" in (https_res.headers.get("strict-transport-security") or "")

    body = res.json()
    raw_text = res.text
    assert "AIzaSySuperSecretKey9876" not in raw_text
    assert "duffel_live_TopSecretToken4321" not in raw_text
    assert body["gemini_api_key"] is None
    assert body["gemini_key_configured"] is True
    assert body["gemini_key_from_env"] is True
    assert body["gemini_key_hint"] is None
    assert body["duffel_api_token"] is None
    assert body["duffel_token_configured"] is True
    assert body["duffel_token_from_env"] is True
    assert body["duffel_token_hint"] is None

    # Saving unrelated defaults must not echo secrets or write env secrets to disk
    body["defaults"]["origin"] = "DXB"
    put_res = client.put("/api/settings", json=body)
    assert put_res.status_code == 200
    assert "AIzaSySuperSecretKey9876" not in put_res.text
    assert "duffel_live_TopSecretToken4321" not in put_res.text
    assert put_res.json()["defaults"]["origin"] == "DXB"
    assert put_res.json()["gemini_key_configured"] is True

    disk_text = (tmp_path / "settings.json").read_text(encoding="utf-8")
    assert "AIzaSySuperSecretKey9876" not in disk_text
    assert "duffel_live_TopSecretToken4321" not in disk_text


def test_put_settings_preserves_disk_key_when_client_sends_null(monkeypatch, tmp_path):
    monkeypatch.setattr(storage, "DATA_DIR", tmp_path)
    monkeypatch.setattr(storage, "SETTINGS_FILE", tmp_path / "settings.json")
    monkeypatch.delenv("SOARLY_ACCESS_CODE", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("DUFFEL_API_TOKEN", raising=False)

    client = TestClient(app)

    initial = client.get("/api/settings").json()
    initial["gemini_api_key"] = "AIzaSySavedLocally5555"
    saved = client.put("/api/settings", json=initial)
    assert saved.status_code == 200
    assert saved.json()["gemini_api_key"] is None
    assert saved.json()["gemini_key_configured"] is True
    assert saved.json()["gemini_key_hint"] is None

    # Subsequent save with gemini_api_key=None keeps the saved key intact
    updated_payload = saved.json()
    updated_payload["defaults"]["currency"] = "USD"
    saved2 = client.put("/api/settings", json=updated_payload)
    assert saved2.status_code == 200
    assert saved2.json()["gemini_key_configured"] is True
    assert storage.load_settings().gemini_api_key == "AIzaSySavedLocally5555"
