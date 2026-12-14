"""Tests for multi-platform booking prices, vendor URL normalization, and meal/add-on extras."""

from __future__ import annotations

import asyncio

from backend.baggage import get_carrier_extras
from backend.google_flights_client import (
    _extract_booking_handoff_url,
    _extract_vendor_domain,
    _normalize_vendor_url,
)
from backend.models import (
    BookingPlatformPrice,
    FlightLegOut,
    FlightOption,
    SearchRequest,
    TrueCostBreakdown,
)
from backend.optimizer import _enrich_options_with_platform_prices


def test_normalize_vendor_url_handles_truncated_domains() -> None:
    assert _normalize_vendor_url("www.easemytrip.com/...") == "https://www.easemytrip.com/"
    assert _normalize_vendor_url("https://ae-en.mytrip.com/...") == "https://ae-en.mytrip.com/"
    assert _normalize_vendor_url("  ") is None
    assert _normalize_vendor_url(None) is None
    assert _extract_vendor_domain("ae-en.mytrip.com/...") == "ae-en.mytrip.com"
    assert _extract_vendor_domain(None) is None


def test_extract_booking_handoff_url_builds_google_clk_link() -> None:
    sample_row = [
        0,
        [["MT", "Mytrip", None, False]],
        None,
        [["IX", "536"]],
        False,
        [
            "ae-en.mytrip.com/...",
            None,
            ["https://www.google.com/travel/clk/f", [["u", "abc123token"]]],
        ],
    ]
    assert (
        _extract_booking_handoff_url(sample_row)
        == "https://www.google.com/travel/clk/f?u=abc123token"
    )
    assert _extract_booking_handoff_url([0, [], None, []]) is None


def test_get_carrier_extras_distinguishes_full_service_and_lccs() -> None:
    ek = get_carrier_extras(["EK"])
    assert ek.meal_policy == "included"
    assert "Hot meals" in ek.meal_summary
    assert ek.meal_title == "Complimentary hot meal"
    assert ek.seat_title == "Free at check-in"

    ix = get_carrier_extras(["IX"])
    assert ix.meal_policy == "paid_addon"
    assert "Gourmair" in ix.meal_summary
    assert ix.meal_title == "Paid add-on (Gourmair)"
    assert ix.seat_title == "Paid advance · Free check-in"

    g9 = get_carrier_extras(["G9"])
    assert g9.meal_policy == "paid_addon"
    assert "SkyCafe" in g9.meal_summary
    assert g9.meal_title == "Paid add-on (SkyCafe)"

    unknown = get_carrier_extras(["ZZ"])
    assert unknown.meal_policy == "varies"
    assert unknown.meal_title == "Varies by fare family"


def _make_sample_option(opt_id: str, airline_code: str, airline_name: str, flight_no: str, fare: float) -> FlightOption:
    return FlightOption(
        id=opt_id,
        rank=1 if fare == 600 else 2,
        angle_tag="Exact Dates",
        route_label="SHJ → COK",
        origin_airport="SHJ",
        destination_airport="COK",
        departure_date="2027-01-18",
        return_date=None,
        outbound_legs=[
            FlightLegOut(
                airline_code=airline_code,
                airline_name=airline_name,
                flight_number=flight_no,
                departure_airport="SHJ",
                arrival_airport="COK",
                departure_time="2027-01-18 14:00",
                arrival_time="2027-01-18 19:35",
                duration_minutes=245,
            )
        ],
        total_stops=0,
        total_duration_minutes=245,
        airlines=[airline_name],
        airline_codes=[airline_code],
        fetched_at="2026-12-11T10:00:00+00:00",
        google_flights_url="https://www.google.com/travel/flights",
        true_cost=TrueCostBreakdown(
            base_fare=fare,
            base_fare_currency="AED",
            estimated_bag_fee=85.0,
            estimated_true_total=fare + 85.0,
        ),
        score=fare + 85.0,
    )


def test_enrich_options_with_platform_prices_promotes_cheaper_online_platform() -> None:
    opt_a = _make_sample_option("opt-a", "IX", "Air India Express", "IX 536", 600.0)
    opt_b = _make_sample_option("opt-b", "G9", "Air Arabia", "G9 421", 620.0)

    class FakeClient:
        async def fetch_booking_options(self, **kwargs):
            fn = kwargs["outbound_legs"][0].flight_number
            if fn == "G9 421":
                return [
                    BookingPlatformPrice(
                        vendor_name="EaseMyTrip",
                        is_airline_direct=False,
                        price=540.0,
                        currency="AED",
                        vendor_url="https://www.easemytrip.com/",
                        fetched_at="2026-12-11T10:00:05+00:00",
                    ),
                    BookingPlatformPrice(
                        vendor_name="Air Arabia",
                        is_airline_direct=True,
                        price=620.0,
                        currency="AED",
                        vendor_url="https://www.airarabia.com/",
                        fetched_at="2026-12-11T10:00:05+00:00",
                    ),
                ]
            return [
                BookingPlatformPrice(
                    vendor_name="Air India Express",
                    is_airline_direct=True,
                    price=600.0,
                    currency="AED",
                    fetched_at="2026-12-11T10:00:05+00:00",
                )
            ]

    top = [opt_a, opt_b]
    all_opts = [opt_a, opt_b]
    req = SearchRequest(
        trip_type="one-way",
        origin="SHJ",
        destination="COK",
        departure_date="2027-01-18",
        currency="AED",
    )

    asyncio.run(
        _enrich_options_with_platform_prices(
            top_options=top,
            all_sorted=all_opts,
            client=FakeClient(),
            request=req,
        )
    )

    assert top[0].id == "opt-b"
    assert top[0].rank == 1
    assert top[0].true_cost.base_fare == 540.0
    assert top[0].true_cost.estimated_true_total == 625.0
    assert top[0].cheapest_platform == "EaseMyTrip"
    assert top[0].platform_prices_loaded is True
    assert "EaseMyTrip (Online Platform · Live)" in top[0].booking_source
