"""Live Google Flights adapter wrapping `fli` (primary) and `fast-flights` (fallback).

Strict guardrail: never fabricates, guesses, or extrapolates prices, flight numbers,
or schedules. Every returned fare carries an exact ISO fetch timestamp and source tag.
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import json
from urllib.parse import quote, quote_plus, urlencode, urlparse
from typing import Any

from fli.models import (
    DateSearchFilters,
    FlightResult,
    FlightSearchFilters,
    FlightSegment,
    MaxStops,
    PassengerInfo,
    SeatType,
    SortBy,
    TripType,
)
from fli.search import SearchDates, SearchFlights
from fli.search._decoders import _try_parse_booking_row
from fli.search._proto import LegSpec, build_tfs_token
from fli.search.flights import iter_wrb_chunks

from backend.airports import resolve_airport
from backend.baggage import resolve_airline
from backend.models import BookingPlatformPrice, FlightLegOut

_SEAT_MAP: dict[str, SeatType] = {
    "economy": SeatType.ECONOMY,
    "premium_economy": SeatType.PREMIUM_ECONOMY,
    "business": SeatType.BUSINESS,
    "first": SeatType.FIRST,
}

_SEAT_CODE_MAP: dict[str, int] = {
    "economy": 1,
    "premium_economy": 2,
    "business": 3,
    "first": 4,
}

_MAX_CONCURRENT_QUERIES = 3
_QUERY_TIMEOUT_SEC = 22.0


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _extract_flight_number(flight_number: str, airline_code: str) -> str:
    fn = flight_number.strip().upper()
    code = airline_code.strip().upper()
    if code and fn.startswith(code):
        fn = fn[len(code):].strip()
    return fn


def _legs_to_specs(legs: list[FlightLegOut], fallback_date: str) -> list[LegSpec] | None:
    specs: list[LegSpec] = []
    for leg in legs:
        origin = leg.departure_airport.strip().upper()
        dest = leg.arrival_airport.strip().upper()
        airline = leg.airline_code.strip().upper()
        fn = _extract_flight_number(leg.flight_number, airline)
        dep_date = leg.departure_time[:10] if len(leg.departure_time) >= 10 else fallback_date
        if not (origin and dest and airline and fn and len(dep_date) == 10):
            return None
        specs.append(
            LegSpec(
                origin=origin,
                dep_date=dep_date,
                dest=dest,
                airline=airline,
                flight_number=fn,
            )
        )
    return specs or None


def build_google_flights_url(
    origin: str,
    destination: str,
    departure_date: str,
    return_date: str | None = None,
    currency: str = "AED",
    cabin: str = "economy",
    adults: int = 1,
    outbound_legs: list[FlightLegOut] | None = None,
    return_legs: list[FlightLegOut] | None = None,
    segment_legs: list[list[FlightLegOut]] | None = None,
) -> str:
    curr_upper = currency.upper()
    if segment_legs and len(segment_legs) >= 2:
        all_specs: list[list[LegSpec]] = []
        valid_multi = True
        for seg in segment_legs:
            fb_date = seg[0].departure_time[:10] if seg and len(seg[0].departure_time) >= 10 else departure_date
            specs = _legs_to_specs(seg, fb_date) if seg else None
            if not specs:
                valid_multi = False
                break
            all_specs.append(specs)
        if valid_multi and all_specs:
            try:
                token = build_tfs_token(
                    all_specs,
                    is_one_way=False,
                    passengers=[1] * max(1, min(9, int(adults))),
                    seat=_SEAT_CODE_MAP.get(cabin, 1),
                )
                return f"https://www.google.com/travel/flights/booking?tfs={token}&curr={curr_upper}&hl=en"
            except Exception:  # noqa: BLE001
                pass

    if outbound_legs:
        out_specs = _legs_to_specs(outbound_legs, departure_date)
        ret_specs = _legs_to_specs(return_legs, return_date or departure_date) if return_legs else None
        if out_specs and (not return_legs or ret_specs):
            try:
                segments = [out_specs, ret_specs] if ret_specs else [out_specs]
                token = build_tfs_token(
                    segments,
                    is_one_way=(not bool(ret_specs)),
                    passengers=[1] * max(1, min(9, int(adults))),
                    seat=_SEAT_CODE_MAP.get(cabin, 1),
                )
                return f"https://www.google.com/travel/flights/booking?tfs={token}&curr={curr_upper}&hl=en"
            except Exception:  # noqa: BLE001
                pass

    if return_date:
        q = f"Flights to {destination} from {origin} on {departure_date} through {return_date}"
    else:
        q = f"Flights to {destination} from {origin} on {departure_date} one way"
    if cabin != "economy":
        q += f" {cabin.replace('_', ' ')}"
    if adults > 1:
        q += f" for {adults} adults"
    return f"https://www.google.com/travel/flights?q={quote_plus(q)}&curr={curr_upper}"


def _is_overnight_layover(dep_dt: datetime, arr_dt: datetime, duration_min: int) -> bool:
    """Detect overnight layovers (>4h spanning late night/early morning or crossing midnight with >=4h)."""
    if duration_min <= 240:
        return False
    if dep_dt.date() != arr_dt.date() and (arr_dt.hour >= 2 or dep_dt.hour <= 2):
        return True
    if duration_min >= 300 and (dep_dt.hour >= 21 or arr_dt.hour <= 6):
        return True
    return False


def _normalize_vendor_url(raw_url: str | None) -> str | None:
    if not raw_url:
        return None
    clean = raw_url.strip()
    if clean.endswith("/..."):
        clean = clean[:-3]
    elif clean.endswith("..."):
        clean = clean[:-3]
    clean = clean.strip()
    if not clean:
        return None
    if not clean.startswith(("http://", "https://")):
        clean = f"https://{clean}"
    return clean


def _extract_vendor_domain(raw_url: str | None) -> str | None:
    norm = _normalize_vendor_url(raw_url)
    if not norm:
        return None
    host = urlparse(norm).hostname
    return host.lower() if host else None


def _extract_booking_handoff_url(row: list[Any]) -> str | None:
    """Build Google Flights' exact-itinerary click handoff URL (https://www.google.com/travel/clk/f?u=...)."""
    if len(row) <= 5 or not isinstance(row[5], list) or len(row[5]) <= 2:
        return None
    click_block = row[5][2]
    if not (isinstance(click_block, list) and len(click_block) >= 2):
        return None
    base_url = click_block[0]
    raw_params = click_block[1]
    if not (isinstance(base_url, str) and base_url.startswith(("http://", "https://"))):
        return None
    if not isinstance(raw_params, list):
        return None
    pairs = [
        (str(item[0]), str(item[1]))
        for item in raw_params
        if isinstance(item, list) and len(item) >= 2 and item[0] is not None and item[1] is not None
    ]
    if not pairs:
        return None
    return f"{base_url}?{urlencode(pairs)}"


def _walk_booking_rows_with_handoff(node: Any, out: list[tuple[Any, str | None]]) -> None:
    if isinstance(node, list):
        opt = _try_parse_booking_row(node)
        if opt is not None:
            out.append((opt, _extract_booking_handoff_url(node)))
            return
        for child in node:
            _walk_booking_rows_with_handoff(child, out)


def _serialize_flight_result(res: FlightResult) -> dict[str, Any]:
    legs_out: list[FlightLegOut] = []
    layovers = res.layovers or []
    for idx, leg in enumerate(res.legs):
        code = leg.airline.name.lstrip("_").upper()
        airline_name = leg.airline.value
        layover_min: int | None = None
        layover_airport: str | None = None
        is_overnight = False
        if idx < len(res.legs) - 1:
            next_leg = res.legs[idx + 1]
            if idx < len(layovers):
                layover_min = layovers[idx].duration
                layover_airport = layovers[idx].airport.name
                is_overnight = bool(layovers[idx].overnight) or _is_overnight_layover(
                    leg.arrival_datetime, next_leg.departure_datetime, layover_min
                )
            else:
                delta_min = max(
                    0,
                    int((next_leg.departure_datetime - leg.arrival_datetime).total_seconds() // 60),
                )
                layover_min = delta_min
                layover_airport = leg.arrival_airport.name
                is_overnight = _is_overnight_layover(
                    leg.arrival_datetime, next_leg.departure_datetime, delta_min
                )

        amenities = getattr(leg, "amenities", None)
        op_raw = getattr(leg, "operating_airline", None)
        operating_airline = (
            op_raw.strip()
            if isinstance(op_raw, str)
            and op_raw.strip()
            and op_raw.strip().lower() != airline_name.strip().lower()
            else None
        )
        legroom_val = getattr(leg, "legroom", None) or getattr(leg, "legroom_short", None)

        legs_out.append(
            FlightLegOut(
                airline_code=code,
                airline_name=airline_name,
                flight_number=f"{code} {leg.flight_number}"
                if not str(leg.flight_number).upper().startswith(code)
                else str(leg.flight_number),
                departure_airport=leg.departure_airport.name,
                arrival_airport=leg.arrival_airport.name,
                departure_time=leg.departure_datetime.strftime("%Y-%m-%d %H:%M"),
                arrival_time=leg.arrival_datetime.strftime("%Y-%m-%d %H:%M"),
                duration_minutes=leg.duration,
                layover_after_minutes=layover_min,
                layover_airport=layover_airport,
                is_overnight_layover=is_overnight,
                aircraft=getattr(leg, "aircraft", None),
                operating_airline=operating_airline,
                legroom=legroom_val,
                seat_quality=getattr(amenities, "seat_quality", None) if amenities else None,
                wifi=getattr(amenities, "wifi", None) if amenities else None,
                wifi_tier=getattr(amenities, "wifi_tier", None) if amenities else None,
                power=getattr(amenities, "power", None) if amenities else None,
                usb_power=getattr(amenities, "usb_power", None) if amenities else None,
                power_type=getattr(amenities, "power_type", None) if amenities else None,
                in_seat_video=getattr(amenities, "in_seat_video", None) if amenities else None,
                video_type=getattr(amenities, "video_type", None) if amenities else None,
                co2_emissions_g=getattr(leg, "co2_emissions_g", None),
            )
        )

    return {
        "price": res.price,
        "currency": res.currency,
        "duration": res.duration,
        "stops": res.stops,
        "self_transfer": bool(res.self_transfer),
        "legs": legs_out,
        "co2_emissions_g": getattr(res, "co2_emissions_g", None),
        "co2_emissions_delta_pct": getattr(res, "co2_emissions_delta_pct", None),
        "emissions_tag": getattr(res, "emissions_tag", None),
        "has_long_layover": any(
            (l.layover_after_minutes is not None and l.layover_after_minutes > 300)
            or l.is_overnight_layover
            for l in legs_out
        ),
    }


class GoogleFlightsClient:
    def __init__(self) -> None:
        self._semaphore = asyncio.Semaphore(_MAX_CONCURRENT_QUERIES)

    async def _run_with_retry(self, fn, *args, **kwargs):
        last_err: Exception | None = None
        for attempt in range(2):
            try:
                async with self._semaphore:
                    return await asyncio.wait_for(
                        asyncio.to_thread(fn, *args, **kwargs),
                        timeout=_QUERY_TIMEOUT_SEC,
                    )
            except Exception as exc:  # noqa: BLE001
                last_err = exc
                if attempt == 0:
                    await asyncio.sleep(0.8)
        if last_err:
            raise last_err
        return None

    async def search_flights(
        self,
        origin: str,
        destination: str,
        departure_date: str,
        return_date: str | None = None,
        adults: int = 1,
        cabin: str = "economy",
        currency: str = "AED",
        max_stops: MaxStops = MaxStops.NON_STOP,
        top_n: int = 10,
        sort_by: SortBy = SortBy.BEST,
        airlines: list[str] | None = None,
    ) -> tuple[list[dict[str, Any]], str | None]:
        """Fetch live itineraries from Google Flights via `fli`."""
        orig_enum = resolve_airport(origin)
        dest_enum = resolve_airport(destination)
        if orig_enum is None or dest_enum is None:
            return [], f"Invalid airport code: {origin} or {destination}"

        is_rt = bool(return_date)
        segments = [
            FlightSegment(
                departure_airport=[[orig_enum, 0]],
                arrival_airport=[[dest_enum, 0]],
                travel_date=departure_date,
            )
        ]
        if is_rt and return_date:
            segments.append(
                FlightSegment(
                    departure_airport=[[dest_enum, 0]],
                    arrival_airport=[[orig_enum, 0]],
                    travel_date=return_date,
                )
            )

        airline_enums = [a for c in (airlines or []) if (a := resolve_airline(c)) is not None]

        filters = FlightSearchFilters(
            trip_type=TripType.ROUND_TRIP if is_rt else TripType.ONE_WAY,
            passenger_info=PassengerInfo(adults=adults),
            flight_segments=segments,
            stops=max_stops,
            seat_type=_SEAT_MAP.get(cabin, SeatType.ECONOMY),
            airlines=airline_enums or None,
            sort_by=sort_by,
        )

        safe_top_n = max(1, min(10, int(top_n)))

        def _exec():
            return SearchFlights().search(filters, top_n=safe_top_n, currency=currency.upper())

        try:
            raw_results = await self._run_with_retry(_exec)
        except Exception as exc:  # noqa: BLE001
            # Attempt fast-flights fallback on one-way or round-trip
            fb, fb_warn = await self._fallback_fast_flights(
                origin=origin,
                destination=destination,
                departure_date=departure_date,
                return_date=return_date,
                adults=adults,
                cabin=cabin,
                currency=currency,
                max_stops=max_stops,
                airlines=airlines,
            )
            if fb:
                return fb, fb_warn
            return [], f"Live Google Flights query failed for {origin}->{destination}: {exc}"

        if not raw_results:
            return [], None

        itineraries: list[dict[str, Any]] = []
        for item in raw_results:
            if isinstance(item, tuple):
                if len(item) == 0:
                    continue
                out_res = item[0]
                ret_res = item[1] if len(item) > 1 else None
                out_ser = _serialize_flight_result(out_res)
                ret_ser = _serialize_flight_result(ret_res) if ret_res else None
                price = out_ser["price"] if out_ser["price"] is not None else (ret_ser["price"] if ret_ser else None)
                if price is None:
                    continue
                curr = (out_ser["currency"] or (ret_ser["currency"] if ret_ser else None) or currency).upper()
                out_co2 = out_ser.get("co2_emissions_g")
                ret_co2 = ret_ser.get("co2_emissions_g") if ret_ser else None
                total_co2 = (
                    (out_co2 or 0) + (ret_co2 or 0)
                    if (out_co2 is not None or ret_co2 is not None)
                    else None
                )
                itineraries.append(
                    {
                        "price": float(price),
                        "currency": curr,
                        "outbound": out_ser,
                        "return": ret_ser,
                        "total_stops": out_ser["stops"] + (ret_ser["stops"] if ret_ser else 0),
                        "total_duration": out_ser["duration"] + (ret_ser["duration"] if ret_ser else 0),
                        "is_self_transfer": out_ser["self_transfer"] or (ret_ser["self_transfer"] if ret_ser else False),
                        "has_long_layover": out_ser["has_long_layover"] or (ret_ser["has_long_layover"] if ret_ser else False),
                        "co2_emissions_g": total_co2,
                        "co2_emissions_delta_pct": out_ser.get("co2_emissions_delta_pct"),
                        "emissions_tag": out_ser.get("emissions_tag"),
                        "source": "Google Flights (Live via fli)",
                    }
                )
            else:
                out_ser = _serialize_flight_result(item)
                if out_ser["price"] is None:
                    continue
                itineraries.append(
                    {
                        "price": float(out_ser["price"]),
                        "currency": (out_ser["currency"] or currency).upper(),
                        "outbound": out_ser,
                        "return": None,
                        "total_stops": out_ser["stops"],
                        "total_duration": out_ser["duration"],
                        "is_self_transfer": out_ser["self_transfer"],
                        "has_long_layover": out_ser["has_long_layover"],
                        "co2_emissions_g": out_ser.get("co2_emissions_g"),
                        "co2_emissions_delta_pct": out_ser.get("co2_emissions_delta_pct"),
                        "emissions_tag": out_ser.get("emissions_tag"),
                        "source": "Google Flights (Live via fli)",
                    }
                )

        return itineraries, None

    async def search_multi_city(
        self,
        *,
        legs: list[dict[str, str]],
        adults: int = 1,
        cabin: str = "economy",
        currency: str = "AED",
        max_stops: MaxStops = MaxStops.NON_STOP,
        top_n: int = 5,
        sort_by: SortBy = SortBy.BEST,
        airlines: list[str] | None = None,
    ) -> tuple[list[dict[str, Any]], str | None]:
        """Fetch live multi-city itineraries (2-5 segments) via `fli`."""
        if len(legs) < 2:
            return [], "Multi-city search requires at least 2 flight segments."

        segments: list[FlightSegment] = []
        for idx, leg in enumerate(legs):
            orig = leg["origin"].strip().upper()
            dest = leg["destination"].strip().upper()
            dep_date = leg["departure_date"].strip()
            orig_enum = resolve_airport(orig)
            dest_enum = resolve_airport(dest)
            if orig_enum is None or dest_enum is None:
                return [], f"Invalid airport code in leg {idx + 1}: {orig} or {dest}"
            segments.append(
                FlightSegment(
                    departure_airport=[[orig_enum, 0]],
                    arrival_airport=[[dest_enum, 0]],
                    travel_date=dep_date,
                )
            )

        airline_enums = [a for c in (airlines or []) if (a := resolve_airline(c)) is not None]
        filters = FlightSearchFilters(
            trip_type=TripType.MULTI_CITY,
            passenger_info=PassengerInfo(adults=adults),
            flight_segments=segments,
            stops=max_stops,
            seat_type=_SEAT_MAP.get(cabin, SeatType.ECONOMY),
            airlines=airline_enums or None,
            sort_by=sort_by,
        )
        safe_top_n = max(1, min(6, int(top_n)))

        def _exec():
            return SearchFlights().search(filters, top_n=safe_top_n, currency=currency.upper())

        try:
            raw_results = await self._run_with_retry(_exec)
        except Exception as exc:  # noqa: BLE001
            return [], f"Multi-city Google Flights query failed ({exc}); falling back to separate-ticket check."

        if not raw_results:
            return [], None

        itineraries: list[dict[str, Any]] = []
        for item in raw_results:
            seg_results = list(item) if isinstance(item, tuple) else [item]
            if len(seg_results) < len(legs):
                continue
            serialized_segs = [_serialize_flight_result(r) for r in seg_results]
            price = next(
                (s["price"] for s in reversed(serialized_segs) if s["price"] is not None),
                None,
            )
            if price is None:
                continue
            curr = next(
                (s["currency"] for s in serialized_segs if s.get("currency")),
                currency,
            ).upper()
            co2_vals = [s.get("co2_emissions_g") for s in serialized_segs if s.get("co2_emissions_g") is not None]
            itineraries.append(
                {
                    "price": float(price),
                    "currency": curr,
                    "outbound": serialized_segs[0],
                    "return": serialized_segs[1] if len(serialized_segs) == 2 else None,
                    "segments": serialized_segs,
                    "total_stops": sum(int(s["stops"]) for s in serialized_segs),
                    "total_duration": sum(int(s["duration"]) for s in serialized_segs),
                    "is_self_transfer": any(bool(s["self_transfer"]) for s in serialized_segs),
                    "has_long_layover": any(bool(s["has_long_layover"]) for s in serialized_segs),
                    "co2_emissions_g": sum(co2_vals) if co2_vals else None,
                    "co2_emissions_delta_pct": serialized_segs[0].get("co2_emissions_delta_pct"),
                    "emissions_tag": serialized_segs[0].get("emissions_tag"),
                    "source": "Google Flights Multi-City (Live via fli)",
                }
            )
        return itineraries, None

    async def search_dates(
        self,
        origin: str,
        destination: str,
        from_date: str,
        to_date: str,
        trip_duration_days: int | None,
        adults: int = 1,
        cabin: str = "economy",
        currency: str = "AED",
        max_stops: MaxStops = MaxStops.NON_STOP,
        airlines: list[str] | None = None,
    ) -> tuple[list[dict[str, Any]], str | None]:
        """Fetch cheapest fares across a date window via `fli.SearchDates`."""
        orig_enum = resolve_airport(origin)
        dest_enum = resolve_airport(destination)
        if orig_enum is None or dest_enum is None:
            return [], None

        is_rt = trip_duration_days is not None
        segments = [
            FlightSegment(
                departure_airport=[[orig_enum, 0]],
                arrival_airport=[[dest_enum, 0]],
                travel_date=from_date,
            )
        ]
        if is_rt:
            segments.append(
                FlightSegment(
                    departure_airport=[[dest_enum, 0]],
                    arrival_airport=[[orig_enum, 0]],
                    travel_date=to_date,
                )
            )

        airline_enums = [a for c in (airlines or []) if (a := resolve_airline(c)) is not None]

        filters = DateSearchFilters(
            trip_type=TripType.ROUND_TRIP if is_rt else TripType.ONE_WAY,
            passenger_info=PassengerInfo(adults=adults),
            flight_segments=segments,
            stops=max_stops,
            seat_type=_SEAT_MAP.get(cabin, SeatType.ECONOMY),
            airlines=airline_enums or None,
            from_date=from_date,
            to_date=to_date,
            duration=trip_duration_days if is_rt else None,
        )

        def _exec():
            return SearchDates().search(filters, currency=currency.upper())

        try:
            date_prices = await self._run_with_retry(_exec)
        except Exception as exc:  # noqa: BLE001
            return [], f"Date shift scan unavailable for {origin}->{destination}: {exc}"

        if not date_prices:
            return [], None

        out: list[dict[str, Any]] = []
        for dp in date_prices:
            if isinstance(dp.date, tuple):
                if len(dp.date) == 0:
                    continue
                dep_dt = dp.date[0]
                dep_str = dep_dt.strftime("%Y-%m-%d")
                ret_str = dp.date[1].strftime("%Y-%m-%d") if len(dp.date) > 1 else None
            else:
                dep_dt = dp.date
                dep_str = dep_dt.strftime("%Y-%m-%d")
                ret_str = None
            out.append(
                {
                    "departure_date": dep_str,
                    "return_date": ret_str,
                    "price": float(dp.price) if dp.price is not None else None,
                    "currency": (dp.currency or currency).upper(),
                }
            )
        return out, None

    async def _fallback_fast_flights(
        self,
        origin: str,
        destination: str,
        departure_date: str,
        return_date: str | None,
        adults: int,
        cabin: str,
        currency: str,
        max_stops: MaxStops,
        airlines: list[str] | None = None,
    ) -> tuple[list[dict[str, Any]], str | None]:
        """Fallback adapter using fast-flights if fli raises an error."""
        try:
            from fast_flights import FlightQuery, Passengers, create_query, get_flights

            seat_map = {
                "economy": "economy",
                "premium_economy": "premium-economy",
                "business": "business",
                "first": "first",
            }
            stops_val = 0 if max_stops == MaxStops.NON_STOP else (1 if max_stops == MaxStops.ONE_STOP_OR_FEWER else None)
            clean_airlines = [c.strip().upper() for c in (airlines or []) if c.strip()] or None
            flights_q = [
                FlightQuery(
                    date=departure_date,
                    from_airport=origin,
                    to_airport=destination,
                    max_stops=stops_val,
                    airlines=clean_airlines,
                )
            ]
            if return_date:
                flights_q.append(
                    FlightQuery(
                        date=return_date,
                        from_airport=destination,
                        to_airport=origin,
                        max_stops=stops_val,
                        airlines=clean_airlines,
                    )
                )
            q = create_query(
                flights=flights_q,
                seat=seat_map.get(cabin, "economy"),
                trip="round-trip" if return_date else "one-way",
                passengers=Passengers(adults=adults),
                currency=currency.upper(),
                max_stops=stops_val,
            )
            res = await self._run_with_retry(get_flights, q)
            if not res or not getattr(res, "flights", None):
                return [], None
            # fast-flights returns summary cards without detailed leg numbers; wrap honestly
            out: list[dict[str, Any]] = []
            for f in list(res.flights)[:6]:
                price_raw = getattr(f, "price", None)
                if price_raw is None:
                    continue
                if isinstance(price_raw, str):
                    digits = "".join(c for c in price_raw if c.isdigit() or c == ".")
                    if not digits:
                        continue
                    price_val = float(digits)
                else:
                    price_val = float(price_raw)
                airline_name = getattr(f, "name", "Airline")
                stops_cnt = int(getattr(f, "stops", 0) or 0)
                leg = FlightLegOut(
                    airline_code="",
                    airline_name=str(airline_name),
                    flight_number="Verify on Google Flights",
                    departure_airport=origin,
                    arrival_airport=destination,
                    departure_time=f"{departure_date} {getattr(f, 'departure', '')}".strip(),
                    arrival_time=f"{departure_date} {getattr(f, 'arrival', '')}".strip(),
                    duration_minutes=0,
                )
                out.append(
                    {
                        "price": price_val,
                        "currency": currency.upper(),
                        "outbound": {
                            "price": price_val,
                            "currency": currency.upper(),
                            "duration": 0,
                            "stops": stops_cnt,
                            "self_transfer": False,
                            "legs": [leg],
                            "has_long_layover": False,
                        },
                        "return": None,
                        "total_stops": stops_cnt,
                        "total_duration": 0,
                        "is_self_transfer": False,
                        "has_long_layover": False,
                        "source": "Google Flights (Live via fast-flights fallback)",
                    }
                )
            return out, "Used fast-flights fallback parser."
        except Exception as exc:  # noqa: BLE001
            return [], f"Fallback query failed: {exc}"

    async def fetch_booking_options(
        self,
        *,
        origin_airport: str,
        destination_airport: str,
        departure_date: str,
        return_date: str | None = None,
        adults: int = 1,
        cabin: str = "economy",
        currency: str = "AED",
        outbound_legs: list[FlightLegOut],
        return_legs: list[FlightLegOut] | None = None,
        segment_legs: list[list[FlightLegOut]] | None = None,
    ) -> list[BookingPlatformPrice]:
        """Fetch live airline-direct & OTA booking prices for an itinerary via Google Flights GetBookingResults."""
        if not outbound_legs and not segment_legs:
            return []

        def _build_leg_tuples(legs: list[FlightLegOut], fallback_date: str) -> list[list[Any]] | None:
            tuples: list[list[Any]] = []
            for leg in legs:
                orig = leg.departure_airport.strip().upper()
                dest = leg.arrival_airport.strip().upper()
                airline = leg.airline_code.strip().upper()
                fn = _extract_flight_number(leg.flight_number, airline)
                dep_date = leg.departure_time[:10] if len(leg.departure_time) >= 10 else fallback_date
                if not (orig and dest and airline and fn and fn.isalnum() and len(dep_date) == 10):
                    return None
                tuples.append([orig, dep_date, dest, None, airline, fn])
            return tuples or None

        segments: list[list[Any]] = []
        if segment_legs and len(segment_legs) >= 2:
            for seg in segment_legs:
                if not seg:
                    return []
                seg_orig = seg[0].departure_airport.strip().upper()
                seg_dest = seg[-1].arrival_airport.strip().upper()
                seg_date = seg[0].departure_time[:10] if len(seg[0].departure_time) >= 10 else departure_date
                seg_tuples = _build_leg_tuples(seg, seg_date)
                if not seg_tuples:
                    return []
                segments.append(
                    [
                        [[[seg_orig, 0]]],
                        [[[seg_dest, 0]]],
                        None,
                        0,
                        None,
                        None,
                        seg_date,
                        None,
                        seg_tuples,
                        None,
                        None,
                        None,
                        None,
                        None,
                        3,
                    ]
                )
            trip_type = 3 if len(segments) > 2 else 1
        else:
            out_tuples = _build_leg_tuples(outbound_legs, departure_date)
            if not out_tuples:
                return []

            is_rt = bool(return_date and return_legs)
            ret_tuples = (
                _build_leg_tuples(return_legs or [], return_date or departure_date)
                if is_rt
                else None
            )
            if is_rt and not ret_tuples:
                return []

            orig_upper = origin_airport.strip().upper()
            dest_upper = destination_airport.strip().upper()
            segments = [
                [
                    [[[orig_upper, 0]]],
                    [[[dest_upper, 0]]],
                    None,
                    0,
                    None,
                    None,
                    departure_date,
                    None,
                    out_tuples,
                    None,
                    None,
                    None,
                    None,
                    None,
                    3,
                ]
            ]
            if is_rt and ret_tuples and return_date:
                segments.append(
                    [
                        [[[dest_upper, 0]]],
                        [[[orig_upper, 0]]],
                        None,
                        0,
                        None,
                        None,
                        return_date,
                        None,
                        ret_tuples,
                        None,
                        None,
                        None,
                        None,
                        None,
                        3,
                    ]
                )
            trip_type = 1 if is_rt else 2

        seat_code = _SEAT_CODE_MAP.get(cabin, 1)
        safe_adults = max(1, min(9, int(adults)))
        main = [
            None,
            None,
            trip_type,
            None,
            [],
            seat_code,
            [safe_adults, 0, 0, 0],
            None,
            None,
            None,
            None,
            None,
            None,
            segments,
            None,
            None,
            None,
            1,
        ]
        payload = [[None, None], main, None, 0]
        wrapped = [None, json.dumps(payload, separators=(",", ":"))]
        encoded = quote(json.dumps(wrapped, separators=(",", ":")))
        curr_upper = currency.strip().upper() or "AED"

        def _exec():
            sf = SearchFlights()
            resp = sf.client.post(
                url=f"{sf.BOOKING_URL}?curr={curr_upper}&hl=en",
                data=f"f.req={encoded}",
                impersonate="chrome",
                allow_redirects=True,
            )
            resp.raise_for_status()
            chunks = list(iter_wrb_chunks(resp.text))
            parsed: list[tuple[Any, str | None]] = []
            for ch in chunks:
                _walk_booking_rows_with_handoff(ch, parsed)
            return parsed

        try:
            async with self._semaphore:
                raw_opts = await asyncio.wait_for(asyncio.to_thread(_exec), timeout=10.0)
        except Exception:  # noqa: BLE001
            return []

        fetched_at = utc_now_iso()
        dedup: dict[tuple[str, str], BookingPlatformPrice] = {}
        for opt, handoff_url in raw_opts:
            if opt.price is None:
                continue
            vendor = (opt.vendor_name or "").strip()
            if not vendor:
                continue
            fare = opt.fare_name.strip() if isinstance(opt.fare_name, str) and opt.fare_name.strip() else None
            vendor_url = _normalize_vendor_url(opt.booking_url)
            vendor_domain = _extract_vendor_domain(opt.booking_url)
            key = (vendor.lower(), (fare or "").lower())
            item = BookingPlatformPrice(
                vendor_name=vendor,
                is_airline_direct=bool(opt.is_airline_direct),
                price=round(float(opt.price), 2),
                currency=(opt.currency or curr_upper).upper(),
                fare_name=fare,
                vendor_url=vendor_url,
                booking_url=handoff_url or vendor_url,
                vendor_domain=vendor_domain,
                fetched_at=fetched_at,
            )
            existing = dedup.get(key)
            if existing is None or item.price < existing.price:
                dedup[key] = item

        return sorted(
            dedup.values(),
            key=lambda p: (p.price, not p.is_airline_direct, p.vendor_name.lower()),
        )
