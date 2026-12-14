"""Unit tests for Gemini API key verification, error formatting, and fallback logic."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace
from unittest.mock import MagicMock

from backend import ai_auditor


class _FakeStatusError(Exception):
    def __init__(self, message: str = "", *, status_code: int | None = None, body=None) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.body = body


class _FakeClientError(Exception):
    """Matches google.genai.errors.APIError shape (.code, .details, .message)."""

    def __init__(self, code: int, details=None, message: str | None = None) -> None:
        super().__init__(f"{code} ERROR. {details}")
        self.code = code
        self.details = details
        self.message = message


def test_format_gemini_error_handles_timeout() -> None:
    msg = ai_auditor._format_gemini_error(TimeoutError(), timeout_seconds=24.0)
    assert "timed out after 24s" in msg
    assert not msg.endswith(":")


def test_format_gemini_error_extracts_list_dict_and_client_error_bodies() -> None:
    err_400 = _FakeStatusError(
        "raw noisy dump",
        status_code=400,
        body=[{"error": {"code": 400, "message": "API key not valid. Please pass a valid API key."}}],
    )
    assert (
        ai_auditor._format_gemini_error(err_400, timeout_seconds=24.0)
        == "Gemini key check failed (HTTP 400): API key not valid. Please pass a valid API key."
    )

    err_429 = _FakeStatusError(
        "",
        status_code=429,
        body={"error": {"message": "Quota exceeded for quota metric."}},
    )
    assert (
        ai_auditor._format_gemini_error(err_429, timeout_seconds=24.0)
        == "Gemini key check failed (HTTP 429): Quota exceeded for quota metric."
    )

    client_err_400 = _FakeClientError(
        code=400,
        details={"error": {"code": 400, "message": "API key not valid. Please pass a valid API key."}},
        message="API key not valid. Please pass a valid API key.",
    )
    assert (
        ai_auditor._format_gemini_error(client_err_400, timeout_seconds=24.0)
        == "Gemini key check failed (HTTP 400): API key not valid. Please pass a valid API key."
    )


def test_format_gemini_error_falls_back_to_exception_class_when_empty() -> None:
    class EmptyCustomError(Exception):
        pass

    msg = ai_auditor._format_gemini_error(EmptyCustomError(), timeout_seconds=24.0)
    assert msg == "Gemini key check failed: EmptyCustomError"


def test_test_gemini_key_primary_succeeds_with_low_thinking(monkeypatch) -> None:
    captured: dict = {}

    class FakeClient:
        def __init__(self, **kwargs) -> None:
            captured["client_kwargs"] = kwargs
            self.models = MagicMock()
            captured["models_get"] = self.models.get
            self.interactions = MagicMock()
            self.interactions.create.side_effect = self._create

        def _create(self, **kwargs):
            captured["create_kwargs"] = kwargs
            return SimpleNamespace(output_text="OK")

    monkeypatch.setattr(ai_auditor.genai, "Client", FakeClient)

    ok, msg = asyncio.run(ai_auditor.test_gemini_key('  "AIzaSyValidTestKey"  '))
    assert ok is True
    assert msg == "Connected to gemini-3.8-flash (OK)."
    captured["models_get"].assert_called_once_with(model="gemini-3.8-flash")
    assert captured["client_kwargs"]["api_key"] == "AIzaSyValidTestKey"
    http_opts = captured["client_kwargs"]["http_options"]
    assert http_opts.retry_options.attempts == 1
    assert captured["create_kwargs"]["model"] == "gemini-3.8-flash"
    assert captured["create_kwargs"]["generation_config"] == {"thinking_level": "low"}


def test_test_gemini_key_falls_back_to_flash_lite_when_primary_times_out(monkeypatch) -> None:
    calls: list[dict] = []

    class SlowPrimaryClient:
        def __init__(self, **kwargs) -> None:
            self.models = MagicMock()
            self.interactions = MagicMock()
            self.interactions.create.side_effect = self._create

        def _create(self, **kwargs):
            calls.append(kwargs)
            if kwargs["model"] == "gemini-3.8-flash":
                raise TimeoutError()
            return SimpleNamespace(output_text="OK")

    monkeypatch.setattr(ai_auditor.genai, "Client", SlowPrimaryClient)

    ok, msg = asyncio.run(ai_auditor.test_gemini_key("AIzaSySlowPrimary"))
    assert ok is True
    assert (
        msg
        == "Connected! Key verified via fast fallback gemini-3.5-flash-lite (OK) while gemini-3.8-flash is slow."
    )
    assert [c["model"] for c in calls] == ["gemini-3.8-flash", "gemini-3.5-flash-lite"]


def test_test_gemini_key_reports_valid_key_when_both_models_time_out(monkeypatch) -> None:
    class BothTimeoutClient:
        def __init__(self, **kwargs) -> None:
            self.models = MagicMock()
            self.interactions = MagicMock()
            self.interactions.create.side_effect = TimeoutError()

    monkeypatch.setattr(ai_auditor.genai, "Client", BothTimeoutClient)

    ok, msg = asyncio.run(ai_auditor.test_gemini_key("AIzaSyBothTimeout"))
    assert ok is False
    assert "API key is valid for gemini-3.8-flash" in msg
    assert "timed out on both gemini-3.8-flash and gemini-3.5-flash-lite" in msg


def test_test_gemini_key_surfaces_rate_limit_without_hiding_behind_fallback(monkeypatch) -> None:
    calls: list[str] = []

    class RateLimitClient:
        def __init__(self, **kwargs) -> None:
            self.models = MagicMock()
            self.interactions = MagicMock()
            self.interactions.create.side_effect = self._create

        def _create(self, **kwargs):
            calls.append(kwargs["model"])
            raise _FakeStatusError(
                "",
                status_code=429,
                body={"error": {"message": "Rate limit exceeded."}},
            )

    monkeypatch.setattr(ai_auditor.genai, "Client", RateLimitClient)

    ok, msg = asyncio.run(ai_auditor.test_gemini_key("AIzaSyRateLimited"))
    assert ok is False
    assert msg == "Gemini key check failed (HTTP 429): Rate limit exceeded."
    assert calls == ["gemini-3.8-flash"]
