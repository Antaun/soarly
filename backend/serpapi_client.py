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

import httpx

from backend.models import HistoricalPricePoint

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
        parsed = parse_serpapi_price_insights(resp.json(), currency=curr_u)
        if parsed is not None:
            _cache[cache_key] = (now + CACHE_TTL_SECONDS, parsed)
        return parsed
    except Exception as exc:  # noqa: BLE001
        logger.warning("SerpApi price_insights request skipped: %s", exc)
        return None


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
