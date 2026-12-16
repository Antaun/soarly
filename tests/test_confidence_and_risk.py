"""Tests for confidence-based true-cost breakdown, transfer risk engine, and Best Pick guardrail."""

from __future__ import annotations

from backend.models import (
    FlightExtrasOut,
    FlightLegOut,
    FlightOption,
    TrueCostBreakdown,
)
from backend.optimizer import deduplicate_and_select_finalists
from backend.risk import assess_transfer_risk, enrich_true_cost_confidence


def _leg(
    dep: str,
    arr: str,
    fn: str = "EK 530",
    layover_min: int | None = None,
    overnight: bool = False,
) -> FlightLegOut:
    return FlightLegOut(
        airline_code=fn.split()[0],
        airline_name="Test Air",
        flight_number=fn,
        departure_airport=dep,
        arrival_airport=arr,
        departure_time="2026-08-15T10:00:00",
        arrival_time="2026-08-15T14:00:00",
        duration_minutes=240,
        layover_after_minutes=layover_min,
        layover_airport=arr if layover_min else None,
        is_overnight_layover=overnight,
    )


def test_confidence_breakdown_distinguishes_verified_estimated_and_unknown():
    # 1. Full-service carrier at home airport -> 100% verified
    full_service = enrich_true_cost_confidence(
        TrueCostBreakdown(
            base_fare=920.0,
            base_fare_currency="AED",
            base_fare_verified_live=True,
            estimated_bag_fee=0.0,
            bag_included_checked_kg=30,
            bag_fee_note="30kg checked bag included.",
            ground_transfer_cost=0.0,
            estimated_true_total=920.0,
        ),
        required_bag_kg=20,
        origin_airport="DXB",
        requested_origin="DXB",
    )
    assert full_service.cost_completeness_pct == 100
    assert full_service.cost_confidence_label == "100% verified"
    assert full_service.verified_subtotal == 920.0
    assert full_service.estimated_additions == 0.0
    assert all(i.status == "verified" for i in full_service.cost_items)

    # 2. LCC with unverified bag + alternate airport ground transfer
    lcc_alt = enrich_true_cost_confidence(
        TrueCostBreakdown(
            base_fare=540.0,
            base_fare_currency="AED",
            base_fare_verified_live=True,
            estimated_bag_fee=0.0,
            bag_included_checked_kg=0,
            is_underseat_only=True,
            bag_fee_note="Under-seat only; add 20kg at checkout.",
            ground_transfer_cost=150.0,
            ground_transfer_minutes_each_way=40,
            estimated_true_total=690.0,
        ),
        required_bag_kg=20,
        extras=FlightExtrasOut(
            meal_policy="buy_on_board",
            meal_summary="Buy on board",
            seat_selection_policy="Paid seat selection",
            seat_title="Paid seat selection",
        ),
        origin_airport="DXB",
        requested_origin="SHJ",
    )
    assert lcc_alt.cost_completeness_pct == 62  # 55 (verified base) + 0 (unknown bag) + 7.5 (est transfer)
    assert lcc_alt.cost_confidence_label == "Missing bag price · Transfer est."
    assert lcc_alt.verified_subtotal == 540.0
    assert lcc_alt.estimated_additions == 150.0
    statuses = {i.key: i.status for i in lcc_alt.cost_items}
    assert statuses == {
        "base_fare": "verified",
        "checked_baggage": "unknown",
        "ground_transfer": "estimated",
    }
    assert any("checked baggage" in n.lower() for n in lcc_alt.not_included)
    assert any("seat selection" in n.lower() for n in lcc_alt.not_included)

    # 3. Live Duffel bag add-on -> 100% verified with bag included in verified_subtotal
    duffel_live = enrich_true_cost_confidence(
        TrueCostBreakdown(
            base_fare=600.0,
            base_fare_currency="AED",
            base_fare_verified_live=True,
            estimated_bag_fee=120.0,
            bag_fee_verified_live=True,
            bag_fee_source="Duffel Live",
            bag_addon_weight_kg=20,
            ground_transfer_cost=0.0,
            estimated_true_total=720.0,
        ),
        required_bag_kg=20,
        origin_airport="SHJ",
        requested_origin="SHJ",
    )
    assert duffel_live.cost_completeness_pct == 100
    assert duffel_live.verified_subtotal == 720.0
    assert duffel_live.estimated_additions == 0.0


def test_transfer_risk_flags_unprotected_split_airport_change_and_tight_layover():
    # Split ticket with checked bag
    split_risk = assess_transfer_risk(
        outbound_legs=[_leg("SHJ", "COK", "G9 426")],
        return_legs=[_leg("COK", "SHJ", "IX 411")],
        segment_legs=[],
        is_self_transfer=True,
        angle_tag="Split 2× One-Way",
        required_bag_kg=20,
    )
    assert split_risk.level == "high"
    assert split_risk.is_unprotected is True
    assert split_risk.requires_bag_recheck is True
    assert split_risk.requires_immigration_check is True
    codes = {i.code for i in split_risk.items}
    assert {"self_transfer", "bag_recheck", "immigration_transit"}.issubset(codes)

    # Mid-journey airport change (LHR -> LGW) + tight 45m connection
    change_risk = assess_transfer_risk(
        outbound_legs=[
            _leg("DXB", "LHR", "EK 001", layover_min=45),
            _leg("LGW", "JFK", "BA 175"),
        ],
        return_legs=[],
        segment_legs=[],
        is_self_transfer=False,
        required_bag_kg=20,
    )
    assert change_risk.level == "high"
    assert change_risk.requires_airport_change is True
    assert change_risk.has_tight_connection is True
    assert any(i.code == "airport_change" for i in change_risk.items)


def test_best_pick_guardrail_demotes_high_risk_unprotected_option():
    risky_cheap = FlightOption(
        id="opt_risky",
        angle_tag="Split 2× One-Way",
        route_label="SHJ ↔ COK",
        origin_airport="SHJ",
        destination_airport="COK",
        departure_date="2026-08-15",
        return_date="2026-08-22",
        outbound_legs=[_leg("SHJ", "COK", "G9 426")],
        return_legs=[_leg("COK", "SHJ", "IX 411")],
        total_stops=0,
        total_duration_minutes=480,
        airlines=["Air Arabia", "Air India Express"],
        airline_codes=["G9", "IX"],
        fetched_at="2026-07-01T00:00:00Z",
        google_flights_url="https://www.google.com/travel/flights",
        is_self_transfer=True,
        true_cost=TrueCostBreakdown(
            base_fare=500.0,
            base_fare_currency="AED",
            estimated_true_total=500.0,
        ),
        transfer_risk=assess_transfer_risk(
            outbound_legs=[_leg("SHJ", "COK", "G9 426")],
            return_legs=[_leg("COK", "SHJ", "IX 411")],
            segment_legs=[],
            is_self_transfer=True,
            angle_tag="Split 2× One-Way",
        ),
        score=500.0,
    )

    protected = FlightOption(
        id="opt_safe",
        angle_tag="Exact Dates",
        route_label="SHJ ↔ COK",
        origin_airport="SHJ",
        destination_airport="COK",
        departure_date="2026-08-15",
        return_date="2026-08-22",
        outbound_legs=[_leg("SHJ", "COK", "G9 426")],
        return_legs=[_leg("COK", "SHJ", "G9 427")],
        total_stops=0,
        total_duration_minutes=480,
        airlines=["Air Arabia"],
        airline_codes=["G9"],
        fetched_at="2026-07-01T00:00:00Z",
        google_flights_url="https://www.google.com/travel/flights",
        is_self_transfer=False,
        true_cost=TrueCostBreakdown(
            base_fare=640.0,
            base_fare_currency="AED",
            estimated_true_total=640.0,
        ),
        transfer_risk=assess_transfer_risk(
            outbound_legs=[_leg("SHJ", "COK", "G9 426")],
            return_legs=[_leg("COK", "SHJ", "G9 427")],
            segment_legs=[],
            is_self_transfer=False,
            angle_tag="Exact Dates",
        ),
        score=640.0,
    )

    finalists, _ = deduplicate_and_select_finalists([risky_cheap, protected], max_finalists=5)
    assert finalists[0].id == "opt_safe"
    assert finalists[0].rank == 1
    assert finalists[1].id == "opt_risky"
    assert finalists[1].rank == 2
