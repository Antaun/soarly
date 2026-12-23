"""FastAPI server for Soarly — live true-cost flight search & UI host."""

from __future__ import annotations

import asyncio
from collections import defaultdict
from contextlib import asynccontextmanager
import hashlib
import hmac
import json
import logging
import os
from pathlib import Path
import time
from typing import AsyncGenerator

from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from backend.ai_auditor import test_gemini_key
from backend.airports import search_airports
from backend.duffel_client import test_duffel_token
from backend.live_voice import create_live_ephemeral_token
from backend.serpapi_client import fetch_serpapi_booking_options, test_serpapi_key
from backend.alerts import (
    alert_scheduler_loop,
    build_alert_route_label,
    evaluate_alert_once,
    evaluate_due_alerts,
)
from backend.baggage import CARRIER_POLICIES, search_airlines
from backend.db import close_db_pool
from backend.google_flights_client import GoogleFlightsClient, utc_now_iso
from backend.models import (
    AppSettings,
    BookingOptionsRequest,
    FareAlert,
    FareAlertCreate,
    FareAlertUpdate,
    SearchRequest,
)
from backend.observability import emit_metric_event, summarize_search_metrics
from backend.optimizer import run_optimization
from backend.storage import (
    create_alert,
    delete_alert,
    delete_history,
    load_alerts,
    load_history,
    load_settings,
    merge_and_save_settings,
    query_price_snapshots,
    redact_settings_for_client,
    storage_backend_name,
    update_alert,
)
import uuid

ROOT_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIST = ROOT_DIR / "frontend" / "dist"

_client = GoogleFlightsClient()
logger = logging.getLogger(__name__)


def _is_inprocess_scheduler_enabled() -> bool:
    """Return False on Cloud Run or when SOARLY_DISABLE_SCHEDULER is set.

    Stateless Cloud Run containers should rely on Google Cloud Scheduler calling
    `POST /api/alerts/check-due` rather than an in-process background loop.
    """
    disable_flag = (os.getenv("SOARLY_DISABLE_SCHEDULER") or "").strip().lower()
    if disable_flag in ("1", "true", "yes", "on"):
        return False
    enable_flag = (os.getenv("SOARLY_ENABLE_INPROCESS_SCHEDULER") or "").strip().lower()
    if os.getenv("K_SERVICE") and enable_flag not in ("1", "true", "yes", "on"):
        return False
    return True


def _load_local_env() -> None:
    """Load local `.env.local` / `.env` variables (e.g. Neon `DATABASE_URL`) in local dev."""
    if os.getenv("K_SERVICE") or os.getenv("PYTEST_CURRENT_TEST"):
        return
    for filename in (".env.local", ".env"):
        env_path = ROOT_DIR / filename
        if not env_path.is_file():
            continue
        try:
            for raw_line in env_path.read_text(encoding="utf-8").splitlines():
                line = raw_line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, value = line.split("=", 1)
                key = key.strip()
                value = value.strip()
                if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
                    value = value[1:-1]
                if key:
                    os.environ.setdefault(key, value)
        except OSError:
            logger.warning("Could not read %s", env_path)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    _load_local_env()
    stop_event = asyncio.Event()
    scheduler_task: asyncio.Task | None = None
    if _is_inprocess_scheduler_enabled():
        scheduler_task = asyncio.create_task(alert_scheduler_loop(_client, stop_event))
    try:
        yield
    finally:
        stop_event.set()
        if scheduler_task is not None:
            scheduler_task.cancel()
            try:
                await scheduler_task
            except asyncio.CancelledError:
                pass
        close_db_pool()


_is_prod = bool(os.getenv("K_SERVICE") or os.getenv("SOARLY_ACCESS_CODE"))
app = FastAPI(
    title="Soarly API",
    version="0.1.0",
    lifespan=lifespan,
    docs_url=None if _is_prod else "/docs",
    redoc_url=None if _is_prod else "/redoc",
    openapi_url=None if _is_prod else "/openapi.json",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:8765",
        "http://127.0.0.1:8765",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class GeminiTestPayload(BaseModel):
    api_key: str = ""


class DuffelTestPayload(BaseModel):
    api_token: str = ""


class SerpApiTestPayload(BaseModel):
    api_key: str = ""


class UnlockPayload(BaseModel):
    code: str


SESSION_COOKIE_NAME = "soarly_session"
UNLOCK_RATE_LIMIT_MAX_ATTEMPTS = 5
UNLOCK_RATE_LIMIT_WINDOW_SECONDS = 900  # 15 minutes
_unlock_failed_attempts: dict[str, list[float]] = defaultdict(list)


def _reset_unlock_rate_limiter() -> None:
    """Clear in-memory unlock attempt history (used in unit tests)."""
    _unlock_failed_attempts.clear()


def _client_ip(request: Request) -> str:
    forwarded = (request.headers.get("x-forwarded-for") or "").strip()
    if forwarded:
        # Use the rightmost IP appended by the trusted reverse proxy (e.g. Cloud Run)
        return forwarded.split(",")[-1].strip() or "unknown"
    return request.client.host if request.client else "unknown"


def _unlock_retry_after_seconds(ip: str, now: float | None = None) -> int:
    ts = now if now is not None else time.monotonic()
    cutoff = ts - UNLOCK_RATE_LIMIT_WINDOW_SECONDS
    recent = [t for t in _unlock_failed_attempts.get(ip, []) if t > cutoff]
    if recent:
        _unlock_failed_attempts[ip] = recent
    else:
        _unlock_failed_attempts.pop(ip, None)
    if len(recent) >= UNLOCK_RATE_LIMIT_MAX_ATTEMPTS:
        oldest = recent[0]
        return max(1, int(UNLOCK_RATE_LIMIT_WINDOW_SECONDS - (ts - oldest)) + 1)
    return 0


def _record_failed_unlock(ip: str, now: float | None = None) -> None:
    ts = now if now is not None else time.monotonic()
    cutoff = ts - UNLOCK_RATE_LIMIT_WINDOW_SECONDS
    recent = [t for t in _unlock_failed_attempts.get(ip, []) if t > cutoff]
    recent.append(ts)
    _unlock_failed_attempts[ip] = recent


def _configured_access_code() -> str:
    return (os.getenv("SOARLY_ACCESS_CODE") or "").strip()


def _configured_cron_secret() -> str:
    return (os.getenv("SOARLY_CRON_SECRET") or "").strip()


def _is_valid_cron_request(request: Request) -> bool:
    secret = _configured_cron_secret()
    if not secret:
        return False
    header_secret = (request.headers.get("x-soarly-cron-secret") or "").strip()
    if header_secret and hmac.compare_digest(header_secret, secret):
        return True
    auth_header = (request.headers.get("authorization") or "").strip()
    if auth_header.lower().startswith("bearer "):
        bearer = auth_header[7:].strip()
        if bearer and hmac.compare_digest(bearer, secret):
            return True
    return False


def _expected_session_token(code: str) -> str:
    return hmac.new(code.encode("utf-8"), b"soarly-family-session-v1", hashlib.sha256).hexdigest()


def _is_request_unlocked(request: Request) -> bool:
    code = _configured_access_code()
    if not code:
        return True
    header_code = (request.headers.get("x-soarly-code") or "").strip()
    if header_code and hmac.compare_digest(header_code, code):
        return True
    cookie_val = (request.cookies.get(SESSION_COOKIE_NAME) or "").strip()
    if cookie_val and hmac.compare_digest(cookie_val, _expected_session_token(code)):
        return True
    return False


@app.middleware("http")
async def family_access_gate(request: Request, call_next):
    path = request.url.path
    is_cron_check = (
        path == "/api/alerts/check-due"
        and request.method == "POST"
        and _is_valid_cron_request(request)
    )
    if (
        path.startswith("/api/")
        and path != "/api/health"
        and not path.startswith("/api/auth/")
        and request.method != "OPTIONS"
        and not is_cron_check
    ):
        expected = _configured_access_code()
        if expected:
            header_code = (request.headers.get("x-soarly-code") or "").strip()
            ip = _client_ip(request)
            if header_code:
                retry_after = _unlock_retry_after_seconds(ip)
                if retry_after > 0:
                    emit_metric_event(
                        "auth_unlock_rate_limited",
                        severity="WARNING",
                        retry_after_seconds=retry_after,
                    )
                    resp = JSONResponse(
                        status_code=429,
                        content={"detail": "Too many failed passcode attempts. Please try again later."},
                        headers={"Retry-After": str(retry_after)},
                    )
                elif hmac.compare_digest(header_code, expected):
                    _unlock_failed_attempts.pop(ip, None)
                    resp = await call_next(request)
                else:
                    _record_failed_unlock(ip)
                    emit_metric_event("auth_unlock_failed", severity="WARNING")
                    resp = JSONResponse(
                        status_code=401,
                        content={"detail": "Family passcode required"},
                    )
            elif _is_request_unlocked(request):
                resp = await call_next(request)
            else:
                resp = JSONResponse(
                    status_code=401,
                    content={"detail": "Family passcode required"},
                )
        else:
            resp = await call_next(request)
    else:
        resp = await call_next(request)

    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("X-Frame-Options", "DENY")
    resp.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    resp.headers.setdefault("Permissions-Policy", "geolocation=(), microphone=(self), camera=()")
    resp.headers.setdefault(
        "Content-Security-Policy",
        "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self' wss://generativelanguage.googleapis.com https://generativelanguage.googleapis.com; frame-ancestors 'none'; base-uri 'self'",
    )
    if (
        request.url.scheme == "https"
        or (request.headers.get("x-forwarded-proto") or "").lower() == "https"
    ):
        resp.headers.setdefault(
            "Strict-Transport-Security", "max-age=31536000; includeSubDomains"
        )
    return resp


@app.get("/api/auth/status")
async def auth_status(request: Request) -> dict:
    required = bool(_configured_access_code())
    return {"required": required, "unlocked": _is_request_unlocked(request)}


@app.post("/api/auth/unlock")
async def auth_unlock(payload: UnlockPayload, request: Request, response: Response) -> dict:
    expected = _configured_access_code()
    if not expected:
        return {"ok": True, "unlocked": True}
    ip = _client_ip(request)
    retry_after = _unlock_retry_after_seconds(ip)
    if retry_after > 0:
        emit_metric_event(
            "auth_unlock_rate_limited",
            severity="WARNING",
            retry_after_seconds=retry_after,
        )
        raise HTTPException(
            status_code=429,
            detail="Too many failed passcode attempts. Please try again later.",
            headers={"Retry-After": str(retry_after)},
        )
    if not hmac.compare_digest(payload.code.strip(), expected):
        _record_failed_unlock(ip)
        emit_metric_event(
            "auth_unlock_failed",
            severity="WARNING",
            remaining_attempts=max(
                0, UNLOCK_RATE_LIMIT_MAX_ATTEMPTS - len(_unlock_failed_attempts.get(ip, []))
            ),
        )
        raise HTTPException(status_code=401, detail="Incorrect passcode")
    _unlock_failed_attempts.pop(ip, None)
    is_https = (
        request.url.scheme == "https"
        or (request.headers.get("x-forwarded-proto") or "").lower() == "https"
    )
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=_expected_session_token(expected),
        max_age=60 * 60 * 24 * 30,
        httponly=True,
        samesite="lax",
        secure=is_https,
    )
    return {"ok": True, "unlocked": True}


@app.get("/api/health")
async def health() -> dict:
    return {
        "status": "ok",
        "service": "soarly",
        "storage_backend": storage_backend_name(),
        "inprocess_scheduler": _is_inprocess_scheduler_enabled(),
    }


@app.get("/api/airports")
async def airports(q: str = Query(default="", max_length=60), limit: int = Query(default=12, ge=1, le=30)) -> dict:
    return {"items": search_airports(q, limit=limit)}


@app.get("/api/airlines")
async def airlines(q: str = Query(default="", max_length=60), limit: int = Query(default=16, ge=1, le=40)) -> dict:
    return {"items": search_airlines(q, limit=limit)}


@app.get("/api/settings")
async def get_settings() -> AppSettings:
    return redact_settings_for_client(load_settings())


@app.put("/api/settings")
async def update_settings(payload: AppSettings) -> AppSettings:
    return redact_settings_for_client(merge_and_save_settings(payload))


@app.post("/api/settings/test-gemini")
async def test_gemini(payload: GeminiTestPayload) -> dict:
    key_to_test = (payload.api_key or "").strip() or (load_settings().gemini_api_key or "")
    ok, message = await test_gemini_key(key_to_test)
    return {"ok": ok, "message": message}


@app.post("/api/settings/test-duffel")
async def test_duffel(payload: DuffelTestPayload) -> dict:
    token_to_test = (payload.api_token or "").strip() or (load_settings().duffel_api_token or "")
    ok, message = await test_duffel_token(token_to_test)
    return {"ok": ok, "message": message}


@app.post("/api/settings/test-serpapi")
async def test_serpapi(payload: SerpApiTestPayload) -> dict:
    key_to_test = (payload.api_key or "").strip() or (load_settings().serpapi_api_key or "")
    ok, message = await test_serpapi_key(key_to_test)
    return {"ok": ok, "message": message}


_VOICE_TOKEN_WINDOW_SECONDS = 15 * 60
_VOICE_TOKEN_MAX_PER_WINDOW = 10
_voice_token_requests: dict[str, list[float]] = defaultdict(list)


def _voice_token_retry_after_seconds(ip: str) -> int:
    now = time.monotonic()
    cutoff = now - _VOICE_TOKEN_WINDOW_SECONDS
    recent = [ts for ts in _voice_token_requests.get(ip, []) if ts > cutoff]
    if recent:
        _voice_token_requests[ip] = recent
    else:
        _voice_token_requests.pop(ip, None)
    if len(recent) < _VOICE_TOKEN_MAX_PER_WINDOW:
        return 0
    return max(1, int(recent[0] + _VOICE_TOKEN_WINDOW_SECONDS - now))


@app.post("/api/voice/token")
async def mint_voice_token(request: Request) -> dict:
    """Mint a short-lived, single-use Gemini Live ephemeral token for direct browser voice."""
    ip = _client_ip(request)
    retry_after = _voice_token_retry_after_seconds(ip)
    if retry_after > 0:
        emit_metric_event(
            "voice_token_rate_limited",
            severity="WARNING",
            retry_after_seconds=retry_after,
        )
        raise HTTPException(
            status_code=429,
            detail="Voice session limit reached. Please wait a few minutes before starting another live session.",
            headers={"Retry-After": str(retry_after)},
        )

    settings = load_settings()
    api_key = (settings.gemini_api_key or "").strip()
    if not api_key:
        detail = (
            "Live voice chat is temporarily unavailable right now."
            if _is_prod
            else "Voice chat is not configured yet (set GEMINI_API_KEY in .env.local)."
        )
        raise HTTPException(status_code=400, detail=detail)

    try:
        token_info = await asyncio.to_thread(create_live_ephemeral_token, api_key)
    except Exception as exc:  # noqa: BLE001
        logger.warning("Failed to mint Gemini Live ephemeral token: %s", type(exc).__name__)
        emit_metric_event(
            "voice_token_failed",
            severity="ERROR",
            error_type=type(exc).__name__,
        )
        raise HTTPException(
            status_code=502,
            detail="Could not start a live voice session right now. Check your Gemini API key and try again.",
        ) from exc

    _voice_token_requests[ip].append(time.monotonic())
    emit_metric_event("voice_token_minted", model=token_info.get("model"))
    return token_info


@app.post("/api/flight/booking-options")
async def flight_booking_options(payload: BookingOptionsRequest) -> dict:
    settings = load_settings()
    serpapi_key = (settings.serpapi_api_key or "").strip()
    source = "google_flights"
    opts = []
    if serpapi_key:
        opts = await fetch_serpapi_booking_options(
            api_key=serpapi_key,
            origin_airport=payload.origin_airport,
            destination_airport=payload.destination_airport,
            departure_date=payload.departure_date,
            return_date=payload.return_date,
            adults=payload.adults,
            cabin=payload.cabin,
            currency=payload.currency,
            outbound_legs=payload.outbound_legs,
            return_legs=payload.return_legs,
        )
        source = "serpapi"
    if not opts:
        opts = await _client.fetch_booking_options(
            origin_airport=payload.origin_airport,
            destination_airport=payload.destination_airport,
            departure_date=payload.departure_date,
            return_date=payload.return_date,
            adults=payload.adults,
            cabin=payload.cabin,
            currency=payload.currency,
            outbound_legs=payload.outbound_legs,
            return_legs=payload.return_legs,
        )
    return {
        "options": [o.model_dump(mode="json") for o in opts],
        "source": source,
        "fetched_at": utc_now_iso(),
    }


@app.get("/api/baggage-policies")
async def baggage_policies() -> dict:
    return {
        "policies": [
            {
                "code": p.code,
                "name": p.name,
                "included_carryon_kg": p.included_carryon_kg,
                "included_checked_kg": p.included_checked_kg,
                "is_underseat_only_basic": p.is_underseat_only_basic,
                "est_20kg_addon_oneway_aed": p.est_20kg_addon_oneway_aed,
                "lite_20kg_buffer_oneway_aed": p.lite_20kg_buffer_oneway_aed,
                "lite_fare_label": p.lite_fare_label,
                "baggage_url": p.baggage_url,
                "policy_note": p.policy_note,
            }
            for p in CARRIER_POLICIES.values()
        ]
    }


@app.post("/api/search")
async def search_sync(request: SearchRequest):
    settings = load_settings()
    started = time.perf_counter()
    try:
        result = await run_optimization(request, settings, client=_client)
        emit_metric_event(
            "search_completed",
            **summarize_search_metrics(
                request,
                result,
                duration_ms=(time.perf_counter() - started) * 1000.0,
                transport="sync",
            ),
        )
        return result
    except ValueError as exc:
        emit_metric_event(
            "search_validation_error",
            severity="WARNING",
            transport="sync",
            route=f"{request.origin.upper()}->{request.destination.upper()}",
            duration_ms=round((time.perf_counter() - started) * 1000.0, 1),
            error_type=type(exc).__name__,
        )
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        logger.exception("Sync flight search failed")
        emit_metric_event(
            "search_failed",
            severity="ERROR",
            transport="sync",
            route=f"{request.origin.upper()}->{request.destination.upper()}",
            duration_ms=round((time.perf_counter() - started) * 1000.0, 1),
            error_type=type(exc).__name__,
        )
        raise HTTPException(
            status_code=500, detail="Flight search failed. Please try again."
        ) from exc


@app.post("/api/search/stream")
async def search_stream(request: SearchRequest) -> StreamingResponse:
    settings = load_settings()
    started = time.perf_counter()
    queue: asyncio.Queue[tuple[str, dict]] = asyncio.Queue()

    async def on_progress(step: str, message: str) -> None:
        await queue.put(("step", {"step": step, "message": message}))

    async def worker() -> None:
        try:
            result = await run_optimization(
                request,
                settings,
                client=_client,
                on_progress=on_progress,
            )
            emit_metric_event(
                "search_completed",
                **summarize_search_metrics(
                    request,
                    result,
                    duration_ms=(time.perf_counter() - started) * 1000.0,
                    transport="sse",
                ),
            )
            await queue.put(("result", result.model_dump(mode="json")))
        except ValueError as exc:
            emit_metric_event(
                "search_validation_error",
                severity="WARNING",
                transport="sse",
                route=f"{request.origin.upper()}->{request.destination.upper()}",
                duration_ms=round((time.perf_counter() - started) * 1000.0, 1),
                error_type=type(exc).__name__,
            )
            await queue.put(("error", {"status": 422, "detail": str(exc)}))
        except Exception as exc:  # noqa: BLE001
            logger.exception("SSE flight search failed")
            emit_metric_event(
                "search_failed",
                severity="ERROR",
                transport="sse",
                route=f"{request.origin.upper()}->{request.destination.upper()}",
                duration_ms=round((time.perf_counter() - started) * 1000.0, 1),
                error_type=type(exc).__name__,
            )
            await queue.put(
                ("error", {"status": 500, "detail": "Flight search failed. Please try again."})
            )
        finally:
            await queue.put(("done", {}))

    task = asyncio.create_task(worker())

    async def event_generator() -> AsyncGenerator[str, None]:
        try:
            while True:
                ev_type, payload = await queue.get()
                if ev_type == "done":
                    break
                yield f"event: {ev_type}\ndata: {json.dumps(payload)}\n\n"
        finally:
            if not task.done():
                task.cancel()
                emit_metric_event(
                    "search_stream_disconnected",
                    severity="INFO",
                    route=f"{request.origin.upper()}->{request.destination.upper()}",
                    duration_ms=round((time.perf_counter() - started) * 1000.0, 1),
                )

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.get("/api/history")
async def get_history() -> dict:
    return {"items": [h.model_dump(mode="json") for h in load_history()]}


@app.delete("/api/history/{search_id}")
async def remove_history(search_id: str) -> dict:
    items = delete_history(search_id)
    return {"items": [h.model_dump(mode="json") for h in items]}


@app.get("/api/price-history")
async def get_price_history(
    origin: str = Query(..., min_length=3, max_length=3),
    destination: str = Query(..., min_length=3, max_length=3),
    currency: str | None = Query(default=None, max_length=6),
    limit: int = Query(default=60, ge=1, le=200),
) -> dict:
    items = query_price_snapshots(
        origin=origin,
        destination=destination,
        currency=currency,
        limit=limit,
    )
    return {"items": [s.model_dump(mode="json") for s in items]}


@app.get("/api/alerts")
async def get_alerts() -> dict:
    return {"items": [a.model_dump(mode="json") for a in load_alerts()]}


@app.post("/api/alerts")
async def add_alert(payload: FareAlertCreate) -> dict:
    alert = FareAlert(
        id=f"alrt_{uuid.uuid4().hex[:10]}",
        route_label=build_alert_route_label(payload.request),
        request=payload.request,
        target_true_total=round(float(payload.target_true_total), 2),
        currency=payload.request.currency.strip().upper(),
        check_interval_hours=payload.check_interval_hours,
        status="active",
        created_at=utc_now_iso(),
    )
    saved = create_alert(alert)
    return {"item": saved.model_dump(mode="json")}


@app.patch("/api/alerts/{alert_id}")
async def edit_alert(alert_id: str, payload: FareAlertUpdate) -> dict:
    def _patch(existing: FareAlert) -> FareAlert:
        updates: dict = {}
        if payload.target_true_total is not None:
            updates["target_true_total"] = round(float(payload.target_true_total), 2)
        if payload.check_interval_hours is not None:
            updates["check_interval_hours"] = payload.check_interval_hours
        if payload.status is not None:
            updates["status"] = payload.status
            if payload.status == "active":
                updates["triggered_at"] = None
        return existing.model_copy(update=updates)

    updated = update_alert(alert_id, _patch)
    if updated is None:
        raise HTTPException(status_code=404, detail="Alert not found")
    return {"item": updated.model_dump(mode="json")}


@app.post("/api/alerts/check-due")
async def check_due_alerts(
    request: Request,
    limit: int = Query(default=10, ge=1, le=50),
) -> dict:
    """Atomically claim and evaluate due active alerts once (ideal for Google Cloud Scheduler).

    Accepts either a valid family session/passcode or `X-Soarly-Cron-Secret` /
    `Authorization: Bearer <SOARLY_CRON_SECRET>`.
    """
    cron_secret = _configured_cron_secret()
    if cron_secret:
        has_valid_session = bool(_configured_access_code()) and _is_request_unlocked(request)
        if not (_is_valid_cron_request(request) or has_valid_session):
            raise HTTPException(status_code=401, detail="Valid cron secret required")
    started = time.perf_counter()
    checked = await evaluate_due_alerts(client=_client, limit=limit)
    triggered_count = sum(1 for a in checked if a.status == "triggered")
    emit_metric_event(
        "alert_check_batch",
        checked_count=len(checked),
        triggered_count=triggered_count,
        storage_backend=storage_backend_name(),
        duration_ms=round((time.perf_counter() - started) * 1000.0, 1),
    )
    return {
        "checked_count": len(checked),
        "storage_backend": storage_backend_name(),
        "items": [a.model_dump(mode="json") for a in checked],
    }


@app.post("/api/alerts/{alert_id}/check")
async def check_alert_now(alert_id: str) -> dict:
    target = next((a for a in load_alerts() if a.id == alert_id), None)
    if target is None:
        raise HTTPException(status_code=404, detail="Alert not found")
    started = time.perf_counter()
    updated = await evaluate_alert_once(target, client=_client, settings=load_settings())
    emit_metric_event(
        "alert_check_single",
        alert_id=alert_id,
        status=updated.status,
        last_observed_total=updated.last_observed_total,
        duration_ms=round((time.perf_counter() - started) * 1000.0, 1),
    )
    return {"item": updated.model_dump(mode="json")}


@app.delete("/api/alerts/{alert_id}")
async def remove_alert(alert_id: str) -> dict:
    items = delete_alert(alert_id)
    return {"items": [a.model_dump(mode="json") for a in items]}


# Serve built React app in production
if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not found")
        resolved_dist = FRONTEND_DIST.resolve()
        target = (FRONTEND_DIST / full_path).resolve()
        if (
            full_path
            and target.is_relative_to(resolved_dist)
            and target.exists()
            and target.is_file()
        ):
            if full_path in ("sw.js", "manifest.webmanifest"):
                return FileResponse(
                    target,
                    headers={"Cache-Control": "no-cache, no-store, must-revalidate"},
                )
            return FileResponse(target)
        return FileResponse(
            FRONTEND_DIST / "index.html",
            headers={"Cache-Control": "no-cache, no-store, must-revalidate"},
        )
