"""Tests for currency-independent deterministic scoring and explanation-only Gemini AI guardrails."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

from backend import ai_auditor
from backend.models import (
    FlightLegOut,
    FlightOption,
    Recommendations,
    ScoringWeights,
    SearchRequest,
    TransferRiskAssessment,
    TrueCostBreakdown,
)
from backend.risk import enrich_true_cost_confidence
from backend.scoring import score_flight_options


def _make_option(
    opt_id: str,
    price: float,
    currency: str,
    duration_min: int,
    stops: int = 0,
    is_unprotected: bool = False,
    included_checked_kg: int = 20,
) -> FlightOption:
    tc = enrich_true_cost_confidence(
        TrueCostBreakdown(
            base_fare=price,
            base_fare_currency=currency,
            base_fare_verified_live=True,
            estimated_bag_fee=0.0,
            bag_included_checked_kg=included_checked_kg,
            is_underseat_only=(included_checked_kg == 0),
            estimated_true_total=price,
        ),
        required_bag_kg=20,
        origin_airport="SHJ",
        requested_origin="SHJ",
    )
    return FlightOption(
        id=opt_id,
        angle_tag="Exact Dates",
        route_label="SHJ → COK",
        origin_airport="SHJ",
        destination_airport="COK",
        departure_date="2026-08-15",
        outbound_legs=[
            FlightLegOut(
                airline_code="G9",
                airline_name="Air Arabia",
                flight_number="G9 422",
                departure_airport="SHJ",
                arrival_airport="COK",
                departure_time="2026-08-15T13:20:00",
                arrival_time="2026-08-15T18:45:00",
                duration_minutes=duration_min,
            )
        ],
        total_stops=stops,
        total_duration_minutes=duration_min,
        airlines=["Air Arabia"],
        airline_codes=["G9"],
        fetched_at="2026-07-01T00:00:00Z",
        google_flights_url="https://www.google.com/travel/flights",
        is_self_transfer=is_unprotected,
        true_cost=tc,
        transfer_risk=TransferRiskAssessment(
            level="high" if is_unprotected else "low",
            is_unprotected=is_unprotected,
        ),
    )


def test_scoring_is_invariant_across_currencies():
    aed_opts = [
        _make_option("nonstop", 900.0, "AED", 240, stops=0),
        _make_option("onestop", 700.0, "AED", 420, stops=1),
        _make_option("risky", 620.0, "AED", 360, stops=1, is_unprotected=True, included_checked_kg=0),
    ]
    usd_opts = [
        _make_option("nonstop", 900.0 * 0.272, "USD", 240, stops=0),
        _make_option("onestop", 700.0 * 0.272, "USD", 420, stops=1),
        _make_option("risky", 620.0 * 0.272, "USD", 360, stops=1, is_unprotected=True, included_checked_kg=0),
    ]
    inr_opts = [
        _make_option("nonstop", 900.0 * 22.8, "INR", 240, stops=0),
        _make_option("onestop", 700.0 * 22.8, "INR", 420, stops=1),
        _make_option("risky", 620.0 * 22.8, "INR", 360, stops=1, is_unprotected=True, included_checked_kg=0),
    ]

    score_flight_options(aed_opts)
    score_flight_options(usd_opts)
    score_flight_options(inr_opts)

    import pytest

    assert [o.score for o in usd_opts] == pytest.approx([o.score for o in aed_opts], abs=0.5)
    assert [o.score for o in inr_opts] == pytest.approx([o.score for o in aed_opts], abs=0.5)
    assert all(o.score_breakdown is not None for o in aed_opts)


def test_group_search_scales_hidden_bag_estimate_by_adults():
    lcc = _make_option("air_arabia", 3000.0, "AED", 240, stops=0, included_checked_kg=0)
    lcc.return_date = "2027-01-17"
    lcc.airline_codes = ["G9"]

    full_service = _make_option("emirates", 3350.0, "AED", 240, stops=0, included_checked_kg=25)
    full_service.return_date = "2027-01-17"
    full_service.airline_codes = ["EK"]

    score_flight_options([lcc, full_service], adults=3, required_kg=20)

    # 3 adults * 2 legs * 90 AED = 540 AED estimated bag fee -> 3000 + 540 = 3540 > 3350
    assert lcc.score_breakdown is not None
    assert lcc.score_breakdown.estimated_ranking_bag_fee == 540.0
    assert full_service.score_breakdown is not None
    assert full_service.score_breakdown.estimated_ranking_bag_fee == 0.0
    assert full_service.score < lcc.score


def test_configurable_weights_change_ranking_deterministically():
    cheap_slow = _make_option("cheap_slow", 600.0, "AED", 480, stops=1)
    fast_nonstop = _make_option("fast_nonstop", 950.0, "AED", 230, stops=0)

    score_flight_options(
        [cheap_slow, fast_nonstop],
        weights=ScoringWeights(price=0.75, time=0.10, baggage=0.05, risk=0.10),
    )
    assert cheap_slow.score < fast_nonstop.score

    score_flight_options(
        [cheap_slow, fast_nonstop],
        weights=ScoringWeights(price=0.20, time=0.50, baggage=0.15, risk=0.15),
    )
    assert fast_nonstop.score < cheap_slow.score


def test_gemini_cannot_override_deterministic_winning_option_ids(monkeypatch):
    safe_opt = _make_option("opt_safe", 900.0, "AED", 240, stops=0)
    risky_opt = _make_option("opt_risky", 600.0, "AED", 360, stops=1, is_unprotected=True)
    fallback = Recommendations(
        best_overall_option_id="opt_safe",
        best_overall_summary="Deterministic safe winner.",
        cheapest_viable_option_id="opt_safe",
        cheapest_viable_summary="Deterministic cheapest viable.",
        what_to_watch="Verify baggage rules.",
        generated_by="deterministic",
    )

    class FakeInteractions:
        def create(self, **_kwargs):
            # Malicious/erroneous LLM output trying to override the locked winner ID
            return SimpleNamespace(
                output_text=(
                    '{"best_overall_option_id": "opt_risky", '
                    '"cheapest_viable_option_id": "opt_risky", '
                    '"best_overall_summary": "Air Arabia nonstop balances 900 AED true total with zero transfer risk.", '
                    '"cheapest_viable_summary": "Same nonstop remains the lowest protected pick.", '
                    '"what_to_watch": "Check 20kg checked bag rules before checkout."}'
                )
            )

    class FakeClient:
        def __init__(self, **_kwargs):
            self.interactions = FakeInteractions()

    monkeypatch.setattr(ai_auditor.genai, "Client", FakeClient)

    result = asyncio.run(
        ai_auditor.generate_ai_recommendations(
            api_key="AIzaFakeKey",
            request=SearchRequest(origin="SHJ", destination="COK", departure_date="2026-08-15", trip_type="one-way"),
            top_options=[safe_opt, risky_opt],
            date_shifts=[],
            nearby_comparison=[],
            split_comparison=None,
            fallback=fallback,
        )
    )

    # Locked deterministic IDs MUST NOT be overridden
    assert result.best_overall_option_id == "opt_safe"
    assert result.cheapest_viable_option_id == "opt_safe"
    assert "900 AED" in result.best_overall_summary
    assert result.generated_by == "gemini-3.8-flash"
