"""Unit tests for Duffel REST API v2 live baggage parsing and option matching."""

from __future__ import annotations

import asyncio

from backend.duffel_client import (
    extract_duffel_baggage_quote,
    match_and_apply_duffel_baggage,
    test_duffel_token as verify_duffel_token,
)
from backend.models import FlightLegOut, FlightOption, TrueCostBreakdown


def _sample_option(
    opt_id: str,
    airline_code: str,
    airline_name: str,
    flight_number: str,
    base_fare: float,
    origin: str = "DXB",
    dest: str = "LHR",
) -> FlightOption:
    return FlightOption(
        id=opt_id,
        angle_tag="Exact Dates",
        route_label=f"{origin} → {dest}",
        origin_airport=origin,
        destination_airport=dest,
        departure_date="2027-01-18",
        return_date=None,
        outbound_legs=[
            FlightLegOut(
                airline_code=airline_code,
                airline_name=airline_name,
                flight_number=flight_number,
                departure_airport=origin,
                arrival_airport=dest,
                departure_time="2027-01-18 09:00",
                arrival_time="2027-01-18 13:30",
                duration_minutes=450,
            )
        ],
        return_legs=[],
        total_stops=0,
        total_duration_minutes=450,
        airlines=[airline_name],
        airline_codes=[airline_code],
        booking_source="Google Flights (Live)",
        fetched_at="2026-12-14T15:00:00+00:00",
        google_flights_url="https://www.google.com/travel/flights",
        true_cost=TrueCostBreakdown(
            base_fare=base_fare,
            base_fare_currency="AED",
            estimated_bag_fee=0.0,
            estimated_true_total=base_fare,
        ),
    )


def test_extract_duffel_baggage_quote_picks_cheapest_qualifying_paid_checked_bag():
    offer = {
        "id": "off_123",
        "total_currency": "AED",
        "slices": [
            {
                "origin": {"iata_code": "DXB"},
                "destination": {"iata_code": "LHR"},
                "fare_brand_name": "Economy Basic",
                "segments": [
                    {
                        "id": "seg_1",
                        "marketing_carrier": {"iata_code": "BA"},
                        "marketing_carrier_flight_number": "104",
                        "passengers": [
                            {"baggages": [{"type": "carry_on", "quantity": 1}]}
                        ],
                    }
                ],
            }
        ],
        "available_services": [
            {
                "type": "baggage",
                "total_amount": "120.00",
                "total_currency": "AED",
                "segment_ids": ["seg_1"],
                "metadata": {"type": "checked", "maximum_weight_kg": 15},
            },
            {
                "type": "baggage",
                "total_amount": "240.00",
                "total_currency": "AED",
                "segment_ids": ["seg_1"],
                "metadata": {"type": "checked", "maximum_weight_kg": 23},
            },
            {
                "type": "baggage",
                "total_amount": "350.00",
                "total_currency": "AED",
                "segment_ids": ["seg_1"],
                "metadata": {"type": "checked", "maximum_weight_kg": 32},
            },
        ],
    }

    quote = extract_duffel_baggage_quote(
        offer, required_kg=20, target_currency="AED", adults=1, is_round_trip=False
    )
    assert quote is not None
    assert quote.flight_numbers == ("BA104",)
    assert quote.included_checked_bags == 0
    assert quote.addon_weight_kg == 23
    assert quote.addon_fee_amount == 240.0
    assert quote.fare_brand_name == "Economy Basic"


def test_extract_duffel_baggage_quote_detects_included_checked_bag():
    offer = {
        "id": "off_ek",
        "total_currency": "AED",
        "slices": [
            {
                "origin": {"iata_code": "DXB"},
                "destination": {"iata_code": "LHR"},
                "fare_brand_name": "Economy Saver",
                "segments": [
                    {
                        "id": "seg_ek",
                        "marketing_carrier": {"iata_code": "EK"},
                        "marketing_carrier_flight_number": "7",
                        "passengers": [
                            {
                                "baggages": [
                                    {"type": "carry_on", "quantity": 1},
                                    {"type": "checked", "quantity": 1},
                                ]
                            }
                        ],
                    }
                ],
            }
        ],
        "available_services": [],
    }

    quote = extract_duffel_baggage_quote(
        offer, required_kg=20, target_currency="AED", adults=1, is_round_trip=False
    )
    assert quote is not None
    assert quote.included_checked_bags == 1
    assert quote.addon_fee_amount is None


def test_match_and_apply_duffel_baggage_updates_true_cost_and_leaves_unmatched_untouched():
    ba_opt = _sample_option("opt-ba", "BA", "British Airways", "BA 104", base_fare=1750.0)
    ek_opt = _sample_option("opt-ek", "EK", "Emirates", "EK 7", base_fare=2500.0)
    unmatched_opt = _sample_option("opt-g9", "G9", "Air Arabia", "G9 426", base_fare=839.0, origin="SHJ", dest="COK")

    ba_quote = extract_duffel_baggage_quote(
        {
            "id": "off_ba",
            "slices": [
                {
                    "origin": {"iata_code": "DXB"},
                    "destination": {"iata_code": "LHR"},
                    "fare_brand_name": "Economy Basic",
                    "segments": [
                        {
                            "id": "s1",
                            "marketing_carrier": {"iata_code": "BA"},
                            "marketing_carrier_flight_number": "104",
                            "passengers": [{"baggages": [{"type": "carry_on", "quantity": 1}]}],
                        }
                    ],
                }
            ],
            "available_services": [
                {
                    "type": "baggage",
                    "total_amount": "240.00",
                    "total_currency": "AED",
                    "segment_ids": ["s1"],
                    "metadata": {"type": "checked", "maximum_weight_kg": 23},
                }
            ],
        },
        required_kg=20,
        target_currency="AED",
    )
    ek_quote = extract_duffel_baggage_quote(
        {
            "id": "off_ek",
            "slices": [
                {
                    "origin": {"iata_code": "DXB"},
                    "destination": {"iata_code": "LHR"},
                    "fare_brand_name": "Economy Saver",
                    "segments": [
                        {
                            "id": "s2",
                            "marketing_carrier": {"iata_code": "EK"},
                            "marketing_carrier_flight_number": "7",
                            "passengers": [
                                {
                                    "baggages": [
                                        {"type": "carry_on", "quantity": 1},
                                        {"type": "checked", "quantity": 1},
                                    ]
                                }
                            ],
                        }
                    ],
                }
            ],
            "available_services": [],
        },
        required_kg=20,
        target_currency="AED",
    )

    matched = match_and_apply_duffel_baggage(
        [ba_opt, ek_opt, unmatched_opt],
        [q for q in (ba_quote, ek_quote) if q is not None],
        required_kg=20,
        is_sandbox=False,
    )
    assert matched == 2
    assert ba_opt.true_cost.bag_fee_verified_live is True
    assert ba_opt.true_cost.bag_fee_source == "Duffel Live"
    assert ba_opt.true_cost.estimated_bag_fee == 240.0
    assert ba_opt.true_cost.estimated_true_total == 1990.0
    assert ba_opt.true_cost.bag_addon_weight_kg == 23

    assert ek_opt.true_cost.bag_fee_verified_live is True
    assert ek_opt.true_cost.estimated_bag_fee == 0.0
    assert ek_opt.true_cost.estimated_true_total == 2500.0

    assert unmatched_opt.true_cost.bag_fee_verified_live is False
    assert unmatched_opt.true_cost.estimated_true_total == 839.0


def test_duffel_token_rejects_blank_input():
    ok, msg = asyncio.run(verify_duffel_token("   "))
    assert ok is False
    assert "Duffel API token" in msg
