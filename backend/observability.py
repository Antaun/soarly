"""Structured JSON observability logging for Soarly.

Emits single-line JSON log records compatible with Google Cloud Logging
(Cloud Run automatically parses JSON stdout/stderr with `severity` into
structured `jsonPayload` fields for filtering and log-based metrics).
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
import logging
from typing import Any

from backend.models import SearchRequest, SearchResponse

logger = logging.getLogger("soarly.observability")


def emit_metric_event(
    event: str,
    *,
    severity: str = "INFO",
    **fields: Any,
) -> dict[str, Any]:
    """Emit a single-line structured JSON event and return the payload."""
    payload: dict[str, Any] = {
        "severity": severity.upper(),
        "event": event,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        **fields,
    }
    line = json.dumps(payload, default=str, separators=(",", ":"))
    level = getattr(logging, severity.upper(), logging.INFO)
    logger.log(level, line)
    return payload


def summarize_search_metrics(
    request: SearchRequest,
    result: SearchResponse,
    *,
    duration_ms: float,
    transport: str = "sync",
) -> dict[str, Any]:
    """Build a structured observability summary from a completed SearchResponse."""
    options = result.all_options or []
    offers_count = len(options)
    verified_bag_count = sum(
        1
        for opt in options
        if any(
            item.key == "checked_baggage" and item.status == "verified"
            for item in (opt.true_cost.cost_items or [])
        )
    )
    verified_bag_pct = (
        round((verified_bag_count / offers_count) * 100.0, 1) if offers_count > 0 else 0.0
    )
    high_risk_count = sum(
        1
        for opt in options
        if opt.transfer_risk is not None and opt.transfer_risk.level == "high"
    )
    route = (
        "->".join(
            [leg.origin.upper() for leg in (request.legs or [])]
            + ([request.legs[-1].destination.upper()] if request.legs else [])
        )
        if request.trip_type == "multi-city" and request.legs
        else f"{request.origin.upper()}->{request.destination.upper()}"
    )
    return {
        "transport": transport,
        "route": route,
        "trip_type": request.trip_type,
        "currency": request.currency.upper(),
        "adults": request.adults,
        "baggage_kg": request.baggage_kg,
        "duration_ms": round(duration_ms, 1),
        "offers_count": offers_count,
        "verified_bag_count": verified_bag_count,
        "verified_bag_pct": verified_bag_pct,
        "high_risk_count": high_risk_count,
        "price_insights_source": (
            result.price_forecast.insights_source if result.price_forecast else None
        ),
        "gemini_used": bool(
            result.recommendations and result.recommendations.generated_by != "deterministic"
        ),
        "search_id": result.search_id,
    }
