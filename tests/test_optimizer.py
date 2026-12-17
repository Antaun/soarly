"""Unit tests for Soarly true-cost calculations, layover guardrails, and optimization workflow."""

from __future__ import annotations

import asyncio

from backend.baggage import audit_baggage
from backend.models import AppSettings, FlightLegOut, SearchRequest
from backend.optimizer import (
    apply_long_layover_guardrail,
    run_optimization,
    _build_option_from_raw,
)


def _make_leg(
    code: str,
    name: str,
    fn: str,
    dep: str,
    arr: str,
    dep_time: str,
    arr_time: str,
    dur: int,
    layover: int | None = None,
    overnight: bool = False,
) -> FlightLegOut:
    return FlightLegOut(
        airline_code=code,
        airline_name=name,
        flight_number=fn,
        departure_airport=dep,
        arrival_airport=arr,
        departure_time=dep_time,
        arrival_time=arr_time,
        duration_minutes=dur,
        layover_after_minutes=layover,
        is_overnight_layover=overnight,
    )


def test_estimated_bag_fees_off_by_default_keeps_exact_live_fare_and_honors_overrides():
    settings = AppSettings()
    assert settings.defaults.include_estimated_bag_fees is False

    # With estimates OFF, Air Arabia (G9) does not add guessed 90 AED fee
    g9_off = audit_baggage(
        ["G9"],
        required_kg=20,
        is_round_trip=False,
        adults=1,
        currency="AED",
        include_estimated_fees=False,
    )
    assert g9_off["estimated_bag_fee"] == 0.0
    assert "bag extra" in g9_off["bag_fee_note"].lower()

    # Custom per-airline overrides still apply even when estimates are OFF
    g9_custom = audit_baggage(
        ["G9"],
        required_kg=20,
        is_round_trip=False,
        adults=1,
        currency="AED",
        custom_fees_aed={"G9": 125.0},
        include_estimated_fees=False,
    )
    assert g9_custom["estimated_bag_fee"] == 125.0


def test_baggage_audit_adds_20kg_fee_for_air_arabia_and_flags_underseat_wizz():
    g9 = audit_baggage(["G9"], required_kg=20, is_round_trip=True, adults=1, currency="AED")
    assert g9["estimated_bag_fee"] == 180.0  # 90 AED/way * 2
    assert g9["is_underseat_only"] is False

    wizz = audit_baggage(["5W"], required_kg=20, is_round_trip=True, adults=1, currency="AED")
    assert wizz["is_underseat_only"] is True
    assert wizz["estimated_bag_fee"] == 370.0  # 185 AED/way * 2
    assert any("UNDERSEAT BAG ONLY" in c for c in wizz["caveats"])

    ek = audit_baggage(["EK"], required_kg=20, is_round_trip=True, adults=1, currency="AED")
    assert ek["estimated_bag_fee"] == 0.0
    assert ek["is_underseat_only"] is False


def test_true_cost_audit_includes_nearby_ground_transfer():
    settings = AppSettings()
    settings.defaults.include_estimated_bag_fees = True
    req = SearchRequest(
        trip_type="round-trip",
        origin="SHJ",
        destination="COK",
        departure_date="2027-01-12",
        return_date="2027-01-19",
        currency="AED",
        baggage_kg=20,
    )
    raw = {
        "price": 1000.0,
        "currency": "AED",
        "outbound": {
            "price": 1000.0,
            "currency": "AED",
            "duration": 240,
            "stops": 0,
            "self_transfer": False,
            "legs": [_make_leg("FZ", "flydubai", "FZ 451", "DXB", "COK", "2027-01-12 09:00", "2027-01-12 14:30", 240)],
            "has_long_layover": False,
        },
        "return": {
            "price": 1000.0,
            "currency": "AED",
            "duration": 250,
            "stops": 0,
            "self_transfer": False,
            "legs": [_make_leg("FZ", "flydubai", "FZ 452", "COK", "DXB", "2027-01-19 15:30", "2027-01-19 18:10", 250)],
            "has_long_layover": False,
        },
        "total_stops": 0,
        "total_duration": 490,
        "is_self_transfer": False,
        "has_long_layover": False,
        "source": "Google Flights (Live via fli)",
    }
    opt = _build_option_from_raw(
        raw,
        angle_tag="Nearby Airport",
        origin_airport="DXB",
        destination_airport="COK",
        departure_date="2027-01-12",
        return_date="2027-01-19",
        request=req,
        settings=settings,
        fetched_at="2026-12-08T15:00:00+00:00",
        ground_transfer_aed=150.0,
        ground_transfer_min=40,
    )
    # 1000 base + 220 (110*2) FZ 20kg bag + 150 DXB RT ground transfer = 1370
    assert opt.true_cost.base_fare == 1000.0
    assert opt.true_cost.estimated_bag_fee == 220.0
    assert opt.true_cost.ground_transfer_cost == 150.0
    assert opt.true_cost.estimated_true_total == 1370.0
    assert opt.airline_booking_url == "https://www.flydubai.com/en/"
    assert opt.google_flights_url.startswith("https://www.google.com/travel/flights/booking?tfs=")
    assert "curr=AED" in opt.google_flights_url


def test_long_layover_guardrail_suppresses_unless_over_30_pct_savings():
    settings = AppSettings()
    req = SearchRequest(
        trip_type="one-way",
        origin="SHJ",
        destination="IST",
        departure_date="2027-01-15",
        currency="AED",
        include_layovers=True,
    )

    def _mk(price: float, long_layover: bool, fn: str):
        raw = {
            "price": price,
            "currency": "AED",
            "outbound": {
                "price": price,
                "currency": "AED",
                "duration": 300,
                "stops": 1 if long_layover else 0,
                "self_transfer": False,
                "legs": [_make_leg("EK", "Emirates", fn, "DXB", "IST", "2027-01-15 10:00", "2027-01-15 15:00", 300, 360 if long_layover else None, long_layover)],
                "has_long_layover": long_layover,
            },
            "return": None,
            "total_stops": 1 if long_layover else 0,
            "total_duration": 300,
            "is_self_transfer": False,
            "has_long_layover": long_layover,
            "source": "Google Flights (Live via fli)",
        }
        return _build_option_from_raw(
            raw,
            angle_tag="Exact Dates",
            origin_airport="DXB",
            destination_airport="IST",
            departure_date="2027-01-15",
            return_date=None,
            request=req,
            settings=settings,
            fetched_at="2026-12-08T15:00:00+00:00",
        )

    compliant = _mk(1000.0, False, "EK 121")
    not_cheap_enough = _mk(750.0, True, "EK 123")  # 25% savings -> suppressed
    huge_savings = _mk(650.0, True, "EK 125")  # 35% savings -> kept

    kept, suppressed = apply_long_layover_guardrail([compliant, not_cheap_enough, huge_savings], 30.0)
    assert suppressed == 1
    assert len(kept) == 2
    assert any(o.layover_savings_pct == 35.0 for o in kept)


class _StubClient:
    async def search_flights(self, origin, destination, departure_date, return_date=None, **kwargs):
        if return_date:
            # Round trip on SHJ -> COK costs 1600
            return (
                [
                    {
                        "price": 1600.0,
                        "currency": "AED",
                        "outbound": {
                            "price": 1600.0,
                            "currency": "AED",
                            "duration": 240,
                            "stops": 0,
                            "self_transfer": False,
                            "legs": [_make_leg("IX", "Air India Express", "IX 536", origin, destination, f"{departure_date} 14:00", f"{departure_date} 19:30", 240)],
                            "has_long_layover": False,
                        },
                        "return": {
                            "price": 1600.0,
                            "currency": "AED",
                            "duration": 250,
                            "stops": 0,
                            "self_transfer": False,
                            "legs": [_make_leg("IX", "Air India Express", "IX 535", destination, origin, f"{return_date} 10:00", f"{return_date} 12:50", 250)],
                            "has_long_layover": False,
                        },
                        "total_stops": 0,
                        "total_duration": 490,
                        "is_self_transfer": False,
                        "has_long_layover": False,
                        "source": "Google Flights (Live via fli)",
                    }
                ],
                None,
            )
        # One-way legs on different carriers (IX outbound 650 + G9 return 600 = 1250)
        if origin == "SHJ":
            return (
                [
                    {
                        "price": 650.0,
                        "currency": "AED",
                        "outbound": {
                            "price": 650.0,
                            "currency": "AED",
                            "duration": 240,
                            "stops": 0,
                            "self_transfer": False,
                            "legs": [_make_leg("IX", "Air India Express", "IX 536", origin, destination, f"{departure_date} 14:00", f"{departure_date} 19:30", 240)],
                            "has_long_layover": False,
                        },
                        "return": None,
                        "total_stops": 0,
                        "total_duration": 240,
                        "is_self_transfer": False,
                        "has_long_layover": False,
                        "source": "Google Flights (Live via fli)",
                    }
                ],
                None,
            )
        return (
            [
                {
                    "price": 600.0,
                    "currency": "AED",
                    "outbound": {
                        "price": 600.0,
                        "currency": "AED",
                        "duration": 250,
                        "stops": 0,
                        "self_transfer": False,
                        "legs": [_make_leg("G9", "Air Arabia", "G9 427", origin, destination, f"{departure_date} 04:00", f"{departure_date} 06:50", 250)],
                        "has_long_layover": False,
                    },
                    "return": None,
                    "total_stops": 0,
                    "total_duration": 250,
                    "is_self_transfer": False,
                    "has_long_layover": False,
                    "source": "Google Flights (Live via fli)",
                }
            ],
            None,
        )

    async def search_dates(self, **kwargs):
        return [], None


def test_mixed_carrier_split_oneway_flags_self_transfer():
    settings = AppSettings()
    req = SearchRequest(
        trip_type="round-trip",
        origin="SHJ",
        destination="COK",
        departure_date="2027-01-12",
        return_date="2027-01-19",
        currency="AED",
        scan_date_shifts=False,
        scan_nearby_airports=False,
        scan_split_oneways=True,
    )
    res = asyncio.run(run_optimization(req, settings, client=_StubClient()))
    assert res.split_comparison is not None
    assert res.split_comparison.available is True
    assert res.split_comparison.is_mixed_carrier is True
    split_opts = [o for o in res.all_options if o.angle_tag == "Split 2× One-Way"]
    assert split_opts
    assert split_opts[0].is_self_transfer is True
    assert any("Separate unprotected self-transfer" in c for c in split_opts[0].caveats)


def test_search_dates_handles_one_way_single_element_tuple(monkeypatch):
    from datetime import datetime
    from fli.search.dates import DatePrice, SearchDates
    from backend.google_flights_client import GoogleFlightsClient

    def _fake_search(self, filters, currency=None, language=None, country=None):
        return [
            DatePrice(date=(datetime(2027, 1, 12),), price=450.0, currency="AED"),
            DatePrice(
                date=(datetime(2027, 1, 13), datetime(2027, 1, 20)),
                price=900.0,
                currency="AED",
            ),
        ]

    monkeypatch.setattr(SearchDates, "search", _fake_search)
    client = GoogleFlightsClient()
    rows, warn = asyncio.run(
        client.search_dates(
            origin="SHJ",
            destination="COK",
            from_date="2027-01-10",
            to_date="2027-01-15",
            trip_duration_days=None,
            currency="AED",
        )
    )
    assert warn is None
    assert len(rows) == 2
    assert rows[0]["departure_date"] == "2027-01-12"
    assert rows[0]["return_date"] is None
    assert rows[1]["departure_date"] == "2027-01-13"
    assert rows[1]["return_date"] == "2027-01-20"


def test_airline_resolution_search_and_optimizer_passthrough():
    from fli.models import Airline
    from backend.baggage import resolve_airline, search_airlines

    assert resolve_airline("G9") == Airline.G9
    assert resolve_airline("6E") == Airline._6E
    assert resolve_airline("5W") == Airline._5W
    assert resolve_airline("3L") == Airline._3L

    matches = search_airlines("arabia")
    assert any(m["code"] == "G9" and "Air Arabia" in m["name"] for m in matches)

    captured_airlines = []

    class _RecordingClient(_StubClient):
        async def search_flights(self, origin, destination, departure_date, return_date=None, **kwargs):
            captured_airlines.append(kwargs.get("airlines"))
            return await super().search_flights(origin, destination, departure_date, return_date=return_date, **kwargs)

    req = SearchRequest(
        trip_type="one-way",
        origin="SHJ",
        destination="COK",
        departure_date="2027-01-12",
        currency="AED",
        airlines=["ix"],
        scan_date_shifts=False,
        scan_nearby_airports=False,
    )
    res = asyncio.run(run_optimization(req, AppSettings(), client=_RecordingClient()))
    assert captured_airlines == [["IX"]]
    assert len(res.top_options) == 1
    assert res.top_options[0].airline_codes == ["IX"]


def test_conservative_lite_buffer_and_custom_bag_fee_overrides():
    # Conservative buffer ON adds 85 AED/way (170 AED RT) for IX Xpress Lite
    ix_buf_on = audit_baggage(
        ["IX"],
        required_kg=20,
        is_round_trip=True,
        adults=1,
        currency="AED",
        conservative_basic_buffer=True,
    )
    assert ix_buf_on["estimated_bag_fee"] == 170.0
    assert any("Xpress Lite" in c for c in ix_buf_on["caveats"])

    # Conservative buffer OFF leaves IX at 0 AED
    ix_buf_off = audit_baggage(
        ["IX"],
        required_kg=20,
        is_round_trip=True,
        adults=1,
        currency="AED",
        conservative_basic_buffer=False,
    )
    assert ix_buf_off["estimated_bag_fee"] == 0.0

    # Explicit custom override to 0 wins even when buffer is ON
    ix_override_zero = audit_baggage(
        ["IX"],
        required_kg=20,
        is_round_trip=True,
        adults=1,
        currency="AED",
        custom_fees_aed={"IX": 0.0},
        conservative_basic_buffer=True,
    )
    assert ix_override_zero["estimated_bag_fee"] == 0.0
    assert "Custom" in ix_override_zero["bag_fee_note"]

    # Explicit custom override to 120 wins over buffer and default add-on
    ix_override_120 = audit_baggage(
        ["IX"],
        required_kg=20,
        is_round_trip=True,
        adults=1,
        currency="AED",
        custom_fees_aed={"IX": 120.0},
        conservative_basic_buffer=True,
    )
    assert ix_override_120["estimated_bag_fee"] == 240.0

    g9_override_50 = audit_baggage(
        ["G9"],
        required_kg=20,
        is_round_trip=True,
        adults=1,
        currency="AED",
        custom_fees_aed={"G9": 50.0},
    )
    assert g9_override_50["estimated_bag_fee"] == 100.0


def test_google_flights_booking_deep_link_and_fallback():
    from backend.google_flights_client import build_google_flights_url

    out_leg = _make_leg("IX", "Air India Express", "IX 536", "SHJ", "COK", "2026-12-31 14:00", "2026-12-31 19:35", 245)
    ret_leg = _make_leg("IX", "Air India Express", "IX 535", "COK", "SHJ", "2027-01-07 10:00", "2027-01-07 12:50", 250)

    oneway_url = build_google_flights_url(
        origin="SHJ",
        destination="COK",
        departure_date="2026-12-31",
        currency="AED",
        outbound_legs=[out_leg],
    )
    assert oneway_url.startswith("https://www.google.com/travel/flights/booking?tfs=")
    assert "&curr=AED&hl=en" in oneway_url

    rt_url = build_google_flights_url(
        origin="SHJ",
        destination="COK",
        departure_date="2026-12-31",
        return_date="2027-01-07",
        currency="AED",
        adults=2,
        outbound_legs=[out_leg],
        return_legs=[ret_leg],
    )
    assert rt_url.startswith("https://www.google.com/travel/flights/booking?tfs=")
    assert rt_url != oneway_url

    fallback_url = build_google_flights_url(
        origin="SHJ",
        destination="COK",
        departure_date="2026-12-31",
        currency="AED",
    )
    assert fallback_url.startswith("https://www.google.com/travel/flights?q=")



