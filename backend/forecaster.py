"""Live + historical price trend forecaster (`buy_now` / `watch` / `wait`).

Zero-fabrication guardrail: all percentiles, averages, and chart series derive
strictly from verified live forward-date queries (`SearchDates`) and observed local
price snapshots in `data/price_history.json`.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timedelta, timezone
from statistics import median
from typing import Any, Awaitable, Callable, Literal

from fli.models import MaxStops

from backend.models import (
    DateShiftPoint,
    FlightOption,
    ForecastCurvePoint,
    HistoricalPricePoint,
    PriceForecastOut,
    PriceSnapshot,
    SearchRequest,
)
from backend.serpapi_client import SerpApiPriceInsights, fetch_serpapi_price_insights
from backend.storage import query_price_snapshots

ProgressCallback = Callable[[str, str], Awaitable[None]]


def _parse_iso_date(date_str: str) -> datetime | None:
    try:
        return datetime.strptime(date_str.strip(), "%Y-%m-%d")
    except ValueError:
        return None


def _percentile(sorted_vals: list[float], pct: float) -> float:
    """Linear-interpolated percentile (0 <= pct <= 100) on a non-empty sorted list."""
    if len(sorted_vals) == 1:
        return round(sorted_vals[0], 2)
    pos = (pct / 100.0) * (len(sorted_vals) - 1)
    lo = int(pos)
    hi = min(lo + 1, len(sorted_vals) - 1)
    frac = pos - lo
    return round(sorted_vals[lo] * (1.0 - frac) + sorted_vals[hi] * frac, 2)


def compute_price_forecast(
    *,
    current_base_fare: float,
    current_true_total: float,
    currency: str,
    departure_date: str,
    forward_points: list[ForecastCurvePoint],
    historical_snapshots: list[PriceSnapshot],
    today_iso: str | None = None,
    serpapi_insights: SerpApiPriceInsights | None = None,
) -> PriceForecastOut:
    """Compute honest price context from optional SerpApi 60d history + live 30d curve + snapshots."""
    curr = currency.upper()
    sorted_forward = sorted(forward_points, key=lambda p: p.departure_date)
    forward_fares = sorted(p.base_fare for p in sorted_forward if p.base_fare > 0)

    today_dt = (
        _parse_iso_date(today_iso)
        if today_iso
        else datetime.now(timezone.utc).replace(tzinfo=None, hour=0, minute=0, second=0, microsecond=0)
    )
    dep_dt = _parse_iso_date(departure_date)
    days_to_departure: int | None = None
    if today_dt and dep_dt:
        days_to_departure = (dep_dt.date() - today_dt.date()).days

    window_min: float | None = None
    window_p25: float | None = None
    window_median: float | None = None
    window_p75: float | None = None
    window_max: float | None = None
    percentile_rank: int | None = None
    cheapest_day_of_week: str | None = None
    cheapest_forward_date: str | None = None

    if forward_fares:
        window_min = round(forward_fares[0], 2)
        window_p25 = _percentile(forward_fares, 25.0)
        window_median = round(median(forward_fares), 2)
        window_p75 = _percentile(forward_fares, 75.0)
        window_max = round(forward_fares[-1], 2)

        cheaper_or_equal = sum(1 for v in forward_fares if v <= current_base_fare)
        below = sum(1 for v in forward_fares if v < current_base_fare)
        percentile_rank = int(round(((below + 0.5 * (cheaper_or_equal - below)) / len(forward_fares)) * 100))
        percentile_rank = max(0, min(100, percentile_rank))

        by_dow: dict[str, list[float]] = defaultdict(list)
        for pt in sorted_forward:
            if pt.base_fare > 0:
                by_dow[pt.day_of_week].append(pt.base_fare)
        if by_dow:
            cheapest_day_of_week = min(
                by_dow.items(),
                key=lambda kv: sum(kv[1]) / len(kv[1]),
            )[0]

        min_pt = min((p for p in sorted_forward if p.base_fare > 0), key=lambda p: p.base_fare, default=None)
        if min_pt:
            cheapest_forward_date = min_pt.departure_date

    historical_points = [
        HistoricalPricePoint(
            fetched_at=s.fetched_at,
            base_fare=round(s.base_fare, 2),
            estimated_true_total=round(s.estimated_true_total, 2),
            currency=s.currency.upper(),
            airline=s.airline,
            source=s.source,
        )
        for s in sorted(historical_snapshots, key=lambda x: x.fetched_at)
    ]
    observed_count = len(historical_points)
    historical_avg_true_total: float | None = None
    historical_delta_pct: float | None = None
    if observed_count > 0:
        avg_val = sum(h.estimated_true_total for h in historical_points) / observed_count
        historical_avg_true_total = round(avg_val, 2)
        if avg_val > 0:
            historical_delta_pct = round(((current_true_total - avg_val) / avg_val) * 100.0, 1)

    sharp_hist_drop = (
        observed_count >= 2
        and historical_delta_pct is not None
        and historical_delta_pct <= -8.0
    )

    has_serpapi = serpapi_insights is not None
    google_level = serpapi_insights.price_level if serpapi_insights else None
    typical_low = serpapi_insights.typical_price_low if serpapi_insights else None
    typical_high = serpapi_insights.typical_price_high if serpapi_insights else None
    google_history = list(serpapi_insights.price_history) if serpapi_insights else []

    signal: Literal["buy_now", "watch", "wait", "insufficient_data"] = "watch"
    if has_serpapi and google_level is not None:
        if google_level == "low" or sharp_hist_drop:
            signal = "buy_now"
        elif google_level == "high":
            signal = "wait"
        else:
            signal = "watch"
    elif len(forward_fares) < 3 and observed_count < 2:
        signal = "insufficient_data"
    elif (
        (percentile_rank is not None and percentile_rank <= 25)
        or (days_to_departure is not None and days_to_departure <= 14)
        or sharp_hist_drop
    ):
        signal = "buy_now"
    elif (
        percentile_rank is not None
        and percentile_rank >= 70
        and days_to_departure is not None
        and days_to_departure >= 21
        and not sharp_hist_drop
    ):
        signal = "wait"

    # Honest confidence: "high" requires real historical observations (Google 60d history or >=5 local snapshots)
    if has_serpapi and (len(google_history) >= 5 or typical_low is not None):
        confidence: Literal["high", "medium", "low"] = "high"
    elif len(forward_fares) >= 7 and observed_count >= 5:
        confidence = "high"
    elif len(forward_fares) >= 5 or observed_count >= 2:
        confidence = "medium"
    else:
        confidence = "low"

    # Honest, non-overclaimed human position label
    if signal == "insufficient_data":
        position_label = "Insufficient data"
    elif has_serpapi and google_level == "low":
        position_label = "Below typical range"
    elif has_serpapi and google_level == "high":
        position_label = "Above typical range"
    elif has_serpapi and google_level == "typical":
        position_label = "Near typical range"
    elif sharp_hist_drop:
        position_label = "Below recent observed"
    elif signal == "buy_now":
        position_label = "Below 30-day window"
    elif signal == "wait":
        position_label = "Above 30-day window"
    else:
        position_label = "Near 30-day typical"

    # Build concise, grounded headline + rationale
    reasons: list[str] = []
    if has_serpapi and typical_low is not None and typical_high is not None:
        lvl_txt = google_level or "typical"
        reasons.append(
            f"Google Flights rates this fare as {lvl_txt} vs the historical typical range of {typical_low:.0f}–{typical_high:.0f} {curr}."
        )
    if percentile_rank is not None and window_median is not None:
        reasons.append(
            f"Current {current_base_fare:.0f} {curr} base fare sits at the {percentile_rank}th percentile of the 30-day departure window (median {window_median:.0f} {curr})."
        )
    if days_to_departure is not None:
        if days_to_departure <= 14:
            reasons.append(f"Departure is in {days_to_departure} days (close-in booking window).")
        elif days_to_departure >= 21 and signal == "wait" and cheapest_forward_date and window_min is not None:
            reasons.append(
                f"With {days_to_departure} days left, nearby departures dip to {window_min:.0f} {curr} ({cheapest_forward_date})."
            )
    if sharp_hist_drop and historical_avg_true_total is not None and historical_delta_pct is not None:
        reasons.append(
            f"True total ({current_true_total:.0f} {curr}) is {abs(historical_delta_pct):.1f}% below your observed average ({historical_avg_true_total:.0f} {curr})."
        )
    elif observed_count >= 2 and historical_avg_true_total is not None and historical_delta_pct is not None:
        direction = "below" if historical_delta_pct <= 0 else "above"
        reasons.append(
            f"Tracking {abs(historical_delta_pct):.1f}% {direction} your {observed_count}-snapshot average ({historical_avg_true_total:.0f} {curr})."
        )
    if cheapest_day_of_week and signal != "buy_now":
        reasons.append(f"Lowest average fares in this 30-day window depart on {cheapest_day_of_week}.")

    if signal == "insufficient_data":
        headline = "Insufficient data — not enough dates or tracked snapshots yet"
    elif has_serpapi and google_level == "low":
        headline = "Below Google Flights typical range for this route"
    elif has_serpapi and google_level == "high":
        headline = "Above Google Flights typical range — consider tracking"
    elif has_serpapi and google_level == "typical":
        headline = "Within Google Flights typical range for this route"
    elif signal == "buy_now":
        headline = "Below 30-day window typical fares"
    elif signal == "wait":
        headline = "Above 30-day window typical fares — track for drops"
    else:
        headline = "Near 30-day window median — set an alert to track changes"

    if not reasons:
        reasons.append("Limited date points returned for this route; set a fare alert to track prices over time.")

    basis_parts: list[str] = []
    if has_serpapi:
        hist_txt = f" ({len(google_history)}d history)" if google_history else ""
        basis_parts.append(f"Google Flights Price Insights{hist_txt}")
    if forward_fares:
        basis_parts.append(f"30-day window ({len(forward_fares)} dates)")
    if observed_count > 0:
        basis_parts.append(f"{observed_count} tracked snapshot{'s' if observed_count != 1 else ''}")
    elif not has_serpapi:
        basis_parts.append("0 prior snapshots yet")

    return PriceForecastOut(
        signal=signal,
        confidence=confidence,
        position_label=position_label,
        headline=headline,
        rationale=" ".join(reasons),
        currency=curr,
        current_base_fare=round(current_base_fare, 2),
        current_true_total=round(current_true_total, 2),
        window_min=window_min,
        window_p25=window_p25,
        window_median=window_median,
        window_p75=window_p75,
        window_max=window_max,
        percentile_rank=percentile_rank,
        days_to_departure=days_to_departure,
        cheapest_day_of_week=cheapest_day_of_week,
        cheapest_forward_date=cheapest_forward_date,
        observed_snapshot_count=observed_count,
        historical_avg_true_total=historical_avg_true_total,
        historical_delta_pct=historical_delta_pct,
        insights_source="serpapi_google_flights" if has_serpapi else "live_window_and_snapshots",
        google_price_level=google_level,
        typical_price_low=typical_low,
        typical_price_high=typical_high,
        google_price_history=google_history,
        data_basis_note=" · ".join(basis_parts),
        forward_curve=sorted_forward,
        historical_points=historical_points,
    )


async def build_live_price_forecast(
    *,
    client: Any,
    request: SearchRequest,
    best_option: FlightOption | None,
    existing_date_shifts: list[DateShiftPoint] | None = None,
    serpapi_api_key: str | None = None,
    emit: ProgressCallback | None = None,
) -> PriceForecastOut | None:
    """Query a 30-day forward curve + stored historical snapshots and return PriceForecastOut."""
    if request.trip_type == "multi-city" or best_option is None:
        return None

    dep_dt = _parse_iso_date(request.departure_date)
    if dep_dt is None:
        return None

    if emit is not None:
        await emit("forecast", "Analyzing 30-day price curve & historical snapshots...")

    today_dt = datetime.now(timezone.utc).replace(tzinfo=None, hour=0, minute=0, second=0, microsecond=0)
    min_from = today_dt + timedelta(days=1)
    from_dt = max(min_from, dep_dt - timedelta(days=7))
    to_dt = max(from_dt + timedelta(days=7), dep_dt + timedelta(days=22))

    trip_len: int | None = None
    if request.trip_type == "round-trip" and request.return_date:
        ret_dt = _parse_iso_date(request.return_date)
        if ret_dt:
            trip_len = max(1, (ret_dt - dep_dt).days)

    max_stops = MaxStops.ONE_STOP_OR_FEWER if request.include_layovers else MaxStops.NON_STOP
    airlines_arg = [c.strip().upper() for c in request.airlines if c.strip()] or None

    raw_curve: list[dict[str, Any]] = []
    if hasattr(client, "search_dates"):
        try:
            raw_curve, _ = await client.search_dates(
                origin=best_option.origin_airport,
                destination=best_option.destination_airport,
                from_date=from_dt.strftime("%Y-%m-%d"),
                to_date=to_dt.strftime("%Y-%m-%d"),
                trip_duration_days=trip_len,
                adults=request.adults,
                cabin=request.cabin,
                currency=request.currency,
                max_stops=max_stops,
                airlines=airlines_arg,
            )
        except Exception:  # noqa: BLE001
            raw_curve = []

    by_date: dict[str, ForecastCurvePoint] = {}
    for row in raw_curve:
        price = row.get("price")
        dep = str(row.get("departure_date") or "")
        dt = _parse_iso_date(dep)
        if price is None or dt is None:
            continue
        by_date[dep] = ForecastCurvePoint(
            departure_date=dep,
            return_date=row.get("return_date"),
            day_of_week=dt.strftime("%a"),
            base_fare=round(float(price), 2),
            currency=str(row.get("currency") or request.currency).upper(),
            is_target_date=(dep == request.departure_date),
        )

    # Merge any existing date-shift scan points (never overrides richer curve data, only fills gaps)
    for ds in existing_date_shifts or []:
        if ds.base_fare is not None and ds.departure_date not in by_date:
            by_date[ds.departure_date] = ForecastCurvePoint(
                departure_date=ds.departure_date,
                return_date=ds.return_date,
                day_of_week=ds.day_of_week,
                base_fare=round(float(ds.base_fare), 2),
                currency=ds.currency.upper(),
                is_target_date=(ds.departure_date == request.departure_date),
            )

    serpapi_insights: SerpApiPriceInsights | None = None
    if serpapi_api_key:
        serpapi_insights = await fetch_serpapi_price_insights(
            api_key=serpapi_api_key,
            origin=best_option.origin_airport,
            destination=best_option.destination_airport,
            departure_date=request.departure_date,
            return_date=request.return_date if request.trip_type == "round-trip" else None,
            trip_type=request.trip_type,
            cabin=request.cabin,
            currency=best_option.true_cost.base_fare_currency or request.currency,
            adults=request.adults,
        )

    snapshots = query_price_snapshots(
        origin=best_option.origin_airport,
        destination=best_option.destination_airport,
        departure_date=request.departure_date or None,
        currency=best_option.true_cost.base_fare_currency or request.currency,
        cabin=request.cabin,
        trip_type=request.trip_type,
        adults=request.adults,
        limit=60,
    )

    return compute_price_forecast(
        current_base_fare=best_option.true_cost.base_fare,
        current_true_total=best_option.true_cost.estimated_true_total,
        currency=best_option.true_cost.base_fare_currency or request.currency,
        departure_date=request.departure_date,
        forward_points=list(by_date.values()),
        historical_snapshots=snapshots,
        today_iso=today_dt.strftime("%Y-%m-%d"),
        serpapi_insights=serpapi_insights,
    )
