"""Duffel REST API v2 client for live checked-baggage & fare-family enrichment."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
import logging

import httpx

from backend.baggage import AED_TO_CURRENCY
from backend.models import FlightOption
from backend.risk import enrich_true_cost_confidence

logger = logging.getLogger(__name__)

DUFFEL_BASE_URL = "https://api.duffel.com"
DUFFEL_VERSION = "v2"


@dataclass(frozen=True)
class DuffelBaggageQuote:
    offer_id: str
    origin: str
    destination: str
    stops: int
    airline_codes: tuple[str, ...]
    flight_numbers: tuple[str, ...]
    fare_brand_name: str | None
    included_carryon_bags: int
    included_checked_bags: int
    included_checked_kg: int | None
    addon_fee_amount: float | None
    addon_fee_currency: str
    addon_weight_kg: int | None
    raw_service_currency: str | None = None
    raw_service_amount: float | None = None


def _normalize_fn(raw: str) -> str:
    return "".join(ch for ch in (raw or "").upper() if ch.isalnum())


def _convert_currency(amount: float, from_currency: str, to_currency: str) -> float:
    src = (from_currency or "USD").upper()
    dst = (to_currency or src).upper()
    if src == dst:
        return round(amount, 2)
    src_per_aed = AED_TO_CURRENCY.get(src)
    dst_per_aed = AED_TO_CURRENCY.get(dst)
    if not src_per_aed or not dst_per_aed:
        return round(amount, 2)
    amount_aed = amount / src_per_aed
    return round(amount_aed * dst_per_aed, 2)


def _duffel_headers(token: str) -> dict[str, str]:
    return {
        "Authorization": f"Bearer {token.strip()}",
        "Duffel-Version": DUFFEL_VERSION,
        "Accept": "application/json",
        "Content-Type": "application/json",
    }


def is_duffel_sandbox_token(token: str | None) -> bool:
    return bool(token and token.strip().startswith("duffel_test_"))


async def test_duffel_token(token: str) -> tuple[bool, str]:
    """Verify a Duffel API token with a zero-quota GET /air/airlines?limit=1 call."""
    clean = (token or "").strip()
    if not clean:
        return False, "Please paste a Duffel API token (duffel_test_... or duffel_live_...)."

    try:
        async with httpx.AsyncClient(timeout=12.0) as client:
            resp = await client.get(
                f"{DUFFEL_BASE_URL}/air/airlines",
                params={"limit": 1},
                headers=_duffel_headers(clean),
            )
    except httpx.TimeoutException:
        return False, "Duffel API check timed out after 12s — check your network and retry."
    except httpx.HTTPError as exc:
        return False, f"Could not reach Duffel API: {exc}"

    if resp.status_code == 200:
        if clean.startswith("duffel_test_"):
            return (
                True,
                "Duffel Test Sandbox token verified (returns Duffel Airways ZZ offers for testing).",
            )
        if clean.startswith("duffel_live_"):
            return (
                True,
                "Duffel Live Production token verified — live airline baggage & fare families ready.",
            )
        return True, "Duffel token verified."

    detail = f"HTTP {resp.status_code}"
    try:
        body = resp.json()
        errors = body.get("errors") or []
        if errors and isinstance(errors, list):
            first = errors[0]
            msg = first.get("message") or first.get("title")
            if msg:
                detail = f"HTTP {resp.status_code}: {msg}"
    except Exception:
        pass
    return False, f"Duffel token check failed ({detail})."


def extract_duffel_baggage_quote(
    offer: dict,
    required_kg: int,
    target_currency: str,
    adults: int = 1,
    is_round_trip: bool = False,
) -> DuffelBaggageQuote | None:
    """Parse included baggage and cheapest qualifying paid checked-bag service from a Duffel offer."""
    slices = offer.get("slices") or []
    if not slices:
        return None

    first_slice = slices[0]
    first_segments = first_slice.get("segments") or []
    if not first_segments:
        return None

    origin = str((first_slice.get("origin") or {}).get("iata_code") or "").upper()
    destination = str((first_slice.get("destination") or {}).get("iata_code") or "").upper()
    if not origin or not destination:
        return None

    total_stops = sum(max(0, len(s.get("segments") or []) - 1) for s in slices)
    fare_brand_name = first_slice.get("fare_brand_name") or None

    airline_codes: list[str] = []
    flight_numbers: list[str] = []
    included_carryon_list: list[int] = []
    included_checked_list: list[int] = []

    for sl in slices:
        for seg in sl.get("segments") or []:
            carrier = (seg.get("marketing_carrier") or seg.get("operating_carrier") or {}).get(
                "iata_code"
            )
            num = seg.get("marketing_carrier_flight_number") or seg.get(
                "operating_carrier_flight_number"
            )
            if carrier:
                c_up = str(carrier).upper()
                if c_up not in airline_codes:
                    airline_codes.append(c_up)
                if num:
                    fn = _normalize_fn(f"{c_up}{num}")
                    if fn and fn not in flight_numbers:
                        flight_numbers.append(fn)

            passengers = seg.get("passengers") or []
            if passengers:
                bags = passengers[0].get("baggages") or []
                carry_qty = sum(
                    int(b.get("quantity") or 0) for b in bags if b.get("type") == "carry_on"
                )
                checked_qty = sum(
                    int(b.get("quantity") or 0) for b in bags if b.get("type") == "checked"
                )
                included_carryon_list.append(carry_qty)
                included_checked_list.append(checked_qty)

    included_carryon = min(included_carryon_list) if included_carryon_list else 0
    included_checked = min(included_checked_list) if included_checked_list else 0
    included_checked_kg = 23 if included_checked >= 1 else 0

    # Parse paid checked-bag services from available_services
    services = offer.get("available_services") or []
    checked_services: list[tuple[float, float, str, int | None, int]] = []
    # tuple: (converted_unit_amount, raw_amount, raw_currency, max_weight_kg, seg_count)
    for svc in services:
        if svc.get("type") != "baggage":
            continue
        meta = svc.get("metadata") or {}
        if meta.get("type") != "checked":
            continue
        try:
            raw_amt = float(svc.get("total_amount"))
        except (TypeError, ValueError):
            continue
        raw_curr = str(svc.get("total_currency") or offer.get("total_currency") or target_currency).upper()
        max_w = meta.get("maximum_weight_kg")
        weight_kg = int(round(float(max_w))) if max_w is not None else None
        seg_ids = svc.get("segment_ids") or []
        converted = _convert_currency(raw_amt, raw_curr, target_currency)
        checked_services.append((converted, raw_amt, raw_curr, weight_kg, len(seg_ids)))

    addon_fee_amount: float | None = None
    addon_weight_kg: int | None = None
    raw_service_currency: str | None = None
    raw_service_amount: float | None = None

    if included_checked == 0 and checked_services:
        qualifying = [
            s for s in checked_services if s[3] is None or s[3] >= required_kg
        ]
        pool = qualifying if qualifying else checked_services
        best = min(pool, key=lambda s: s[0])
        unit_fee, raw_amt, raw_curr, weight_kg, seg_count = best
        # Duffel baggage services are priced per passenger per slice (or direction).
        # If round-trip and service only covers 1 slice, scale by 2 directions; scale by adults.
        total_segments = sum(len(s.get("segments") or []) for s in slices)
        direction_mult = 2 if (is_round_trip and seg_count > 0 and seg_count < total_segments) else 1
        addon_fee_amount = round(unit_fee * direction_mult * max(1, adults), 2)
        addon_weight_kg = weight_kg or max(20, required_kg)
        raw_service_currency = raw_curr
        raw_service_amount = round(raw_amt * direction_mult * max(1, adults), 2)

    return DuffelBaggageQuote(
        offer_id=str(offer.get("id") or ""),
        origin=origin,
        destination=destination,
        stops=total_stops,
        airline_codes=tuple(airline_codes),
        flight_numbers=tuple(flight_numbers),
        fare_brand_name=fare_brand_name,
        included_carryon_bags=included_carryon,
        included_checked_bags=included_checked,
        included_checked_kg=included_checked_kg,
        addon_fee_amount=addon_fee_amount,
        addon_fee_currency=target_currency.upper(),
        addon_weight_kg=addon_weight_kg,
        raw_service_currency=raw_service_currency,
        raw_service_amount=raw_service_amount,
    )


async def fetch_duffel_baggage_quotes(
    token: str,
    origin: str,
    destination: str,
    departure_date: str,
    return_date: str | None,
    adults: int,
    cabin: str,
    required_kg: int,
    target_currency: str,
    max_stops: int | None = None,
    max_offers_to_inspect: int = 6,
) -> list[DuffelBaggageQuote]:
    """Query Duffel for live offers and fetch available checked-baggage services for top unique carriers."""
    clean = (token or "").strip()
    if not clean:
        return []

    slices: list[dict] = [
        {
            "origin": origin.upper(),
            "destination": destination.upper(),
            "departure_date": departure_date,
        }
    ]
    is_round_trip = bool(return_date)
    if return_date:
        slices.append(
            {
                "origin": destination.upper(),
                "destination": origin.upper(),
                "departure_date": return_date,
            }
        )

    payload: dict = {
        "data": {
            "slices": slices,
            "passengers": [{"type": "adult"} for _ in range(max(1, adults))],
            "cabin_class": cabin,
        }
    }
    if max_stops is not None and max_stops >= 0:
        payload["data"]["max_connections"] = max_stops

    headers = _duffel_headers(clean)
    async with httpx.AsyncClient(timeout=15.0) as client:
        req_resp = await client.post(
            f"{DUFFEL_BASE_URL}/air/offer_requests",
            params={"return_offers": "true", "supplier_timeout": "10000"},
            json=payload,
            headers=headers,
        )
        req_resp.raise_for_status()
        offers = (req_resp.json().get("data") or {}).get("offers") or []
        if not offers:
            return []

        # Pick up to `max_offers_to_inspect` cheapest unique (carrier, flight_numbers) offers
        def _offer_price(o: dict) -> float:
            try:
                return float(o.get("total_amount") or 1e9)
            except (TypeError, ValueError):
                return 1e9

        selected: list[dict] = []
        seen_keys: set[str] = set()
        for o in sorted(offers, key=_offer_price):
            oid = o.get("id")
            if not oid:
                continue
            owner_code = str((o.get("owner") or {}).get("iata_code") or "")
            segs = [
                f"{(seg.get('marketing_carrier') or {}).get('iata_code', '')}{seg.get('marketing_carrier_flight_number', '')}"
                for sl in (o.get("slices") or [])
                for seg in (sl.get("segments") or [])
            ]
            sig = f"{owner_code}|{'-'.join(segs)}"
            if sig in seen_keys:
                continue
            seen_keys.add(sig)
            selected.append(o)
            if len(selected) >= max_offers_to_inspect:
                break

        async def _fetch_offer_services(offer_summary: dict) -> dict:
            oid = offer_summary["id"]
            try:
                r = await client.get(
                    f"{DUFFEL_BASE_URL}/air/offers/{oid}",
                    params={"return_available_services": "true"},
                    headers=headers,
                )
                if r.status_code == 200:
                    return (r.json().get("data") or offer_summary)
            except Exception as exc:
                logger.debug("Duffel offer services fetch failed for %s: %s", oid, exc)
            return offer_summary

        detailed_offers = await asyncio.gather(*(_fetch_offer_services(o) for o in selected))

    quotes: list[DuffelBaggageQuote] = []
    for detailed in detailed_offers:
        q = extract_duffel_baggage_quote(
            detailed,
            required_kg=required_kg,
            target_currency=target_currency,
            adults=adults,
            is_round_trip=is_round_trip,
        )
        if q is not None:
            quotes.append(q)
    return quotes


def match_and_apply_duffel_baggage(
    options: list[FlightOption],
    quotes: list[DuffelBaggageQuote],
    required_kg: int,
    is_sandbox: bool = False,
) -> int:
    """Match Google Flights options with Duffel live baggage quotes and update TrueCostBreakdown in place."""
    if not options or not quotes or required_kg <= 0:
        return 0

    source_label = "Duffel Sandbox" if is_sandbox else "Duffel Live"
    matched_count = 0

    for opt in options:
        opt_fns = {
            _normalize_fn(l.flight_number)
            for l in (*opt.outbound_legs, *opt.return_legs)
            if l.flight_number
        }
        opt_codes = {c.upper() for c in opt.airline_codes if c}

        # 1. Exact flight-number match
        best_quote: DuffelBaggageQuote | None = None
        for q in quotes:
            if opt_fns and set(q.flight_numbers) == opt_fns:
                best_quote = q
                break

        # 2. Fallback: same primary airline + route + stop count
        if best_quote is None:
            for q in quotes:
                if (
                    q.origin == opt.origin_airport.upper()
                    and q.destination == opt.destination_airport.upper()
                    and q.stops == opt.total_stops
                    and opt_codes
                    and set(q.airline_codes) == opt_codes
                ):
                    best_quote = q
                    break

        if best_quote is None:
            continue

        tc = opt.true_cost
        tc.bag_fee_verified_live = True
        tc.bag_fee_source = source_label
        tc.bag_fare_brand = best_quote.fare_brand_name

        if best_quote.included_checked_bags >= 1:
            tc.estimated_bag_fee = 0.0
            tc.bag_included_checked_kg = best_quote.included_checked_kg or max(20, required_kg)
            tc.bag_addon_weight_kg = None
            brand_txt = f" ({best_quote.fare_brand_name})" if best_quote.fare_brand_name else ""
            tc.bag_fee_note = (
                f"Verified via {source_label}{brand_txt}: "
                f"{best_quote.included_checked_bags} checked bag included."
            )
            tc.estimated_true_total = round(tc.base_fare + tc.ground_transfer_cost, 2)
            opt.true_cost = enrich_true_cost_confidence(
                tc,
                required_bag_kg=required_kg,
                extras=opt.extras,
                origin_airport=opt.origin_airport,
            )
            matched_count += 1
        elif best_quote.addon_fee_amount is not None:
            tc.estimated_bag_fee = best_quote.addon_fee_amount
            tc.bag_addon_weight_kg = best_quote.addon_weight_kg
            weight_txt = f"{best_quote.addon_weight_kg}kg" if best_quote.addon_weight_kg else f"{required_kg}kg"
            brand_txt = f" · {best_quote.fare_brand_name}" if best_quote.fare_brand_name else ""
            tc.bag_fee_note = (
                f"Live checked bag add-on via {source_label} ({weight_txt}{brand_txt}): "
                f"+{tc.estimated_bag_fee:.0f} {tc.base_fare_currency}."
            )
            tc.estimated_true_total = round(
                tc.base_fare + tc.estimated_bag_fee + tc.ground_transfer_cost, 2
            )
            opt.true_cost = enrich_true_cost_confidence(
                tc,
                required_bag_kg=required_kg,
                extras=opt.extras,
                origin_airport=opt.origin_airport,
            )
            matched_count += 1

    return matched_count
