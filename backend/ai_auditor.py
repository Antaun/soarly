"""Optional Gemini 3.8 Flash AI Auditor — strictly grounded on verified live finalists."""

from __future__ import annotations

import asyncio
import json
import re
from typing import Any, Literal

from google import genai
from google.genai import types

from backend.models import (
    FlightOption,
    NearbyAirportSummary,
    Recommendations,
    SearchRequest,
    SplitTicketSummary,
    DateShiftPoint,
)

GEMINI_MODEL = "gemini-3.8-flash"
GEMINI_FAST_FALLBACK_MODEL = "gemini-3.5-flash-lite"


def _extract_error_detail(body: Any) -> str:
    """Extract a readable message from Google API dict/list/string error bodies."""
    if isinstance(body, list) and body:
        first = body[0]
        if isinstance(first, dict):
            err = first.get("error")
            if isinstance(err, dict) and isinstance(err.get("message"), str):
                return err["message"].strip()
            if isinstance(first.get("message"), str):
                return first["message"].strip()
    elif isinstance(body, dict):
        err = body.get("error")
        if isinstance(err, dict) and isinstance(err.get("message"), str):
            return err["message"].strip()
        if isinstance(body.get("message"), str):
            return body["message"].strip()
    elif isinstance(body, str) and body.strip():
        return body.strip()
    return ""


def _is_timeout_error(exc: Exception) -> bool:
    return isinstance(exc, TimeoutError) or "Timeout" in type(exc).__name__


def _is_transient_slow_error(exc: Exception) -> bool:
    status_code = getattr(exc, "status_code", None) or getattr(exc, "code", None)
    return _is_timeout_error(exc) or status_code in {503, 504}


def _format_gemini_error(exc: Exception, timeout_seconds: float) -> str:
    """Format Gemini SDK/HTTP/timeout errors into a non-empty user-facing message."""
    if _is_timeout_error(exc):
        return (
            f"Gemini key check timed out after {int(timeout_seconds)}s — "
            "the Gemini API did not respond in time. Check your internet/VPN connection or try again."
        )

    status_code = getattr(exc, "status_code", None) or getattr(exc, "code", None)
    body = getattr(exc, "body", None) or getattr(exc, "details", None)
    detail = (
        _extract_error_detail(body)
        or (getattr(exc, "message", None) or "").strip()
        or str(exc).strip()
        or type(exc).__name__
    )

    if status_code:
        return f"Gemini key check failed (HTTP {status_code}): {detail}"
    return f"Gemini key check failed: {detail}"


async def test_gemini_key(api_key: str) -> tuple[bool, str]:
    """Verify that a user-supplied Gemini API key works with gemini-3.8-flash."""
    clean = api_key.strip().strip('"').strip("'")
    if not clean:
        return False, "API key is empty."

    def _probe() -> tuple[bool, str]:
        client = genai.Client(
            api_key=clean,
            http_options=types.HttpOptions(
                timeout=15_000,
                retry_options=types.HttpRetryOptions(attempts=1),
            ),
        )
        # Fast metadata lookup validates auth + model availability in ~0.3s.
        client.models.get(model=GEMINI_MODEL)

        try:
            interaction = client.interactions.create(
                model=GEMINI_MODEL,
                input="Reply with exactly: OK",
                store=False,
                generation_config={"thinking_level": "low"},
                timeout=12.0,
            )
            text = (interaction.output_text or "").strip()
            if text:
                return True, f"Connected to {GEMINI_MODEL} ({text[:32]})."
            return False, f"Empty response from {GEMINI_MODEL}."
        except Exception as primary_exc:  # noqa: BLE001
            if not _is_transient_slow_error(primary_exc):
                raise

        try:
            fallback = client.interactions.create(
                model=GEMINI_FAST_FALLBACK_MODEL,
                input="Reply with exactly: OK",
                store=False,
                timeout=12.0,
            )
            text = (fallback.output_text or "").strip()
            if text:
                return (
                    True,
                    f"Connected! Key verified via fast fallback {GEMINI_FAST_FALLBACK_MODEL} "
                    f"({text[:32]}) while {GEMINI_MODEL} is slow.",
                )
            return False, f"Empty response from {GEMINI_FAST_FALLBACK_MODEL}."
        except Exception as fallback_exc:  # noqa: BLE001
            if _is_transient_slow_error(fallback_exc):
                return (
                    False,
                    f"API key is valid for {GEMINI_MODEL}, but live generation timed out on both "
                    f"{GEMINI_MODEL} and {GEMINI_FAST_FALLBACK_MODEL}. Gemini servers or your network "
                    "may be slow right now — please try again shortly.",
                )
            raise

    try:
        return await asyncio.wait_for(asyncio.to_thread(_probe), timeout=35.0)
    except Exception as exc:  # noqa: BLE001
        return False, _format_gemini_error(exc, timeout_seconds=24.0)


async def generate_ai_recommendations(
    api_key: str,
    request: SearchRequest,
    top_options: list[FlightOption],
    date_shifts: list[DateShiftPoint],
    nearby_comparison: list[NearbyAirportSummary],
    split_comparison: SplitTicketSummary | None,
    fallback: Recommendations,
) -> Recommendations:
    """Use Gemini 3.8 Flash to refine the 3-pick summary using ONLY verified live data."""
    if not api_key.strip() or not top_options:
        return fallback

    compact_options: list[dict[str, Any]] = []
    for opt in top_options:
        compact_options.append(
            {
                "id": opt.id,
                "angle": opt.angle_tag,
                "route": opt.route_label,
                "departure_date": opt.departure_date,
                "return_date": opt.return_date,
                "stops": opt.total_stops,
                "duration_min": opt.total_duration_minutes,
                "airlines": opt.airlines,
                "base_fare": opt.true_cost.base_fare,
                "est_bag_fee": opt.true_cost.estimated_bag_fee,
                "ground_transfer": opt.true_cost.ground_transfer_cost,
                "est_true_total": opt.true_cost.estimated_true_total,
                "currency": opt.true_cost.base_fare_currency,
                "is_self_transfer": opt.is_self_transfer,
                "is_underseat_only": opt.true_cost.is_underseat_only,
                "caveats": opt.caveats,
            }
        )

    payload = {
        "brief": {
            "origin": request.origin,
            "destination": request.destination,
            "departure_date": request.departure_date,
            "return_date": request.return_date,
            "currency": request.currency,
            "required_baggage_kg": request.baggage_kg,
            "include_layovers": request.include_layovers,
        },
        "deterministic_winners": {
            "best_overall_option_id": fallback.best_overall_option_id,
            "cheapest_viable_option_id": fallback.cheapest_viable_option_id,
        },
        "verified_finalists": compact_options,
        "date_shifts": [d.model_dump() for d in date_shifts if d.base_fare is not None],
        "nearby_airports": [n.model_dump() for n in nearby_comparison],
        "split_comparison": split_comparison.model_dump() if split_comparison else None,
    }

    prompt = (
        "You are an explanation layer for a deterministic flight optimizer.\n"
        "STRICT GUARDRAILS:\n"
        "- The winning option IDs are ALREADY locked in deterministic_winners — DO NOT choose different flights or override safety guardrails.\n"
        "- ONLY use numbers, prices, airlines, routes, and dates present in the JSON below.\n"
        "- NEVER invent, extrapolate, or modify any price, baggage fee, flight number, or schedule.\n"
        "- Write 1–2 crisp plain-English sentences per field explaining why the locked winner stands out and what to watch.\n\n"
        "Return ONLY valid JSON with these exact 3 keys:\n"
        '{"best_overall_summary": "...", "cheapest_viable_summary": "...", "what_to_watch": "..."}\n\n'
        f"DATA:\n{json.dumps(payload, indent=2)}"
    )

    def _call() -> tuple[str, Literal["gemini-3.8-flash", "gemini-3.5-flash-lite"]]:
        client = genai.Client(
            api_key=api_key.strip(),
            http_options=types.HttpOptions(
                timeout=20_000,
                retry_options=types.HttpRetryOptions(attempts=1),
            ),
        )
        try:
            interaction = client.interactions.create(
                model=GEMINI_MODEL,
                input=prompt,
                store=False,
                generation_config={"thinking_level": "low"},
                timeout=18.0,
            )
            return (interaction.output_text or "").strip(), "gemini-3.8-flash"
        except Exception as exc:  # noqa: BLE001
            if not _is_transient_slow_error(exc):
                raise
            interaction = client.interactions.create(
                model=GEMINI_FAST_FALLBACK_MODEL,
                input=prompt,
                store=False,
                timeout=15.0,
            )
            return (interaction.output_text or "").strip(), "gemini-3.5-flash-lite"

    try:
        raw, used_model = await asyncio.wait_for(asyncio.to_thread(_call), timeout=38.0)
        match = re.search(r"\{.*\}", raw, re.DOTALL)
        if not match:
            return fallback
        parsed = json.loads(match.group(0))
        # Deterministic optimizer strictly owns option selection & safety guardrails;
        # Gemini only provides plain-English explanations of the locked winners.
        return Recommendations(
            best_overall_option_id=fallback.best_overall_option_id,
            best_overall_summary=str(parsed.get("best_overall_summary") or fallback.best_overall_summary),
            cheapest_viable_option_id=fallback.cheapest_viable_option_id,
            cheapest_viable_summary=str(parsed.get("cheapest_viable_summary") or fallback.cheapest_viable_summary),
            what_to_watch=str(parsed.get("what_to_watch") or fallback.what_to_watch),
            generated_by=used_model,
        )
    except Exception:  # noqa: BLE001
        return fallback
