"""Automated fare drop alert evaluation & background scheduler loop."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import logging

from backend.google_flights_client import GoogleFlightsClient, utc_now_iso
from backend.models import AppSettings, FareAlert, PriceSnapshot, SearchRequest
from backend.optimizer import run_optimization
from backend.storage import (
    append_price_snapshot,
    claim_due_alerts,
    load_settings,
    make_route_key,
    update_alert,
)

logger = logging.getLogger(__name__)


def _parse_iso(ts: str | None) -> datetime | None:
    if not ts:
        return None
    try:
        dt = datetime.fromisoformat(ts.replace("Z", "+00:00"))
        return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def build_alert_route_label(req: SearchRequest) -> str:
    if req.trip_type == "multi-city" and req.legs:
        airports = [req.legs[0].origin.strip().upper()]
        for leg in req.legs:
            dest = leg.destination.strip().upper()
            if dest:
                airports.append(dest)
        return " → ".join(airports)
    orig = req.origin.strip().upper()
    dest = req.destination.strip().upper()
    return f"{orig} ↔ {dest}" if req.trip_type == "round-trip" else f"{orig} → {dest}"


def is_alert_due(alert: FareAlert, now: datetime | None = None) -> bool:
    if alert.status != "active":
        return False
    if alert.last_checked_at is None:
        return True
    last_dt = _parse_iso(alert.last_checked_at)
    if last_dt is None:
        return True
    ref_now = now or datetime.now(timezone.utc)
    elapsed_hours = (ref_now - last_dt).total_seconds() / 3600.0
    return elapsed_hours >= max(1, int(alert.check_interval_hours))


async def evaluate_alert_once(
    alert: FareAlert,
    client: GoogleFlightsClient,
    settings: AppSettings | None = None,
) -> FareAlert:
    """Run a targeted live true-cost search for one alert, record snapshot, and update status."""
    eff_settings = settings or load_settings()
    checked_at = utc_now_iso()

    light_req = alert.request.model_copy(
        update={
            "scan_date_shifts": False,
            "scan_nearby_airports": False,
            "scan_split_oneways": False,
            "use_ai_audit": False,
        }
    )

    try:
        resp = await run_optimization(
            light_req,
            eff_settings,
            client=client,
            record_snapshot=False,
        )
        candidates = resp.all_options or resp.top_options
        best = (
            min(candidates, key=lambda o: o.true_cost.estimated_true_total)
            if candidates
            else None
        )
    except Exception as exc:  # noqa: BLE001
        err_msg = str(exc)

        def _err_patch(item: FareAlert) -> FareAlert:
            return item.model_copy(
                update={
                    "last_checked_at": checked_at,
                    "check_count": item.check_count + 1,
                    "last_error": err_msg[:240],
                }
            )

        updated = update_alert(alert.id, _err_patch)
        return updated or _err_patch(alert)

    if best is None:
        def _empty_patch(item: FareAlert) -> FareAlert:
            return item.model_copy(
                update={
                    "last_checked_at": checked_at,
                    "check_count": item.check_count + 1,
                    "last_error": "No live matching flights returned on this check.",
                }
            )

        updated = update_alert(alert.id, _empty_patch)
        return updated or _empty_patch(alert)

    curr = best.true_cost.base_fare_currency or alert.currency
    true_total = round(float(best.true_cost.estimated_true_total), 2)
    base_fare = round(float(best.true_cost.base_fare), 2)
    airline = ", ".join(best.airlines) if best.airlines else None

    snap_orig = (
        alert.request.legs[0].origin.strip().upper()
        if alert.request.trip_type == "multi-city" and alert.request.legs
        else alert.request.origin.strip().upper()
    )
    snap_dest = (
        alert.request.legs[-1].destination.strip().upper()
        if alert.request.trip_type == "multi-city" and alert.request.legs
        else alert.request.destination.strip().upper()
    )
    snap_dep = (
        alert.request.legs[0].departure_date
        if alert.request.trip_type == "multi-city" and alert.request.legs
        else alert.request.departure_date
    )

    append_price_snapshot(
        PriceSnapshot(
            id=f"snp_{checked_at.replace(':', '').replace('-', '')[:15]}_{alert.id[-5:]}",
            route_key=make_route_key(
                origin=snap_orig,
                destination=snap_dest,
                trip_type=alert.request.trip_type,
                departure_date=snap_dep,
                return_date=alert.request.return_date,
                cabin=alert.request.cabin,
                currency=curr,
            ),
            origin=snap_orig,
            destination=snap_dest,
            trip_type=alert.request.trip_type,
            departure_date=snap_dep,
            return_date=alert.request.return_date if alert.request.trip_type == "round-trip" else None,
            cabin=alert.request.cabin,
            currency=curr,
            adults=alert.request.adults,
            baggage_kg=alert.request.baggage_kg,
            base_fare=base_fare,
            estimated_true_total=true_total,
            airline=airline,
            platform=best.cheapest_platform,
            source="alert",
            fetched_at=checked_at,
        )
    )

    def _hit_patch(item: FareAlert) -> FareAlert:
        triggered = true_total <= item.target_true_total
        lowest = (
            min(item.lowest_seen_total, true_total)
            if item.lowest_seen_total is not None
            else true_total
        )
        history_series = (item.recent_totals + [true_total])[-20:]
        return item.model_copy(
            update={
                "last_checked_at": checked_at,
                "check_count": item.check_count + 1,
                "last_base_fare": base_fare,
                "last_true_total": true_total,
                "last_airline": airline,
                "lowest_seen_total": round(lowest, 2),
                "recent_totals": history_series,
                "last_error": None,
                "status": "triggered" if triggered else item.status,
                "triggered_at": (item.triggered_at or checked_at) if triggered else None,
            }
        )

    updated = update_alert(alert.id, _hit_patch)
    return updated or _hit_patch(alert)


async def evaluate_due_alerts(
    client: GoogleFlightsClient,
    *,
    limit: int = 10,
) -> list[FareAlert]:
    """Atomically claim and evaluate due active alerts once (idempotent across workers)."""
    due = claim_due_alerts(limit=limit)
    if not due:
        return []

    settings = load_settings()
    evaluated: list[FareAlert] = []
    for alert in due:
        try:
            updated = await evaluate_alert_once(alert, client=client, settings=settings)
            evaluated.append(updated)
        except Exception as exc:  # noqa: BLE001
            logger.warning("Alert check failed for %s: %s", alert.id, exc)
    return evaluated


async def run_due_alerts_cycle(client: GoogleFlightsClient) -> int:
    """Evaluate all due active alerts sequentially and return the number checked."""
    evaluated = await evaluate_due_alerts(client)
    return len(evaluated)


async def alert_scheduler_loop(
    client: GoogleFlightsClient,
    stop_event: asyncio.Event,
    poll_seconds: int = 300,
) -> None:
    """Background asyncio scheduler waking periodically to run due fare-drop checks."""
    while not stop_event.is_set():
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=poll_seconds)
            break
        except asyncio.TimeoutError:
            pass

        try:
            await run_due_alerts_cycle(client)
        except Exception as exc:  # noqa: BLE001
            logger.warning("Scheduled alert cycle error: %s", exc)
