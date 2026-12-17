"""Currency-independent, normalized deterministic flight scoring engine.

Computes:
    Score = w_p * P + w_t * T + w_b * B + w_r * R

where P (price), T (travel time & stops), B (baggage/cost uncertainty), and
R (itinerary transfer/arrival risk) are each normalized to [0, 1]. Lower is better.
Because every term is dimensionless, rankings are invariant across currencies.
"""

from __future__ import annotations

from backend.baggage import audit_baggage
from backend.models import FlightOption, ScoreBreakdown, ScoringWeights


def normalize_weights(weights: ScoringWeights | None) -> ScoringWeights:
    """Normalize user scoring weights so they sum to 1.0."""
    w = weights or ScoringWeights()
    total = float(w.price + w.time + w.baggage + w.risk)
    if total <= 0:
        return ScoringWeights()
    return ScoringWeights(
        price=round(w.price / total, 4),
        time=round(w.time / total, 4),
        baggage=round(w.baggage / total, 4),
        risk=round(w.risk / total, 4),
    )


def _baggage_penalty(opt: FlightOption) -> float:
    tc = opt.true_cost
    bag_item = next((c for c in tc.cost_items if c.key == "checked_baggage"), None)
    if tc.is_underseat_only and not tc.bag_fee_verified_live:
        return 0.90
    if bag_item is not None:
        if bag_item.status == "unknown":
            return 0.65
        if bag_item.status == "estimated":
            return 0.25
        # Verified baggage; tiny penalty only if ground transfer is estimated
        return 0.10 if tc.cost_completeness_pct < 100 else 0.0
    if tc.cost_completeness_pct >= 100:
        return 0.0
    return round(max(0.0, min(1.0, (100 - tc.cost_completeness_pct) / 100.0)), 4)


def _risk_penalty(opt: FlightOption) -> float:
    risk = opt.transfer_risk
    penalty = 0.0
    if risk.is_unprotected or opt.is_self_transfer:
        penalty += 0.45
    if risk.requires_airport_change:
        penalty += 0.40
    if risk.has_tight_connection:
        penalty += 0.25
    if risk.has_overnight_layover or opt.has_long_or_overnight_layover:
        penalty += 0.25
    return round(min(1.0, penalty), 4)


def _ranking_price(
    opt: FlightOption,
    *,
    adults: int = 1,
    required_kg: int = 20,
) -> tuple[float, float]:
    """Return (effective_ranking_price, added_estimated_bag_fee).

    When estimated bag fees are hidden from the headline fare, add the carrier's
    documented bag estimate (scaled by passenger count) internally so a bag-less
    LCC cannot outrank a cheaper itinerary that already includes checked baggage.
    """
    tc = opt.true_cost
    total = float(tc.estimated_true_total)
    if tc.estimated_bag_fee > 0 or tc.bag_fee_verified_live:
        return total, 0.0
    bag_item = next((c for c in tc.cost_items if c.key == "checked_baggage"), None)
    if bag_item is not None and bag_item.status == "unknown" and opt.airline_codes:
        est = audit_baggage(
            airline_codes=opt.airline_codes,
            required_kg=max(0, int(required_kg)),
            is_round_trip=bool(opt.return_date),
            adults=max(1, int(adults)),
            currency=tc.base_fare_currency or "AED",
            include_estimated_fees=True,
        )
        added = round(float(est.get("estimated_bag_fee") or 0.0), 2)
        return round(total + added, 2), added
    return total, 0.0


def score_flight_options(
    options: list[FlightOption],
    *,
    weights: ScoringWeights | None = None,
    prioritize_nonstop: bool = True,
    adults: int = 1,
    required_kg: int = 20,
) -> list[FlightOption]:
    """Compute normalized [0..100] deterministic scores and breakdowns in-place."""
    if not options:
        return options

    w = normalize_weights(weights)

    price_pairs = [
        _ranking_price(o, adults=adults, required_kg=required_kg) for o in options
    ]
    prices = [p for p, _ in price_pairs]
    added_bags = [b for _, b in price_pairs]
    min_price, max_price = min(prices), max(prices)
    price_span = max_price - min_price

    durations = [
        max(0, int(o.total_duration_minutes)) + 2 * max(0, int(o.true_cost.ground_transfer_minutes_each_way))
        for o in options
    ]
    min_dur, max_dur = min(durations), max(durations)
    dur_span = max_dur - min_dur

    for opt, price, added_bag, dur in zip(options, prices, added_bags, durations):
        p_norm = (price - min_price) / price_span if price_span > 0 else 0.0
        raw_t_norm = (dur - min_dur) / dur_span if dur_span > 0 else 0.0
        if prioritize_nonstop and opt.total_stops > 0:
            stop_bump = min(0.5, 0.25 * opt.total_stops)
            t_norm = min(1.0, raw_t_norm * 0.75 + stop_bump)
        else:
            t_norm = raw_t_norm

        b_pen = _baggage_penalty(opt)
        r_pen = _risk_penalty(opt)

        weighted = (w.price * p_norm) + (w.time * t_norm) + (w.baggage * b_pen) + (w.risk * r_pen)
        score_100 = round(weighted * 100.0, 2)

        parts: list[str] = [
            f"Price {int(round(p_norm * 100))}%",
            f"Time {int(round(t_norm * 100))}%",
            f"Bag {int(round(b_pen * 100))}%",
            f"Risk {int(round(r_pen * 100))}%",
        ]
        opt.score = score_100
        opt.score_breakdown = ScoreBreakdown(
            price_norm=round(p_norm, 4),
            time_norm=round(t_norm, 4),
            baggage_penalty=round(b_pen, 4),
            risk_penalty=round(r_pen, 4),
            weights=w,
            weighted_score=score_100,
            estimated_ranking_bag_fee=added_bag,
            explanation=" · ".join(parts),
        )

    return options
