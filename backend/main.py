"""FastAPI server for GFlight — live Google Flights deal optimizer & UI host."""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
import hashlib
import hmac
import json
import os
from pathlib import Path
from typing import AsyncGenerator

from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from backend.ai_auditor import test_gemini_key
from backend.airports import search_airports
from backend.duffel_client import test_duffel_token
from backend.serpapi_client import test_serpapi_key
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


@asynccontextmanager
async def lifespan(_app: FastAPI):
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


app = FastAPI(title="GFlight Agent API", version="0.1.0", lifespan=lifespan)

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
        and not _is_request_unlocked(request)
    ):
        resp = JSONResponse(
            status_code=401,
            content={"detail": "Family passcode required"},
        )
    else:
        resp = await call_next(request)

    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("X-Frame-Options", "DENY")
    resp.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    resp.headers.setdefault("Permissions-Policy", "geolocation=(), microphone=(), camera=()")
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
    if not hmac.compare_digest(payload.code.strip(), expected):
        raise HTTPException(status_code=401, detail="Incorrect passcode")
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


@app.post("/api/flight/booking-options")
async def flight_booking_options(payload: BookingOptionsRequest) -> dict:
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
    try:
        return await run_optimization(request, settings, client=_client)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=500, detail=f"Flight search failed: {exc}") from exc


@app.post("/api/search/stream")
async def search_stream(request: SearchRequest) -> StreamingResponse:
    settings = load_settings()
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
            await queue.put(("result", result.model_dump(mode="json")))
        except ValueError as exc:
            await queue.put(("error", {"status": 422, "detail": str(exc)}))
        except Exception as exc:  # noqa: BLE001
            await queue.put(("error", {"status": 500, "detail": f"Flight search failed: {exc}"}))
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
    checked = await evaluate_due_alerts(client=_client, limit=limit)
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
    updated = await evaluate_alert_once(target, client=_client, settings=load_settings())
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
        target = FRONTEND_DIST / full_path
        if full_path and target.exists() and target.is_file():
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
