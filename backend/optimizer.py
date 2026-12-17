"""Core 5-step Flight-Booking & Deal-Optimization orchestrator."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta
import uuid
from typing import Any, Awaitable, Callable

from fli.models import MaxStops, SortBy

from backend.ai_auditor import generate_ai_recommendations
from backend.airports import get_airport_info, resolve_airport
from backend.baggage import audit_baggage, convert_from_aed, get_airline_booking_url, get_carrier_extras
from backend.duffel_client import (
    fetch_duffel_baggage_quotes,
    is_duffel_sandbox_token,
    match_and_apply_duffel_baggage,
)
from backend.forecaster import build_live_price_forecast
from backend.google_flights_client import (
    GoogleFlightsClient,
    build_google_flights_url,
    utc_now_iso,
)
from backend.models import (
    AppSettings,
    DateShiftPoint,
    FlightLegOut,
    FlightOption,
    NearbyAirportConfig,
    NearbyAirportSummary,
    PriceForecastOut,
    PriceSnapshot,
    Recommendations,
    SearchHistoryEntry,
    SearchRequest,
    SearchResponse,
    SplitTicketSummary,
    TrueCostBreakdown,
)
from backend.risk import assess_transfer_risk, enrich_true_cost_confidence
from backend.scoring import score_flight_options
from backend.storage import append_history, append_price_snapshot, make_route_key

ProgressCallback = Callable[[str, str], Awaitable[None]]


def _parse_date(date_str: str) -> datetime:
    return datetime.strptime(date_str, "%Y-%m-%d")


def _format_duration(minutes: int) -> str:
    if minutes <= 0:
        return "Verify"
    h, m = divmod(minutes, 60)
    return f"{h}h {m:02d}m"


def _format_multi_route_label(segment_legs: list[list[FlightLegOut]], fallback_origin: str, fallback_dest: str) -> str:
    if len(segment_legs) < 2:
        return f"{fallback_origin} → {fallback_dest}"
    pairs: list[tuple[str, str]] = []
    for seg in segment_legs:
        if not seg:
            continue
        pairs.append((seg[0].departure_airport.upper(), seg[-1].arrival_airport.upper()))
    if not pairs:
        return f"{fallback_origin} → {fallback_dest}"
    if all(pairs[i][1] == pairs[i + 1][0] for i in range(len(pairs) - 1)):
        return " → ".join([pairs[0][0]] + [d for _, d in pairs])
    return " · ".join(f"{o}→{d}" for o, d in pairs)


def _build_option_from_raw(
    raw: dict[str, Any],
    *,
    angle_tag: str,
    origin_airport: str,
    destination_airport: str,
    departure_date: str,
    return_date: str | None,
    request: SearchRequest,
    settings: AppSettings,
    fetched_at: str,
    ground_transfer_aed: float = 0.0,
    ground_transfer_min: int = 0,
    is_split_ticket: bool = False,
    split_mixed_carrier: bool = False,
) -> FlightOption:
    segments_raw: list[dict[str, Any]] | None = raw.get("segments")
    if segments_raw:
        segment_legs: list[list[FlightLegOut]] = [s["legs"] for s in segments_raw]
        out_data = segments_raw[0]
        ret_data = segments_raw[1] if len(segments_raw) == 2 else None
        out_legs = segment_legs[0]
        ret_legs = segment_legs[1] if len(segment_legs) == 2 else []
    else:
        out_data = raw["outbound"]
        ret_data = raw.get("return")
        out_legs = out_data["legs"]
        ret_legs = ret_data["legs"] if ret_data else []
        segment_legs = [out_legs, ret_legs] if ret_legs else [out_legs]

    all_legs = [l for seg in segment_legs for l in seg]
    airline_codes = list(dict.fromkeys(l.airline_code for l in all_legs if l.airline_code))
    airlines = list(dict.fromkeys(l.airline_name for l in all_legs if l.airline_name))

    if is_split_ticket and len(segment_legs) >= 2 and (request.trip_type == "multi-city" or len(segment_legs) >= 3):
        seg_audits = [
            audit_baggage(
                airline_codes=list(dict.fromkeys(l.airline_code for l in seg if l.airline_code)),
                required_kg=request.baggage_kg,
                is_round_trip=False,
                adults=request.adults,
                currency=request.currency,
                custom_fees_aed=settings.custom_bag_fees_aed,
                is_split_ticket=False,
                conservative_basic_buffer=settings.defaults.conservative_basic_bag_buffer,
                include_estimated_fees=settings.defaults.include_estimated_bag_fees,
            )
            for seg in segment_legs
        ]
        total_fee = round(sum(float(a["estimated_bag_fee"]) for a in seg_audits), 2)
        carry_vals = [a["included_carryon_kg"] for a in seg_audits if a["included_carryon_kg"] is not None]
        checked_vals = [a["included_checked_kg"] for a in seg_audits if a["included_checked_kg"] is not None]
        min_carry = min(carry_vals) if carry_vals else None
        min_check = min(checked_vals) if checked_vals else None
        meets_req = max(min_carry or 0, min_check or 0) >= request.baggage_kg
        bag_audit = {
            "estimated_bag_fee": total_fee,
            "bag_fee_note": (
                f"Combined est. 20kg add-on across {len(segment_legs)} separate tickets (~{total_fee:.0f} {request.currency.upper()})."
                if total_fee > 0
                else (
                    f"Included across {len(segment_legs)} separate tickets (verify each ticket's fare family)."
                    if meets_req
                    else f"Bag fees not estimated across {len(segment_legs)} separate tickets — verify {request.baggage_kg}kg allowance on airline checkout."
                )
            ),
            "included_carryon_kg": min_carry,
            "included_checked_kg": min_check,
            "is_underseat_only": any(bool(a["is_underseat_only"]) for a in seg_audits),
            "baggage_url": next((a.get("baggage_url") for a in seg_audits if a.get("baggage_url")), None),
            "caveats": [c for a in seg_audits for c in a["caveats"]][:3],
        }
    else:
        bag_audit = audit_baggage(
            airline_codes=airline_codes,
            required_kg=request.baggage_kg,
            is_round_trip=(request.trip_type == "round-trip"),
            adults=request.adults,
            currency=request.currency,
            custom_fees_aed=settings.custom_bag_fees_aed,
            is_split_ticket=is_split_ticket,
            conservative_basic_buffer=settings.defaults.conservative_basic_bag_buffer,
            include_estimated_fees=settings.defaults.include_estimated_bag_fees,
        )

    base_fare = round(float(raw["price"]), 2)
    base_curr = str(raw.get("currency") or request.currency).upper()
    ground_cost = round(convert_from_aed(ground_transfer_aed, base_curr), 2) if ground_transfer_aed > 0 else 0.0
    est_bag = round(float(bag_audit["estimated_bag_fee"]), 2)
    true_total = round(base_fare + est_bag + ground_cost, 2)

    caveats: list[str] = list(bag_audit["caveats"])
    badges: list[str] = []

    if raw["total_stops"] == 0:
        badges.append("Nonstop")
    else:
        badges.append(f"{raw['total_stops']} Stop{'s' if raw['total_stops'] > 1 else ''}")

    is_self_transfer = bool(raw.get("is_self_transfer")) or split_mixed_carrier
    if is_self_transfer:
        badges.append("Unprotected Self-Transfer")
        caveats.insert(
            0,
            "WARNING: Separate unprotected self-transfer tickets — missed connections are not protected.",
        )

    if bag_audit["is_underseat_only"]:
        badges.append("Under-Seat Only Base")

    if ground_cost > 0:
        caveats.append(
            f"Alternate airport {origin_airport}: +{ground_cost:.0f} {base_curr} RT ground transfer (~{ground_transfer_min} min each way)."
        )

    max_layover_hours = float(settings.defaults.max_layover_hours)
    max_layover_min = max(60.0, max_layover_hours * 60.0)
    all_legs = [*out_legs, *ret_legs]
    if any(l.layover_after_minutes is not None or l.is_overnight_layover for l in all_legs):
        has_long_layover = any(
            l.is_overnight_layover
            or (l.layover_after_minutes is not None and l.layover_after_minutes > max_layover_min)
            for l in all_legs
        )
    else:
        has_long_layover = bool(raw.get("has_long_layover"))
    if has_long_layover:
        caveats.append(f"Includes layover >{max_layover_hours:g}h or overnight airport wait.")

    transfer_risk = assess_transfer_risk(
        outbound_legs=out_legs,
        return_legs=ret_legs,
        segment_legs=segment_legs,
        is_self_transfer=is_self_transfer,
        angle_tag=angle_tag,
        required_bag_kg=request.baggage_kg,
        max_layover_hours=max_layover_hours,
    )

    # Scoring: lower is better
    score = true_total
    if raw["total_stops"] > 0 and settings.defaults.prioritize_nonstop:
        score += 120.0 * raw["total_stops"]
    if is_self_transfer:
        score += 220.0
    if transfer_risk.requires_airport_change:
        score += 320.0
    if transfer_risk.has_tight_connection:
        score += 150.0
    if has_long_layover:
        score += 350.0
    if raw["total_duration"] > 0:
        score += raw["total_duration"] * 0.12

    out_fn = "-".join(l.flight_number.replace(" ", "") for l in out_legs[:2]) or "OUT"
    ret_fn = "-".join(l.flight_number.replace(" ", "") for l in ret_legs[:2]) or "RET"
    opt_id = f"{origin_airport}-{destination_airport}-{departure_date}-{out_fn}-{ret_fn}-{angle_tag[:3].upper()}-{uuid.uuid4().hex[:5]}"

    if segments_raw:
        co2_vals = [s.get("co2_emissions_g") for s in segments_raw if s.get("co2_emissions_g") is not None]
        total_co2 = sum(co2_vals) if co2_vals else raw.get("co2_emissions_g")
    else:
        out_co2 = out_data.get("co2_emissions_g")
        ret_co2 = ret_data.get("co2_emissions_g") if ret_data else None
        total_co2 = (
            (out_co2 or 0) + (ret_co2 or 0)
            if (out_co2 is not None or ret_co2 is not None)
            else raw.get("co2_emissions_g")
        )

    route_label = (
        _format_multi_route_label(segment_legs, origin_airport, destination_airport)
        if request.trip_type == "multi-city"
        else (
            f"{origin_airport} → {destination_airport}"
            if request.trip_type == "one-way"
            else f"{origin_airport} ↔ {destination_airport}"
        )
    )

    extras = get_carrier_extras(airline_codes)
    custom_codes = {k.strip().upper() for k in (settings.custom_bag_fees_aed or {}).keys()}
    has_custom_override = any(c.strip().upper() in custom_codes for c in airline_codes)
    raw_tc = TrueCostBreakdown(
        base_fare=base_fare,
        base_fare_currency=base_curr,
        base_fare_verified_live=True,
        estimated_bag_fee=est_bag,
        bag_fee_note=bag_audit["bag_fee_note"],
        bag_included_carryon_kg=bag_audit["included_carryon_kg"],
        bag_included_checked_kg=bag_audit["included_checked_kg"],
        is_underseat_only=bag_audit["is_underseat_only"],
        estimated_seat_fee=0.0,
        ground_transfer_cost=ground_cost,
        ground_transfer_minutes_each_way=ground_transfer_min,
        estimated_true_total=true_total,
    )
    enriched_tc = enrich_true_cost_confidence(
        raw_tc,
        required_bag_kg=request.baggage_kg,
        extras=extras,
        origin_airport=origin_airport,
        requested_origin=request.origin,
        has_custom_bag_override=has_custom_override,
    )

    return FlightOption(
        id=opt_id,
        angle_tag=angle_tag,
        route_label=route_label,
        origin_airport=origin_airport,
        destination_airport=destination_airport,
        departure_date=departure_date,
        return_date=return_date,
        outbound_legs=out_legs,
        return_legs=ret_legs,
        segment_legs=segment_legs,
        total_stops=int(raw["total_stops"]),
        total_duration_minutes=int(raw["total_duration"]),
        airlines=airlines or ["Verify Carrier"],
        airline_codes=airline_codes,
        booking_source=str(raw.get("source") or "Google Flights (Live)"),
        fetched_at=fetched_at,
        google_flights_url=build_google_flights_url(
            origin=origin_airport,
            destination=destination_airport,
            departure_date=departure_date,
            return_date=return_date,
            currency=base_curr,
            cabin=request.cabin,
            adults=request.adults,
            outbound_legs=out_legs,
            return_legs=ret_legs,
            segment_legs=segment_legs if request.trip_type == "multi-city" else None,
        ),
        airline_booking_url=get_airline_booking_url(airline_codes),
        airline_baggage_url=bag_audit.get("baggage_url"),
        is_self_transfer=is_self_transfer,
        has_long_or_overnight_layover=has_long_layover,
        co2_emissions_g=total_co2,
        co2_emissions_delta_pct=raw.get("co2_emissions_delta_pct") or out_data.get("co2_emissions_delta_pct"),
        emissions_tag=raw.get("emissions_tag") or out_data.get("emissions_tag"),
        extras=extras,
        true_cost=enriched_tc,
        transfer_risk=transfer_risk,
        caveats=caveats,
        badges=badges,
        score=round(score, 2),
    )


def apply_long_layover_guardrail(
    options: list[FlightOption],
    savings_threshold_pct: float = 30.0,
) -> tuple[list[FlightOption], int]:
    """Filter out >5h/overnight layovers unless they save >30% vs the cheapest compliant option."""
    compliant = [o for o in options if not o.has_long_or_overnight_layover]
    long_layover = [o for o in options if o.has_long_or_overnight_layover]

    if not long_layover:
        return options, 0

    if not compliant:
        # Only long-layover options exist; keep them with clear warning
        return long_layover, 0

    best_compliant_total = min(o.true_cost.estimated_true_total for o in compliant)
    kept: list[FlightOption] = list(compliant)
    suppressed = 0
    for opt in long_layover:
        if best_compliant_total <= 0:
            suppressed += 1
            continue
        savings_pct = ((best_compliant_total - opt.true_cost.estimated_true_total) / best_compliant_total) * 100.0
        if savings_pct > savings_threshold_pct:
            opt.layover_savings_pct = round(savings_pct, 1)
            opt.badges.append(f">5h Layover (Saves {opt.layover_savings_pct:.0f}%)")
            kept.append(opt)
        else:
            suppressed += 1

    return kept, suppressed


def deduplicate_and_select_finalists(
    options: list[FlightOption],
    max_finalists: int = 5,
) -> tuple[list[FlightOption], list[FlightOption]]:
    """Deduplicate identical flight numbers/dates and select top 4–5 diverse finalists."""
    seen: dict[str, FlightOption] = {}
    for opt in sorted(options, key=lambda o: (o.score, o.true_cost.estimated_true_total)):
        out_sig = ",".join(l.flight_number for l in opt.outbound_legs)
        ret_sig = ",".join(l.flight_number for l in opt.return_legs)
        key = f"{opt.origin_airport}|{opt.destination_airport}|{opt.departure_date}|{opt.return_date}|{out_sig}|{ret_sig}"
        if key not in seen:
            seen[key] = opt
        elif opt.true_cost.estimated_true_total < seen[key].true_cost.estimated_true_total:
            seen[key] = opt

    all_sorted = sorted(seen.values(), key=lambda o: (o.score, o.true_cost.estimated_true_total))

    # Pick diverse finalists: start with best overall, then ensure representation of winning angles
    # while avoiding repetitive identical (airline, price, stops) cards in the top 5.
    finalists: list[FlightOption] = []
    used_ids: set[str] = set()
    used_groups: set[tuple[str, str, str, int, int]] = set()

    def _group_key(o: FlightOption) -> tuple[str, str, str, int, int]:
        return (
            o.origin_airport,
            o.destination_airport,
            ",".join(sorted(o.airline_codes)),
            int(round(o.true_cost.estimated_true_total)),
            int(o.total_stops),
        )

    def _add(o: FlightOption, *, allow_duplicate_group: bool = False) -> None:
        if o.id in used_ids or len(finalists) >= max_finalists:
            return
        gk = _group_key(o)
        if not allow_duplicate_group and gk in used_groups:
            return
        finalists.append(o)
        used_ids.add(o.id)
        used_groups.add(gk)

    # 1. Best exact-date nonstop if available
    exact_nonstop = [o for o in all_sorted if o.angle_tag == "Exact Dates" and o.total_stops == 0]
    if exact_nonstop:
        _add(exact_nonstop[0])

    # 2. Cheapest true total overall
    by_cheapest = sorted(all_sorted, key=lambda o: o.true_cost.estimated_true_total)
    if by_cheapest:
        _add(by_cheapest[0])

    # 3. Best from each distinct angle if competitive
    for angle in ["±3d Midweek Shift", "Nearby Airport", "Split 2× One-Way", "Exact Dates"]:
        candidates = [o for o in all_sorted if o.angle_tag == angle]
        for cand in candidates:
            before = len(finalists)
            _add(cand)
            if len(finalists) > before:
                break

    # 4. Fill remaining slots with distinct (airline, price, stops) options first
    for o in all_sorted:
        if len(finalists) >= max_finalists:
            break
        _add(o)

    # 5. If fewer than 3 distinct groups exist, allow remaining flights so the list isn't artificially empty
    if len(finalists) < min(3, len(all_sorted)):
        for o in all_sorted:
            if len(finalists) >= max_finalists:
                break
            _add(o, allow_duplicate_group=True)

    # Guardrail: never crown a high-risk (unprotected/airport-change) itinerary #1 Best pick
    # when a protected lower-risk finalist is available.
    has_safer = any(o.transfer_risk.level != "high" for o in finalists)
    finalists.sort(
        key=lambda o: (
            1 if (has_safer and o.transfer_risk.level == "high") else 0,
            o.score,
            o.true_cost.estimated_true_total,
        )
    )
    for idx, opt in enumerate(finalists, start=1):
        opt.rank = idx
    for idx, opt in enumerate(all_sorted, start=1):
        if opt.rank == 0:
            opt.rank = idx

    return finalists, all_sorted


async def _enrich_options_with_platform_prices(
    *,
    top_options: list[FlightOption],
    all_sorted: list[FlightOption],
    client: Any,
    request: SearchRequest,
    settings: AppSettings | None = None,
    emit: ProgressCallback | None = None,
) -> None:
    """Query live multi-platform fares for top candidates and promote strictly lower verified fares."""
    if not hasattr(client, "fetch_booking_options") or not all_sorted:
        return

    candidates: list[FlightOption] = []
    seen_ids: set[str] = set()

    def _consider(opt: FlightOption) -> None:
        if len(candidates) >= 6 or opt.id in seen_ids:
            return
        if opt.is_self_transfer or opt.angle_tag == "Split 2× One-Way":
            return
        if not opt.outbound_legs:
            return
        seen_ids.add(opt.id)
        candidates.append(opt)

    for opt in top_options:
        _consider(opt)
    for opt in sorted(all_sorted, key=lambda o: o.true_cost.estimated_true_total):
        _consider(opt)

    if not candidates:
        return

    if emit is not None:
        await emit("platforms", "Comparing live prices across airlines & booking platforms...")

    async def _fetch_one(opt: FlightOption):
        extra_kwargs = (
            {"segment_legs": opt.segment_legs}
            if len(opt.segment_legs) > 2
            else {}
        )
        return await client.fetch_booking_options(
            origin_airport=opt.origin_airport,
            destination_airport=opt.destination_airport,
            departure_date=opt.departure_date,
            return_date=opt.return_date,
            adults=request.adults,
            cabin=request.cabin,
            currency=opt.true_cost.base_fare_currency or request.currency,
            outbound_legs=opt.outbound_legs,
            return_legs=opt.return_legs,
            **extra_kwargs,
        )

    results = await asyncio.gather(*[_fetch_one(c) for c in candidates], return_exceptions=True)

    for opt, prices in zip(candidates, results):
        if isinstance(prices, Exception) or not isinstance(prices, list) or not prices:
            continue
        opt.platform_prices = prices
        opt.platform_prices_loaded = True
        cheapest = prices[0]
        opt.cheapest_platform = cheapest.vendor_name

        if cheapest.price < opt.true_cost.base_fare:
            opt.true_cost.base_fare = round(cheapest.price, 2)
            opt.true_cost.estimated_true_total = round(
                opt.true_cost.base_fare
                + opt.true_cost.estimated_bag_fee
                + opt.true_cost.estimated_seat_fee
                + opt.true_cost.ground_transfer_cost,
                2,
            )
            opt.true_cost = enrich_true_cost_confidence(
                opt.true_cost,
                required_bag_kg=request.baggage_kg,
                extras=opt.extras,
                origin_airport=opt.origin_airport,
                requested_origin=request.origin,
            )
            channel = "Airline Direct" if cheapest.is_airline_direct else "Online Platform"
            opt.booking_source = f"{cheapest.vendor_name} ({channel} · Live)"
        elif len(prices) > 1:
            opt.booking_source = f"{cheapest.vendor_name} + {len(prices) - 1} platforms (Live)"

    score_flight_options(
        all_sorted,
        weights=settings.defaults.scoring_weights if settings else None,
        prioritize_nonstop=settings.defaults.prioritize_nonstop if settings else True,
        adults=request.adults,
        required_kg=request.baggage_kg,
    )
    has_safer = any(o.transfer_risk.level != "high" for o in top_options)
    top_options.sort(
        key=lambda o: (
            1 if (has_safer and o.transfer_risk.level == "high") else 0,
            o.score,
            o.true_cost.estimated_true_total,
        )
    )
    all_sorted.sort(key=lambda o: (o.score, o.true_cost.estimated_true_total))
    for idx, opt in enumerate(top_options, start=1):
        opt.rank = idx


def build_deterministic_recommendations(
    top_options: list[FlightOption],
    date_shifts: list[DateShiftPoint],
    nearby_comparison: list[NearbyAirportSummary],
    suppressed_long_layover_count: int,
    request: SearchRequest,
) -> Recommendations:
    if not top_options:
        return Recommendations(
            best_overall_option_id=None,
            best_overall_summary="No verified live flights matched your constraints.",
            cheapest_viable_option_id=None,
            cheapest_viable_summary="Try enabling 1-stop layovers or expanding nearby airports/dates.",
            what_to_watch="Verify route seasonality or airport codes directly on Google Flights.",
            generated_by="deterministic",
        )

    best_overall = top_options[0]
    viable = [o for o in top_options if not o.is_self_transfer and not o.has_long_or_overnight_layover] or top_options
    cheapest_viable = min(viable, key=lambda o: o.true_cost.estimated_true_total)

    curr = best_overall.true_cost.base_fare_currency
    best_summary = (
        f"Option {best_overall.rank} ({', '.join(best_overall.airlines)} · {best_overall.route_label} on {best_overall.departure_date}) "
        f"at {best_overall.true_cost.estimated_true_total:,.0f} {curr} est. true total "
        f"(base {best_overall.true_cost.base_fare:,.0f} {curr}, {_format_duration(best_overall.total_duration_minutes)}, "
        f"{'nonstop' if best_overall.total_stops == 0 else f'{best_overall.total_stops}-stop'})."
    )

    cheap_summary = (
        f"Option {cheapest_viable.rank} ({', '.join(cheapest_viable.airlines)} · {cheapest_viable.angle_tag}) "
        f"is the lowest door-to-door viable pick at {cheapest_viable.true_cost.estimated_true_total:,.0f} {curr} est. true total."
    )

    watch_parts: list[str] = []
    exact_shift = next((d for d in date_shifts if d.is_exact_date and d.base_fare is not None), None)
    best_shift = min(
        (d for d in date_shifts if d.base_fare is not None),
        key=lambda d: d.base_fare or float("inf"),
        default=None,
    )
    if exact_shift and best_shift and best_shift.departure_date != exact_shift.departure_date and best_shift.base_fare:
        diff = (exact_shift.base_fare or 0) - best_shift.base_fare
        if diff > 20:
            watch_parts.append(
                f"Shifting to {best_shift.departure_date} ({best_shift.day_of_week}) drops the live base fare by {diff:,.0f} {curr}."
            )

    if any(o.true_cost.estimated_bag_fee > 0 or o.true_cost.is_underseat_only for o in top_options):
        watch_parts.append(
            f"Confirm {request.baggage_kg}kg cabin/checked allowance directly on the airline checkout page before paying."
        )
    if suppressed_long_layover_count > 0:
        watch_parts.append(
            f"{suppressed_long_layover_count} long/overnight layover fare(s) (>5h) were filtered out because they did not save >30%."
        )
    if not watch_parts:
        watch_parts.append("Verify final fare rules and seat selection charges on the carrier's direct website before booking.")

    return Recommendations(
        best_overall_option_id=best_overall.id,
        best_overall_summary=best_summary,
        cheapest_viable_option_id=cheapest_viable.id,
        cheapest_viable_summary=cheap_summary,
        what_to_watch=" ".join(watch_parts),
        generated_by="deterministic",
    )


async def _collect_standard_route_options(
    *,
    origin: str,
    destination: str,
    dep_dt: datetime,
    trip_days: int | None,
    request: SearchRequest,
    settings: AppSettings,
    client: Any,
    max_stops: MaxStops,
    selected_airlines: list[str],
    airlines_arg: list[str] | None,
    fetched_at: str,
    warnings: list[str],
    emit: ProgressCallback,
) -> tuple[
    list[FlightOption],
    list[DateShiftPoint],
    list[NearbyAirportSummary],
    SplitTicketSummary | None,
]:
    nearby_map: dict[str, NearbyAirportConfig] = {
        a.code.upper(): a for a in settings.defaults.nearby_origin_airports
    }
    raw_primary_rt = nearby_map[origin].ground_transfer_rt_aed if origin in nearby_map else 0.0
    primary_ground_aed = (
        raw_primary_rt if request.trip_type == "round-trip" else round(raw_primary_rt / 2.0, 2)
    )
    primary_ground_min = nearby_map[origin].transfer_minutes_each_way if origin in nearby_map else 0

    all_raw_options: list[FlightOption] = []

    await emit("exact", f"Searching live {origin} → {destination} flights on {request.departure_date}...")
    exact_raw, exact_warn = await client.search_flights(
        origin=origin,
        destination=destination,
        departure_date=request.departure_date,
        return_date=request.return_date if request.trip_type == "round-trip" else None,
        adults=request.adults,
        cabin=request.cabin,
        currency=request.currency,
        max_stops=max_stops,
        top_n=10,
        sort_by=SortBy.BEST,
        airlines=airlines_arg,
    )
    if exact_warn:
        warnings.append(exact_warn)

    for raw in exact_raw:
        all_raw_options.append(
            _build_option_from_raw(
                raw,
                angle_tag="Exact Dates",
                origin_airport=origin,
                destination_airport=destination,
                departure_date=request.departure_date,
                return_date=request.return_date if request.trip_type == "round-trip" else None,
                request=request,
                settings=settings,
                fetched_at=fetched_at,
                ground_transfer_aed=primary_ground_aed,
                ground_transfer_min=primary_ground_min,
            )
        )

    if not exact_raw and not request.include_layovers:
        airline_note = f" for {', '.join(selected_airlines)}" if selected_airlines else ""
        warnings.append(
            f"No nonstop flights found for {origin} → {destination} on {request.departure_date}{airline_note}. "
            "Enable 'Include 1-stop layovers' or clear the airline filter to view more options."
        )
    elif not exact_raw and selected_airlines:
        warnings.append(
            f"No flights found on {origin} → {destination} ({request.departure_date}) matching airline filter {', '.join(selected_airlines)}."
        )

    async def _angle_date_shifts() -> tuple[list[DateShiftPoint], list[FlightOption]]:
        if not request.scan_date_shifts:
            return [], []
        await emit("dates", "Scanning ±3-day midweek date shifts...")
        from_dt = dep_dt - timedelta(days=3)
        to_dt = dep_dt + timedelta(days=3)
        today_floor = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)
        if from_dt < today_floor:
            from_dt = today_floor

        raw_dates, d_warn = await client.search_dates(
            origin=origin,
            destination=destination,
            from_date=from_dt.strftime("%Y-%m-%d"),
            to_date=to_dt.strftime("%Y-%m-%d"),
            trip_duration_days=trip_days,
            adults=request.adults,
            cabin=request.cabin,
            currency=request.currency,
            max_stops=max_stops,
            airlines=airlines_arg,
        )
        if d_warn:
            warnings.append(d_warn)

        exact_base = min((o.true_cost.base_fare for o in all_raw_options), default=None)
        points: list[DateShiftPoint] = []
        for row in raw_dates:
            dt_obj = _parse_date(row["departure_date"])
            dow = dt_obj.strftime("%a")
            is_midweek = dt_obj.weekday() in (1, 2, 3)
            is_exact = row["departure_date"] == request.departure_date
            price = row["price"]
            savings = (exact_base - price) if (exact_base is not None and price is not None) else None
            points.append(
                DateShiftPoint(
                    departure_date=row["departure_date"],
                    return_date=row.get("return_date"),
                    day_of_week=dow,
                    is_midweek=is_midweek,
                    base_fare=price,
                    currency=row["currency"],
                    is_exact_date=is_exact,
                    savings_vs_exact=round(savings, 2) if savings is not None else None,
                )
            )

        shifted_options: list[FlightOption] = []
        cheaper_shifts = [
            p
            for p in points
            if not p.is_exact_date and p.base_fare is not None and (exact_base is None or p.base_fare < exact_base)
        ]
        if cheaper_shifts:
            best_p = min(cheaper_shifts, key=lambda p: p.base_fare or float("inf"))
            shift_raw, _ = await client.search_flights(
                origin=origin,
                destination=destination,
                departure_date=best_p.departure_date,
                return_date=best_p.return_date if request.trip_type == "round-trip" else None,
                adults=request.adults,
                cabin=request.cabin,
                currency=request.currency,
                max_stops=max_stops,
                top_n=4,
                sort_by=SortBy.CHEAPEST,
                airlines=airlines_arg,
            )
            for raw in shift_raw[:2]:
                shifted_options.append(
                    _build_option_from_raw(
                        raw,
                        angle_tag="±3d Midweek Shift",
                        origin_airport=origin,
                        destination_airport=destination,
                        departure_date=best_p.departure_date,
                        return_date=best_p.return_date if request.trip_type == "round-trip" else None,
                        request=request,
                        settings=settings,
                        fetched_at=fetched_at,
                        ground_transfer_aed=primary_ground_aed,
                        ground_transfer_min=primary_ground_min,
                    )
                )
        return points, shifted_options

    async def _angle_nearby_airports() -> tuple[list[NearbyAirportSummary], list[FlightOption]]:
        summaries: list[NearbyAirportSummary] = []
        nearby_options: list[FlightOption] = []

        primary_info = get_airport_info(origin)
        primary_opts = [o for o in all_raw_options if o.origin_airport == origin]
        summaries.append(
            NearbyAirportSummary(
                airport_code=origin,
                airport_name=primary_info.name if primary_info else origin,
                cheapest_base_fare=min((o.true_cost.base_fare for o in primary_opts), default=None),
                ground_transfer_rt=convert_from_aed(primary_ground_aed, request.currency),
                transfer_minutes_each_way=primary_ground_min,
                est_true_total=min((o.true_cost.estimated_true_total for o in primary_opts), default=None),
                nonstop_count=sum(1 for o in primary_opts if o.total_stops == 0),
                status="Primary origin" if primary_opts else "No matching flights",
            )
        )

        if not request.scan_nearby_airports:
            return summaries, nearby_options

        target_codes = request.nearby_origins
        if target_codes is None:
            target_codes = [
                a.code.upper()
                for a in settings.defaults.nearby_origin_airports
                if a.enabled_by_default and a.code.upper() != origin
            ]
        else:
            target_codes = [c.upper() for c in target_codes if c.upper() != origin]

        if not target_codes:
            return summaries, nearby_options

        await emit("nearby", f"Checking nearby airports ({', '.join(target_codes)}) with transfer costs...")

        async def _query_alt(alt_code: str) -> tuple[NearbyAirportSummary, list[FlightOption]]:
            cfg = nearby_map.get(alt_code)
            info = get_airport_info(alt_code)
            alt_name = cfg.name if cfg else (info.name if info else alt_code)
            g_aed = cfg.ground_transfer_rt_aed if cfg else 150.0
            g_min = cfg.transfer_minutes_each_way if cfg else 45
            if request.trip_type == "one-way":
                g_aed = g_aed / 2.0

            alt_raw, _ = await client.search_flights(
                origin=alt_code,
                destination=destination,
                departure_date=request.departure_date,
                return_date=request.return_date if request.trip_type == "round-trip" else None,
                adults=request.adults,
                cabin=request.cabin,
                currency=request.currency,
                max_stops=max_stops,
                top_n=10,
                sort_by=SortBy.CHEAPEST,
                airlines=airlines_arg,
            )
            built = [
                _build_option_from_raw(
                    r,
                    angle_tag="Nearby Airport",
                    origin_airport=alt_code,
                    destination_airport=destination,
                    departure_date=request.departure_date,
                    return_date=request.return_date if request.trip_type == "round-trip" else None,
                    request=request,
                    settings=settings,
                    fetched_at=fetched_at,
                    ground_transfer_aed=g_aed,
                    ground_transfer_min=g_min,
                )
                for r in alt_raw
            ]
            summary = NearbyAirportSummary(
                airport_code=alt_code,
                airport_name=alt_name,
                cheapest_base_fare=min((o.true_cost.base_fare for o in built), default=None),
                ground_transfer_rt=convert_from_aed(g_aed, request.currency),
                transfer_minutes_each_way=g_min,
                est_true_total=min((o.true_cost.estimated_true_total for o in built), default=None),
                nonstop_count=sum(1 for o in built if o.total_stops == 0),
                status="Live" if built else "No matching flights",
            )
            return summary, built

        alt_results = await asyncio.gather(*[_query_alt(c) for c in target_codes])
        for summ, opts in alt_results:
            summaries.append(summ)
            nearby_options.extend(opts)

        return summaries, nearby_options

    async def _angle_split_oneways() -> tuple[SplitTicketSummary | None, list[FlightOption]]:
        if request.trip_type != "round-trip" or not request.scan_split_oneways or not request.return_date:
            return None, []
        await emit("split", "Comparing round-trip vs. split 2× one-way tickets...")

        out_task = client.search_flights(
            origin=origin,
            destination=destination,
            departure_date=request.departure_date,
            return_date=None,
            adults=request.adults,
            cabin=request.cabin,
            currency=request.currency,
            max_stops=max_stops,
            top_n=4,
            sort_by=SortBy.CHEAPEST,
            airlines=airlines_arg,
        )
        ret_task = client.search_flights(
            origin=destination,
            destination=origin,
            departure_date=request.return_date,
            return_date=None,
            adults=request.adults,
            cabin=request.cabin,
            currency=request.currency,
            max_stops=max_stops,
            top_n=4,
            sort_by=SortBy.CHEAPEST,
            airlines=airlines_arg,
        )
        (out_raw, _), (ret_raw, _) = await asyncio.gather(out_task, ret_task)

        best_rt_total = min((o.true_cost.estimated_true_total for o in all_raw_options), default=None)
        if not out_raw or not ret_raw:
            return (
                SplitTicketSummary(
                    available=False,
                    best_roundtrip_total=best_rt_total,
                    warning="One-way legs unavailable for split comparison.",
                ),
                [],
            )

        split_options: list[FlightOption] = []
        for o_raw in out_raw[:2]:
            for r_raw in ret_raw[:2]:
                o_codes = {l.airline_code for l in o_raw["outbound"]["legs"]}
                r_codes = {l.airline_code for l in r_raw["outbound"]["legs"]}
                mixed = bool(o_codes and r_codes and o_codes != r_codes)
                combined_raw = {
                    "price": float(o_raw["price"]) + float(r_raw["price"]),
                    "currency": o_raw["currency"],
                    "outbound": o_raw["outbound"],
                    "return": r_raw["outbound"],
                    "total_stops": int(o_raw["total_stops"]) + int(r_raw["total_stops"]),
                    "total_duration": int(o_raw["total_duration"]) + int(r_raw["total_duration"]),
                    "is_self_transfer": mixed,
                    "has_long_layover": bool(o_raw["has_long_layover"]) or bool(r_raw["has_long_layover"]),
                    "source": "Google Flights (2× One-Way Live)",
                }
                split_options.append(
                    _build_option_from_raw(
                        combined_raw,
                        angle_tag="Split 2× One-Way",
                        origin_airport=origin,
                        destination_airport=destination,
                        departure_date=request.departure_date,
                        return_date=request.return_date,
                        request=request,
                        settings=settings,
                        fetched_at=fetched_at,
                        ground_transfer_aed=primary_ground_aed,
                        ground_transfer_min=primary_ground_min,
                        is_split_ticket=True,
                        split_mixed_carrier=mixed,
                    )
                )

        best_split = min(split_options, key=lambda o: o.true_cost.estimated_true_total)
        savings = (
            round(best_rt_total - best_split.true_cost.estimated_true_total, 2)
            if best_rt_total is not None
            else None
        )
        summary = SplitTicketSummary(
            available=True,
            best_roundtrip_total=best_rt_total,
            best_split_total=best_split.true_cost.estimated_true_total,
            savings=savings,
            outbound_airline=best_split.outbound_legs[0].airline_name if best_split.outbound_legs else None,
            return_airline=best_split.return_legs[0].airline_name if best_split.return_legs else None,
            is_mixed_carrier=best_split.is_self_transfer,
            warning=(
                "Mixed carriers on separate tickets — unprotected self-transfer; no airline protection if outbound changes."
                if best_split.is_self_transfer
                else "Two separate one-way tickets on the same carrier — verify separate change/baggage rules."
            ),
        )
        keep_splits = [
            o
            for o in split_options
            if best_rt_total is None or o.true_cost.estimated_true_total <= best_rt_total
        ]
        return summary, keep_splits[:2]

    (date_shifts, shift_opts), (nearby_summary, nearby_opts), (split_summary, split_opts) = await asyncio.gather(
        _angle_date_shifts(),
        _angle_nearby_airports(),
        _angle_split_oneways(),
    )

    return all_raw_options + shift_opts + nearby_opts + split_opts, date_shifts, nearby_summary, split_summary


async def run_optimization(
    request: SearchRequest,
    settings: AppSettings,
    client: GoogleFlightsClient | None = None,
    on_progress: ProgressCallback | None = None,
    record_snapshot: bool = True,
) -> SearchResponse:
    """Execute the complete 5-step flight search & deal-optimization workflow."""
    client = client or GoogleFlightsClient()
    fetched_at = utc_now_iso()
    warnings: list[str] = []

    async def emit(step: str, message: str) -> None:
        if on_progress:
            await on_progress(step, message)

    if not request.include_layovers or settings.defaults.max_stops <= 0:
        max_stops = MaxStops.NON_STOP
    elif settings.defaults.max_stops == 1:
        max_stops = MaxStops.ONE_STOP_OR_FEWER
    elif settings.defaults.max_stops == 2:
        max_stops = MaxStops.TWO_OR_FEWER_STOPS
    else:
        max_stops = MaxStops.ANY
    selected_airlines = list(dict.fromkeys(c.strip().upper() for c in request.airlines if c.strip()))
    airlines_arg = selected_airlines or None

    if request.trip_type == "multi-city":
        if len(request.legs) < 2 or len(request.legs) > 5:
            raise ValueError("Multi-city searches require between 2 and 5 flight legs.")

        norm_legs: list[dict[str, str]] = []
        prev_dt: datetime | None = None
        for idx, leg in enumerate(request.legs, start=1):
            leg_orig = leg.origin.strip().upper()
            leg_dest = leg.destination.strip().upper()
            leg_date = leg.departure_date.strip()
            if resolve_airport(leg_orig) is None:
                raise ValueError(f"Unknown origin airport code '{leg_orig}' in Flight {idx}.")
            if resolve_airport(leg_dest) is None:
                raise ValueError(f"Unknown destination airport code '{leg_dest}' in Flight {idx}.")
            if leg_orig == leg_dest:
                raise ValueError(f"Origin and destination cannot match in Flight {idx} ({leg_orig}).")
            dt = _parse_date(leg_date)
            if prev_dt is not None and dt < prev_dt:
                raise ValueError(f"Flight {idx} date ({leg_date}) must be on or after Flight {idx - 1}.")
            prev_dt = dt
            norm_legs.append({"origin": leg_orig, "destination": leg_dest, "departure_date": leg_date})

        origin = norm_legs[0]["origin"]
        destination = norm_legs[-1]["destination"]
        dep_date_first = norm_legs[0]["departure_date"]
        ret_date_last = norm_legs[-1]["departure_date"]
        route_title = _format_multi_route_label(
            [
                [
                    FlightLegOut(
                        airline_code="",
                        airline_name="",
                        flight_number="",
                        departure_airport=l["origin"],
                        arrival_airport=l["destination"],
                        departure_time=l["departure_date"],
                        arrival_time=l["departure_date"],
                        duration_minutes=0,
                    )
                ]
                for l in norm_legs
            ],
            origin,
            destination,
        )

        combined_options: list[FlightOption] = []
        single_ticket_opts: list[FlightOption] = []

        await emit("exact", f"Searching live multi-city fares ({route_title})...")
        if hasattr(client, "search_multi_city"):
            mc_raw, mc_warn = await client.search_multi_city(
                legs=norm_legs,
                adults=request.adults,
                cabin=request.cabin,
                currency=request.currency,
                max_stops=max_stops,
                top_n=6,
                sort_by=SortBy.BEST,
                airlines=airlines_arg,
            )
            if mc_warn:
                warnings.append(mc_warn)
            for r in mc_raw:
                opt = _build_option_from_raw(
                    r,
                    angle_tag="Multi-City Single Ticket",
                    origin_airport=origin,
                    destination_airport=destination,
                    departure_date=dep_date_first,
                    return_date=ret_date_last,
                    request=request,
                    settings=settings,
                    fetched_at=fetched_at,
                )
                single_ticket_opts.append(opt)
                combined_options.append(opt)

        split_summary: SplitTicketSummary | None = None
        if request.scan_split_oneways:
            await emit("split", f"Checking separate one-way tickets across {len(norm_legs)} legs...")
            leg_searches = await asyncio.gather(
                *[
                    client.search_flights(
                        origin=l["origin"],
                        destination=l["destination"],
                        departure_date=l["departure_date"],
                        return_date=None,
                        adults=request.adults,
                        cabin=request.cabin,
                        currency=request.currency,
                        max_stops=max_stops,
                        top_n=3,
                        sort_by=SortBy.CHEAPEST,
                        airlines=airlines_arg,
                    )
                    for l in norm_legs
                ]
            )
            leg_lists = [res[0] for res in leg_searches]
            if all(leg_lists):
                cheapest_combo = [lst[0] for lst in leg_lists]
                runner_up_combos: list[list[dict[str, Any]]] = [cheapest_combo]
                # Try second-best option on the most expensive leg to surface another combo
                max_leg_idx = max(range(len(leg_lists)), key=lambda i: float(leg_lists[i][0]["price"]))
                if len(leg_lists[max_leg_idx]) > 1:
                    alt_combo = list(cheapest_combo)
                    alt_combo[max_leg_idx] = leg_lists[max_leg_idx][1]
                    runner_up_combos.append(alt_combo)

                stitched_opts: list[FlightOption] = []
                for combo in runner_up_combos:
                    segs = [c["outbound"] for c in combo]
                    carriers = {l.airline_code for seg in segs for l in seg["legs"] if l.airline_code}
                    mixed = len(carriers) > 1
                    stitched_raw = {
                        "price": sum(float(c["price"]) for c in combo),
                        "currency": combo[0]["currency"],
                        "outbound": segs[0],
                        "return": segs[1] if len(segs) == 2 else None,
                        "segments": segs,
                        "total_stops": sum(int(c["total_stops"]) for c in combo),
                        "total_duration": sum(int(c["total_duration"]) for c in combo),
                        "is_self_transfer": True,
                        "has_long_layover": any(bool(c["has_long_layover"]) for c in combo),
                        "source": f"Google Flights ({len(segs)}× One-Way Live)",
                    }
                    stitched_opts.append(
                        _build_option_from_raw(
                            stitched_raw,
                            angle_tag="Multi-City Separate Tickets",
                            origin_airport=origin,
                            destination_airport=destination,
                            departure_date=dep_date_first,
                            return_date=ret_date_last,
                            request=request,
                            settings=settings,
                            fetched_at=fetched_at,
                            is_split_ticket=True,
                            split_mixed_carrier=mixed,
                        )
                    )

                best_single_total = min(
                    (o.true_cost.estimated_true_total for o in single_ticket_opts),
                    default=None,
                )
                best_split = min(stitched_opts, key=lambda o: o.true_cost.estimated_true_total)
                savings = (
                    round(best_single_total - best_split.true_cost.estimated_true_total, 2)
                    if best_single_total is not None
                    else None
                )
                split_summary = SplitTicketSummary(
                    available=True,
                    best_roundtrip_total=best_single_total,
                    best_split_total=best_split.true_cost.estimated_true_total,
                    savings=savings,
                    outbound_airline=best_split.airlines[0] if best_split.airlines else None,
                    return_airline=best_split.airlines[-1] if len(best_split.airlines) > 1 else None,
                    is_mixed_carrier=best_split.is_self_transfer,
                    warning=f"Stitches {len(norm_legs)} separate unprotected one-way tickets; verify baggage per ticket.",
                )
                for s_opt in stitched_opts:
                    if best_single_total is None or s_opt.true_cost.estimated_true_total <= best_single_total:
                        combined_options.append(s_opt)

        date_shifts: list[DateShiftPoint] = []
        nearby_summary: list[NearbyAirportSummary] = []
        price_forecast: PriceForecastOut | None = None
        history_origin = origin
        history_dest = destination
        history_dep = dep_date_first
        history_ret = ret_date_last
    else:
        origin = request.origin.strip().upper()
        destination = request.destination.strip().upper()

        if resolve_airport(origin) is None:
            raise ValueError(f"Unknown origin airport code '{origin}'.")
        if resolve_airport(destination) is None:
            raise ValueError(f"Unknown destination airport code '{destination}'.")
        if origin == destination:
            raise ValueError("Origin and destination cannot be the same airport.")

        dep_dt = _parse_date(request.departure_date)
        trip_days: int | None = None
        if request.trip_type == "round-trip":
            if not request.return_date:
                raise ValueError("Return date is required for round-trip searches.")
            ret_dt = _parse_date(request.return_date)
            if ret_dt < dep_dt:
                raise ValueError("Return date must be on or after departure date.")
            trip_days = max(1, (ret_dt - dep_dt).days)

        (
            combined_options,
            date_shifts,
            nearby_summary,
            split_summary,
        ) = await _collect_standard_route_options(
            origin=origin,
            destination=destination,
            dep_dt=dep_dt,
            trip_days=trip_days,
            request=request,
            settings=settings,
            client=client,
            max_stops=max_stops,
            selected_airlines=selected_airlines,
            airlines_arg=airlines_arg,
            fetched_at=fetched_at,
            warnings=warnings,
            emit=emit,
        )
        price_forecast = None
        history_origin = origin
        history_dest = destination
        history_dep = request.departure_date
        history_ret = request.return_date if request.trip_type == "round-trip" else None

    if selected_airlines:
        selected_set = set(selected_airlines)
        combined_options = [
            o
            for o in combined_options
            if not o.airline_codes or all(c in selected_set for c in o.airline_codes)
        ]

    # --- Step 3: True-Cost Audit & >5h/Overnight Layover Guardrail ---
    await emit("audit", "Running True-Cost Audit (20kg baggage, transfers, layover guardrails)...")
    filtered_options, suppressed_count = apply_long_layover_guardrail(
        combined_options,
        savings_threshold_pct=settings.defaults.overnight_savings_threshold_pct,
    )
    if suppressed_count > 0:
        warnings.append(
            f"Filtered out {suppressed_count} itinerary/itineraries with >{settings.defaults.max_layover_hours:g}h or overnight layovers (savings did not exceed {settings.defaults.overnight_savings_threshold_pct:.0f}%)."
        )

    # --- Step 3b: Optional Duffel Live Checked-Baggage Enrichment ---
    if (
        settings.enable_duffel_baggage
        and settings.duffel_api_token
        and request.trip_type != "multi-city"
        and request.baggage_kg > 0
        and filtered_options
    ):
        await emit("duffel", "Fetching live checked-bag prices via Duffel...")
        try:
            duffel_max_stops = (
                0
                if not request.include_layovers or settings.defaults.max_stops <= 0
                else (settings.defaults.max_stops if settings.defaults.max_stops <= 2 else None)
            )
            duffel_quotes = await fetch_duffel_baggage_quotes(
                token=settings.duffel_api_token,
                origin=history_origin,
                destination=history_dest,
                departure_date=history_dep,
                return_date=history_ret,
                adults=request.adults,
                cabin=request.cabin,
                required_kg=request.baggage_kg,
                target_currency=request.currency,
                max_stops=duffel_max_stops,
            )
            match_and_apply_duffel_baggage(
                filtered_options,
                duffel_quotes,
                required_kg=request.baggage_kg,
                is_sandbox=is_duffel_sandbox_token(settings.duffel_api_token),
            )
        except Exception as exc:
            warnings.append(
                f"Duffel live baggage lookup skipped ({type(exc).__name__}); showing verified Google Flights base fares."
            )

    # --- Step 4: Currency-Independent Normalized Scoring & Top Finalists ---
    score_flight_options(
        filtered_options,
        weights=settings.defaults.scoring_weights,
        prioritize_nonstop=settings.defaults.prioritize_nonstop,
        adults=request.adults,
        required_kg=request.baggage_kg,
    )
    top_options, all_sorted = deduplicate_and_select_finalists(filtered_options, max_finalists=5)

    # --- Step 4b: Multi-Platform Cheapest Price Audit ---
    await _enrich_options_with_platform_prices(
        top_options=top_options,
        all_sorted=all_sorted,
        client=client,
        request=request,
        settings=settings,
        emit=emit,
    )

    best_opt = top_options[0] if top_options else None

    # --- Step 4c: Live Price Context & Optional SerpApi 60-Day Insights ---
    if request.trip_type != "multi-city" and request.scan_date_shifts and best_opt is not None:
        serpapi_key = (
            settings.serpapi_api_key
            if settings.enable_serpapi_insights and settings.serpapi_api_key
            else None
        )
        price_forecast = await build_live_price_forecast(
            client=client,
            request=request,
            best_option=best_opt,
            existing_date_shifts=date_shifts,
            serpapi_api_key=serpapi_key,
            emit=emit,
        )

    # --- Step 5: Recommendations (Deterministic + optional Gemini 3.8 Flash) ---
    await emit("recommend", "Generating recommendations...")
    recommendations = build_deterministic_recommendations(
        top_options=top_options,
        date_shifts=date_shifts,
        nearby_comparison=nearby_summary,
        suppressed_long_layover_count=suppressed_count,
        request=request,
    )

    use_ai = request.use_ai_audit if request.use_ai_audit is not None else settings.enable_ai_audit
    if use_ai and settings.gemini_api_key and top_options:
        await emit("ai", "Refining recommendations with Gemini 3.8 Flash...")
        recommendations = await generate_ai_recommendations(
            api_key=settings.gemini_api_key,
            request=request,
            top_options=top_options,
            date_shifts=date_shifts,
            nearby_comparison=nearby_summary,
            split_comparison=split_summary,
            fallback=recommendations,
        )

    search_id = f"srch_{uuid.uuid4().hex[:10]}"
    response = SearchResponse(
        search_id=search_id,
        request=request,
        fetched_at=fetched_at,
        top_options=top_options,
        all_options=all_sorted,
        suppressed_long_layover_count=suppressed_count,
        date_shifts=date_shifts,
        nearby_comparison=nearby_summary,
        split_comparison=split_summary,
        price_forecast=price_forecast,
        recommendations=recommendations,
        warnings=warnings,
    )

    if best_opt is not None and record_snapshot:
        append_price_snapshot(
            PriceSnapshot(
                id=f"snp_{uuid.uuid4().hex[:10]}",
                route_key=make_route_key(
                    origin=best_opt.origin_airport,
                    destination=best_opt.destination_airport,
                    trip_type=request.trip_type,
                    departure_date=history_dep,
                    return_date=history_ret,
                    cabin=request.cabin,
                    currency=best_opt.true_cost.base_fare_currency or request.currency,
                ),
                origin=best_opt.origin_airport,
                destination=best_opt.destination_airport,
                trip_type=request.trip_type,
                departure_date=history_dep,
                return_date=history_ret,
                cabin=request.cabin,
                currency=(best_opt.true_cost.base_fare_currency or request.currency).upper(),
                adults=request.adults,
                baggage_kg=request.baggage_kg,
                base_fare=best_opt.true_cost.base_fare,
                estimated_true_total=best_opt.true_cost.estimated_true_total,
                airline=", ".join(best_opt.airlines) if best_opt.airlines else None,
                platform=best_opt.cheapest_platform,
                source="search",
                fetched_at=fetched_at,
            )
        )

    append_history(
        SearchHistoryEntry(
            search_id=search_id,
            origin=history_origin,
            destination=history_dest,
            trip_type=request.trip_type,
            departure_date=history_dep,
            return_date=history_ret,
            currency=request.currency,
            adults=request.adults,
            best_base_fare=best_opt.true_cost.base_fare if best_opt else None,
            best_true_total=best_opt.true_cost.estimated_true_total if best_opt else None,
            best_airline=", ".join(best_opt.airlines) if best_opt else None,
            fetched_at=fetched_at,
        )
    )

    return response
