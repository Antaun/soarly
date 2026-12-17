"""Optional SerpApi Google Flights `price_insights` client with 6-hour caching.

Free tier: 250 searches/month, no credit card required.
Returns Google's verified `price_level` (low/typical/high), `typical_price_range`,
and ~60-day `price_history` time series without fabricating predictions.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
import logging
import time
from typing import Any, Literal

from urllib.parse import urlparse

import httpx

from backend.models import BookingPlatformPrice, FlightLegOut, HistoricalPricePoint

logger = logging.getLogger(__name__)

SERPAPI_SEARCH_URL = "https://serpapi.com/search.json"
SERPAPI_ACCOUNT_URL = "https://serpapi.com/account.json"
CACHE_TTL_SECONDS = 6 * 3600  # 6 hours — protects 250/mo free tier

_CABIN_TO_SERPAPI = {
    "economy": "1",
    "premium_economy": "2",
    "business": "3",
    "first": "4",
}

_cache: dict[tuple[str, ...], tuple[float, "SerpApiPriceInsights"]] = {}
_search_flights_cache: dict[tuple[str, ...], tuple[float, list[dict[str, Any]]]] = {}
_booking_cache: dict[tuple[str, ...], tuple[float, list[BookingPlatformPrice]]] = {}


@dataclass
class SerpApiPriceInsights:
    price_level: Literal["low", "typical", "high"] | None = None
    typical_price_low: float | None = None
    typical_price_high: float | None = None
    lowest_price: float | None = None
    currency: str = "AED"
    price_history: list[HistoricalPricePoint] = field(default_factory=list)
    cached: bool = False


def clear_serpapi_cache() -> None:
    _cache.clear()
    _search_flights_cache.clear()
    _booking_cache.clear()


def _norm_flight_num(raw: str | None) -> str:
    return "".join(ch for ch in (raw or "").upper() if ch.isalnum())


def _extract_serpapi_flight_nums(row: dict[str, Any]) -> tuple[str, ...]:
    flights = row.get("flights")
    if not isinstance(flights, list):
        return ()
    out: list[str] = []
    for leg in flights:
        if isinstance(leg, dict):
            fn = _norm_flight_num(str(leg.get("flight_number") or ""))
            if fn:
                out.append(fn)
    return tuple(out)


def _match_serpapi_flight_row(
    rows: list[dict[str, Any]],
    target_legs: list[FlightLegOut],
) -> dict[str, Any] | None:
    """Find the SerpApi flight row matching target_legs by flight numbers (exact or subset)."""
    target_fns = tuple(
        _norm_flight_num(leg.flight_number or f"{leg.airline_code}")
        for leg in target_legs
        if (leg.flight_number or leg.airline_code)
    )
    if not target_fns or not rows:
        return None

    # 1. Exact flight-number sequence match
    for row in rows:
        if _extract_serpapi_flight_nums(row) == target_fns:
            return row

    # 2. Unordered set match
    target_set = set(target_fns)
    for row in rows:
        row_fns = set(_extract_serpapi_flight_nums(row))
        if row_fns and row_fns == target_set:
            return row

    # 3. First leg match fallback (same carrier + flight number on primary leg)
    first_fn = target_fns[0]
    for row in rows:
        row_fns = _extract_serpapi_flight_nums(row)
        if row_fns and row_fns[0] == first_fn:
            return row
    return None


def parse_serpapi_booking_options(
    payload: dict[str, Any],
    currency: str = "AED",
) -> list[BookingPlatformPrice]:
    """Parse SerpApi Google Flights `booking_options` into canonical BookingPlatformPrice items."""
    raw_opts = payload.get("booking_options")
    if not isinstance(raw_opts, list):
        return []

    curr_u = currency.strip().upper() or "AED"
    fetched_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    dedup: dict[tuple[str, str], BookingPlatformPrice] = {}

    for entry in raw_opts:
        if not isinstance(entry, dict):
            continue
        block = entry.get("together")
        if not isinstance(block, dict):
            continue

        vendor = str(block.get("book_with") or "").strip()
        if not vendor:
            continue

        # Prefer local_prices matching requested currency, else top-level price
        price_val: float | None = None
        price_curr = curr_u
        local_prices = block.get("local_prices")
        if isinstance(local_prices, list):
            for lp in local_prices:
                if isinstance(lp, dict) and str(lp.get("currency") or "").upper() == curr_u:
                    try:
                        price_val = round(float(lp["price"]), 2)
                        price_curr = curr_u
                        break
                    except (KeyError, TypeError, ValueError):
                        pass
        if price_val is None and block.get("price") is not None:
            try:
                price_val = round(float(block["price"]), 2)
            except (TypeError, ValueError):
                price_val = None

        if price_val is None or price_val <= 0:
            continue

        fare_name_raw = block.get("option_title")
        fare_name = str(fare_name_raw).strip() if isinstance(fare_name_raw, str) and fare_name_raw.strip() else None

        # Only attach direct URL if GET-safe (no POST form body required)
        booking_req = block.get("booking_request")
        booking_url: str | None = None
        vendor_domain: str | None = None
        if isinstance(booking_req, dict):
            raw_url = str(booking_req.get("url") or "").strip()
            has_post = bool(booking_req.get("post_data"))
            if raw_url.startswith("http"):
                parsed_url = urlparse(raw_url)
                host = (parsed_url.netloc or "").lower().removeprefix("www.")
                if host and "google." not in host:
                    vendor_domain = host
                if not has_post:
                    booking_url = raw_url

        is_direct = bool(block.get("airline"))
        item = BookingPlatformPrice(
            vendor_name=vendor,
            is_airline_direct=is_direct,
            price=price_val,
            currency=price_curr,
            fare_name=fare_name,
            vendor_url=booking_url,
            booking_url=booking_url,
            vendor_domain=vendor_domain,
            fetched_at=fetched_at,
        )
        key = (vendor.lower(), (fare_name or "").lower())
        existing = dedup.get(key)
        if existing is None or item.price < existing.price:
            dedup[key] = item

    return sorted(
        dedup.values(),
        key=lambda p: (p.price, not p.is_airline_direct, p.vendor_name.lower()),
    )


def parse_serpapi_price_insights(
    payload: dict[str, Any],
    currency: str = "AED",
) -> SerpApiPriceInsights | None:
    """Parse Google Flights `price_insights` block from a SerpApi JSON response."""
    raw = payload.get("price_insights")
    if not isinstance(raw, dict):
        return None

    curr = currency.strip().upper()
    raw_level = str(raw.get("price_level") or "").strip().lower()
    price_level: Literal["low", "typical", "high"] | None = (
        raw_level if raw_level in ("low", "typical", "high") else None
    )

    typical_low: float | None = None
    typical_high: float | None = None
    t_range = raw.get("typical_price_range")
    if isinstance(t_range, list) and len(t_range) >= 2:
        try:
            typical_low = round(float(t_range[0]), 2)
            typical_high = round(float(t_range[1]), 2)
        except (TypeError, ValueError):
            typical_low = None
            typical_high = None

    lowest_price: float | None = None
    if raw.get("lowest_price") is not None:
        try:
            lowest_price = round(float(raw["lowest_price"]), 2)
        except (TypeError, ValueError):
            lowest_price = None

    history: list[HistoricalPricePoint] = []
    raw_history = raw.get("price_history")
    if isinstance(raw_history, list):
        for entry in raw_history:
            if not isinstance(entry, (list, tuple)) or len(entry) < 2:
                continue
            try:
                ts_sec = float(entry[0])
                price_val = round(float(entry[1]), 2)
                if price_val <= 0:
                    continue
                iso_ts = datetime.fromtimestamp(ts_sec, tz=timezone.utc).isoformat().replace("+00:00", "Z")
                history.append(
                    HistoricalPricePoint(
                        fetched_at=iso_ts,
                        base_fare=price_val,
                        estimated_true_total=price_val,
                        currency=curr,
                        airline=None,
                        source="google_flights_history",
                    )
                )
            except (TypeError, ValueError, OSError):
                continue

    if price_level is None and typical_low is None and not history:
        return None

    history.sort(key=lambda h: h.fetched_at)
    return SerpApiPriceInsights(
        price_level=price_level,
        typical_price_low=typical_low,
        typical_price_high=typical_high,
        lowest_price=lowest_price,
        currency=curr,
        price_history=history,
        cached=False,
    )


async def fetch_serpapi_price_insights(
    *,
    api_key: str,
    origin: str,
    destination: str,
    departure_date: str,
    return_date: str | None = None,
    trip_type: str = "round-trip",
    cabin: str = "economy",
    currency: str = "AED",
    adults: int = 1,
) -> SerpApiPriceInsights | None:
    """Fetch Google Flights `price_insights` via SerpApi with a 6-hour in-memory cache."""
    clean_key = (api_key or "").strip()
    if not clean_key or trip_type == "multi-city":
        return None

    orig_u = origin.strip().upper()
    dest_u = destination.strip().upper()
    curr_u = currency.strip().upper()
    cache_key = (orig_u, dest_u, departure_date, return_date or "", trip_type, cabin, curr_u)

    now = time.monotonic()
    cached = _cache.get(cache_key)
    if cached is not None:
        expires_at, val = cached
        if now < expires_at:
            return SerpApiPriceInsights(
                price_level=val.price_level,
                typical_price_low=val.typical_price_low,
                typical_price_high=val.typical_price_high,
                lowest_price=val.lowest_price,
                currency=val.currency,
                price_history=list(val.price_history),
                cached=True,
            )
        _cache.pop(cache_key, None)

    params: dict[str, str] = {
        "engine": "google_flights",
        "departure_id": orig_u,
        "arrival_id": dest_u,
        "outbound_date": departure_date,
        "type": "1" if (trip_type == "round-trip" and return_date) else "2",
        "travel_class": _CABIN_TO_SERPAPI.get(cabin, "1"),
        "currency": curr_u,
        "adults": str(max(1, adults)),
        "hl": "en",
        "api_key": clean_key,
    }
    if trip_type == "round-trip" and return_date:
        params["return_date"] = return_date

    try:
        async with httpx.AsyncClient(timeout=12.0) as client:
            resp = await client.get(SERPAPI_SEARCH_URL, params=params)
        if resp.status_code != 200:
            logger.warning("SerpApi price_insights returned HTTP %s", resp.status_code)
            return None
        body = resp.json()
        # Cache raw flight rows so on-demand partner quotes can reuse tokens without extra credits
        combined_rows = [
            row
            for key in ("best_flights", "other_flights")
            for row in (body.get(key) or [])
            if isinstance(row, dict)
        ]
        if combined_rows:
            _search_flights_cache[cache_key] = (now + CACHE_TTL_SECONDS, combined_rows)
        parsed = parse_serpapi_price_insights(body, currency=curr_u)
        if parsed is not None:
            _cache[cache_key] = (now + CACHE_TTL_SECONDS, parsed)
        return parsed
    except Exception as exc:  # noqa: BLE001
        logger.warning("SerpApi price_insights request skipped: %s", exc)
        return None


async def fetch_serpapi_booking_options(
    *,
    api_key: str,
    origin_airport: str,
    destination_airport: str,
    departure_date: str,
    return_date: str | None = None,
    adults: int = 1,
    cabin: str = "economy",
    currency: str = "AED",
    outbound_legs: list[FlightLegOut],
    return_legs: list[FlightLegOut] | None = None,
) -> list[BookingPlatformPrice]:
    """Fetch live airline & OTA partner prices for a specific itinerary via SerpApi (6h cache)."""
    clean_key = (api_key or "").strip()
    if not clean_key or not outbound_legs:
        return []

    orig_u = origin_airport.strip().upper()
    dest_u = destination_airport.strip().upper()
    curr_u = currency.strip().upper() or "AED"
    is_rt = bool(return_date and return_legs)
    trip_type = "round-trip" if is_rt else "one-way"

    out_key = ",".join(_norm_flight_num(l.flight_number or l.airline_code) for l in outbound_legs)
    ret_key = ",".join(_norm_flight_num(l.flight_number or l.airline_code) for l in (return_legs or []))
    booking_cache_key = (
        orig_u,
        dest_u,
        departure_date,
        return_date or "",
        out_key,
        ret_key,
        curr_u,
        cabin,
        str(max(1, adults)),
    )

    now = time.monotonic()
    cached_booking = _booking_cache.get(booking_cache_key)
    if cached_booking is not None:
        expires_at, items = cached_booking
        if now < expires_at:
            return list(items)
        _booking_cache.pop(booking_cache_key, None)

    base_params: dict[str, str] = {
        "engine": "google_flights",
        "departure_id": orig_u,
        "arrival_id": dest_u,
        "outbound_date": departure_date,
        "type": "1" if is_rt else "2",
        "travel_class": _CABIN_TO_SERPAPI.get(cabin, "1"),
        "currency": curr_u,
        "adults": str(max(1, adults)),
        "hl": "en",
        "api_key": clean_key,
    }
    if is_rt and return_date:
        base_params["return_date"] = return_date

    search_cache_key = (orig_u, dest_u, departure_date, return_date or "", trip_type, cabin, curr_u)
    try:
        async with httpx.AsyncClient(timeout=14.0) as client:
            # 1. Reuse cached outbound search rows if available, else fetch once
            outbound_rows: list[dict[str, Any]] | None = None
            cached_rows = _search_flights_cache.get(search_cache_key)
            if cached_rows is not None and now < cached_rows[0]:
                outbound_rows = cached_rows[1]
            else:
                resp = await client.get(SERPAPI_SEARCH_URL, params=base_params)
                if resp.status_code != 200:
                    return []
                body = resp.json()
                outbound_rows = [
                    row
                    for key in ("best_flights", "other_flights")
                    for row in (body.get(key) or [])
                    if isinstance(row, dict)
                ]
                if outbound_rows:
                    _search_flights_cache[search_cache_key] = (now + CACHE_TTL_SECONDS, outbound_rows)

            matched_out = _match_serpapi_flight_row(outbound_rows or [], outbound_legs)
            if not matched_out:
                return []

            booking_token: str | None = None
            if is_rt and return_legs:
                dep_token = matched_out.get("departure_token")
                if not dep_token:
                    return []
                ret_resp = await client.get(
                    SERPAPI_SEARCH_URL,
                    params={**base_params, "departure_token": str(dep_token)},
                )
                if ret_resp.status_code != 200:
                    return []
                ret_body = ret_resp.json()
                ret_rows = [
                    row
                    for key in ("best_flights", "other_flights")
                    for row in (ret_body.get(key) or [])
                    if isinstance(row, dict)
                ]
                matched_ret = _match_serpapi_flight_row(ret_rows, return_legs)
                if not matched_ret:
                    return []
                booking_token = matched_ret.get("booking_token")
            else:
                booking_token = matched_out.get("booking_token")

            if not booking_token:
                return []

            book_resp = await client.get(
                SERPAPI_SEARCH_URL,
                params={**base_params, "booking_token": str(booking_token)},
            )
            if book_resp.status_code != 200:
                return []

            parsed = parse_serpapi_booking_options(book_resp.json(), currency=curr_u)
            _booking_cache[booking_cache_key] = (now + CACHE_TTL_SECONDS, parsed)
            return parsed
    except Exception as exc:  # noqa: BLE001
        logger.warning("SerpApi booking_options fetch failed: %s", exc)
        return []


async def test_serpapi_key(api_key: str) -> tuple[bool, str]:
    """Verify a SerpApi key via the zero-credit /account.json endpoint."""
    clean = (api_key or "").strip()
    if not clean:
        return False, "SerpApi API key is empty."
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(SERPAPI_ACCOUNT_URL, params={"api_key": clean})
        if resp.status_code == 200:
            data = resp.json()
            left = data.get("searches_left")
            plan = data.get("plan_name") or "SerpApi"
            if left is not None:
                return True, f"SerpApi connected ({plan} · {left} searches left this month)."
            return True, f"SerpApi connected ({plan})."
        if resp.status_code in (401, 403):
            return False, "SerpApi rejected this key (HTTP 401/403). Check your API key."
        return False, f"SerpApi check failed (HTTP {resp.status_code})."
    except Exception as exc:  # noqa: BLE001
        return False, f"SerpApi connection error: {exc}"
