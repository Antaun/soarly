"""Confidence-based true-cost breakdown and transfer/arrival risk assessment."""

from __future__ import annotations

from backend.models import (
    CostConfidence,
    CostLineItem,
    FlightExtrasOut,
    FlightLegOut,
    RiskSeverity,
    TransferRiskAssessment,
    TransferRiskItem,
    TrueCostBreakdown,
)


def enrich_true_cost_confidence(
    tc: TrueCostBreakdown,
    *,
    required_bag_kg: int = 20,
    extras: FlightExtrasOut | None = None,
    origin_airport: str = "",
    requested_origin: str = "",
    has_custom_bag_override: bool = False,
) -> TrueCostBreakdown:
    """Attach explicit verified / estimated / unknown cost line items and completeness score."""
    curr = tc.base_fare_currency
    items: list[CostLineItem] = []
    not_included: list[str] = []

    # 1. Base airfare
    base_status: CostConfidence = "verified" if tc.base_fare_verified_live else "estimated"
    items.append(
        CostLineItem(
            key="base_fare",
            label="Base airfare",
            amount=round(float(tc.base_fare), 2),
            currency=curr,
            status=base_status,
            note="Live verified fare" if base_status == "verified" else "Estimated base fare",
        )
    )

    # 2. Checked baggage
    bag_note_lower = (tc.bag_fee_note or "").lower()
    is_lite_unverified = (
        not tc.bag_fee_verified_live
        and not tc.is_underseat_only
        and ("may be" in bag_note_lower or "verify" in bag_note_lower)
    )
    bag_status: CostConfidence
    bag_amount: float | None
    bag_item_note: str

    if required_bag_kg <= 0:
        bag_status = "verified"
        bag_amount = 0.0
        bag_item_note = "No checked bag requested"
    elif tc.bag_fee_verified_live:
        bag_status = "verified"
        bag_amount = round(float(tc.estimated_bag_fee), 2)
        src = tc.bag_fee_source or "Live provider"
        bag_item_note = (
            f"Confirmed included ({src})"
            if bag_amount == 0
            else f"Live {tc.bag_addon_weight_kg or required_bag_kg}kg add-on ({src})"
        )
    elif (
        tc.bag_included_checked_kg is not None
        and tc.bag_included_checked_kg >= required_bag_kg
        and not is_lite_unverified
        and tc.estimated_bag_fee == 0
    ):
        bag_status = "verified"
        bag_amount = 0.0
        bag_item_note = f"{tc.bag_included_checked_kg}kg checked bag included in standard fare"
    elif tc.estimated_bag_fee > 0:
        bag_status = "estimated"
        bag_amount = round(float(tc.estimated_bag_fee), 2)
        bag_item_note = (
            "Saved custom airline bag fee override"
            if has_custom_bag_override
            else f"Estimated {required_bag_kg}kg add-on — verify exact fee at checkout"
        )
    else:
        bag_status = "unknown"
        bag_amount = None
        if tc.is_underseat_only:
            bag_item_note = "Under-seat bag only — checked bag fee not returned live"
            not_included.append(f"Unverified {required_bag_kg}kg checked baggage fee (LCC add-on)")
        elif is_lite_unverified:
            bag_item_note = "Cheapest fare may be cabin-only — verify checked bag at checkout"
            not_included.append(f"Potential {required_bag_kg}kg bag fee if cheapest fare is Lite/Basic")
        else:
            bag_item_note = f"Live {required_bag_kg}kg checked bag price not returned by provider"
            not_included.append(f"Unverified {required_bag_kg}kg checked baggage fee")

    items.append(
        CostLineItem(
            key="checked_baggage",
            label=f"Checked baggage ({required_bag_kg}kg)" if required_bag_kg > 0 else "Checked baggage",
            amount=bag_amount,
            currency=curr,
            status=bag_status,
            note=bag_item_note,
        )
    )

    # 3. Ground transfer (home airport = verified 0; alternate airport = estimated)
    is_alternate_origin = bool(
        origin_airport
        and requested_origin
        and origin_airport.strip().upper() != requested_origin.strip().upper()
    )
    if tc.ground_transfer_cost > 0 or is_alternate_origin:
        ground_status: CostConfidence = "estimated"
        ground_amount = round(float(tc.ground_transfer_cost), 2)
        mins = tc.ground_transfer_minutes_each_way
        ground_note = (
            f"Estimated RT transfer to {origin_airport} (~{mins}m each way)"
            if mins > 0
            else f"Estimated RT transfer to {origin_airport}"
        )
        items.append(
            CostLineItem(
                key="ground_transfer",
                label=f"Airport transfer ({origin_airport})",
                amount=ground_amount,
                currency=curr,
                status=ground_status,
                note=ground_note,
            )
        )
    else:
        ground_status = "verified"

    # 4. Documented exclusions (seat selection & meals)
    if extras is not None:
        seat_text = f"{extras.seat_title} {extras.seat_selection_policy}".lower()
        if any(tok in seat_text for tok in ("paid", "fee", "extra", "charge", "check")):
            not_included.append("Optional paid seat selection")
        if extras.meal_policy in ("paid_addon", "buy_on_board"):
            not_included.append("Optional onboard meals & drinks")

    # Verified subtotal vs. estimated additions
    verified_subtotal = round(
        sum(item.amount for item in items if item.status == "verified" and item.amount is not None),
        2,
    )
    estimated_additions = round(
        sum(item.amount for item in items if item.status == "estimated" and item.amount is not None),
        2,
    )

    # Weighted completeness percentage: base 55%, baggage 30%, ground transfer 15%
    def _score_for(status: CostConfidence, weight: float) -> float:
        if status == "verified":
            return weight
        if status == "estimated":
            return weight * 0.5
        return 0.0

    completeness = int(
        round(
            _score_for(base_status, 55.0)
            + _score_for(bag_status, 30.0)
            + _score_for(ground_status, 15.0)
        )
    )
    completeness = max(0, min(100, completeness))

    if completeness == 100:
        confidence_label = "100% verified"
    elif bag_status == "unknown" and ground_status == "estimated":
        confidence_label = "Missing bag price · Transfer est."
    elif bag_status == "unknown":
        confidence_label = "Missing bag price"
    elif bag_status == "estimated" and ground_status == "estimated":
        confidence_label = f"{completeness}% verified · Bag & transfer est."
    elif bag_status == "estimated":
        confidence_label = f"{completeness}% verified · Bag est."
    elif ground_status == "estimated":
        confidence_label = f"{completeness}% verified · Transfer est."
    else:
        confidence_label = f"{completeness}% verified"

    return tc.model_copy(
        update={
            "verified_subtotal": verified_subtotal,
            "estimated_additions": estimated_additions,
            "cost_completeness_pct": completeness,
            "cost_confidence_label": confidence_label,
            "cost_items": items,
            "not_included": not_included,
        }
    )


def _max_severity(a: RiskSeverity, b: RiskSeverity) -> RiskSeverity:
    order = {"low": 0, "moderate": 1, "high": 2}
    return a if order[a] >= order[b] else b


def assess_transfer_risk(
    *,
    outbound_legs: list[FlightLegOut],
    return_legs: list[FlightLegOut],
    segment_legs: list[list[FlightLegOut]],
    is_self_transfer: bool,
    angle_tag: str = "",
    required_bag_kg: int = 20,
    max_layover_hours: float = 5.0,
) -> TransferRiskAssessment:
    """Deterministically evaluate connection, airport-change, self-transfer, and arrival risks."""
    items: list[TransferRiskItem] = []
    level: RiskSeverity = "low"
    requires_airport_change = False
    requires_bag_recheck = False
    requires_immigration_check = False
    has_overnight_layover = False
    has_tight_connection = False

    is_split_ticket = is_self_transfer or angle_tag == "Split 2× One-Way"
    is_unprotected = is_split_ticket

    if is_unprotected:
        level = _max_severity(level, "high")
        requires_immigration_check = True
        items.append(
            TransferRiskItem(
                code="self_transfer",
                severity="high",
                title="Unprotected separate tickets",
                detail=(
                    "Booked as separate itineraries. If the first flight is delayed or cancelled, "
                    "the next airline is not obligated to rebook or refund you."
                ),
            )
        )
        if required_bag_kg > 0:
            requires_bag_recheck = True
            items.append(
                TransferRiskItem(
                    code="bag_recheck",
                    severity="high",
                    title="Checked baggage recheck required",
                    detail=(
                        f"Your {required_bag_kg}kg checked bag will not be transferred automatically. "
                        "You must clear arrivals, collect luggage, and re-check in before cutoff."
                    ),
                )
            )
        items.append(
            TransferRiskItem(
                code="immigration_transit",
                severity="moderate",
                title="Immigration & transit visa check",
                detail=(
                    "Separate tickets may require entering the transit country to re-check bags "
                    "or collect boarding passes — verify passport/visa eligibility."
                ),
            )
        )

    # Inspect leg chains for airport changes, overnight waits, long layovers, and tight connections
    leg_chains: list[list[FlightLegOut]] = (
        [seg for seg in segment_legs if seg]
        if segment_legs
        else [chain for chain in (outbound_legs, return_legs) if chain]
    )
    max_layover_min = max(60.0, float(max_layover_hours) * 60.0)
    seen_codes: set[str] = {it.code for it in items}

    for chain in leg_chains:
        for idx, leg in enumerate(chain):
            next_leg = chain[idx + 1] if idx + 1 < len(chain) else None

            # Mid-journey airport change
            if (
                next_leg is not None
                and leg.arrival_airport
                and next_leg.departure_airport
                and leg.arrival_airport.strip().upper() != next_leg.departure_airport.strip().upper()
            ):
                requires_airport_change = True
                requires_immigration_check = True
                if required_bag_kg > 0:
                    requires_bag_recheck = True
                level = _max_severity(level, "high")
                if "airport_change" not in seen_codes:
                    seen_codes.add("airport_change")
                    items.append(
                        TransferRiskItem(
                            code="airport_change",
                            severity="high",
                            title=f"Airport change ({leg.arrival_airport} → {next_leg.departure_airport})",
                            detail=(
                                f"You arrive at {leg.arrival_airport} and depart from {next_leg.departure_airport}. "
                                "Factor in immigration, baggage claim, and ground transit time."
                            ),
                        )
                    )

            # Overnight layover
            if leg.is_overnight_layover:
                has_overnight_layover = True
                sev: RiskSeverity = "high" if is_unprotected else "moderate"
                level = _max_severity(level, sev)
                if "overnight_layover" not in seen_codes:
                    seen_codes.add("overnight_layover")
                    ap = leg.layover_airport or leg.arrival_airport
                    items.append(
                        TransferRiskItem(
                            code="overnight_layover",
                            severity=sev,
                            title=f"Overnight layover at {ap}",
                            detail=(
                                f"Requires an overnight wait at {ap}. Check airport sleeping facilities, "
                                "hotel cost, and transit visa rules."
                            ),
                        )
                    )
            elif leg.layover_after_minutes is not None and leg.layover_after_minutes > max_layover_min:
                level = _max_severity(level, "moderate")
                if "long_layover" not in seen_codes:
                    seen_codes.add("long_layover")
                    hrs = leg.layover_after_minutes / 60.0
                    ap = leg.layover_airport or leg.arrival_airport
                    items.append(
                        TransferRiskItem(
                            code="long_layover",
                            severity="moderate",
                            title=f"Long layover ({hrs:.1f}h at {ap})",
                            detail=f"Exceeds your {max_layover_hours:g}h layover guardrail.",
                        )
                    )

            # Tight connection check
            if leg.layover_after_minutes is not None and leg.layover_after_minutes > 0:
                tight_threshold = 180 if is_unprotected else 75
                critical_threshold = 120 if is_unprotected else 50
                if leg.layover_after_minutes < tight_threshold:
                    has_tight_connection = True
                    sev = "high" if leg.layover_after_minutes < critical_threshold else "moderate"
                    level = _max_severity(level, sev)
                    if "tight_connection" not in seen_codes:
                        seen_codes.add("tight_connection")
                        ap = leg.layover_airport or leg.arrival_airport
                        items.append(
                            TransferRiskItem(
                                code="tight_connection",
                                severity=sev,
                                title=f"Tight connection ({leg.layover_after_minutes}m at {ap})",
                                detail=(
                                    f"Short {leg.layover_after_minutes}-minute transfer at {ap} leaves little buffer "
                                    "for delays, terminal changes, or security queues."
                                ),
                            )
                        )

    if level == "high":
        if is_unprotected:
            summary = "High risk: unprotected separate tickets — missed connections and bag rechecks are on you."
        elif requires_airport_change:
            summary = "High risk: mid-journey airport change required during connection."
        else:
            summary = "High transfer risk: tight or complex connection — review details carefully."
    elif level == "moderate":
        summary = "Moderate transfer friction: review layover timing before booking."
    else:
        summary = "Protected single-ticket itinerary with no transfer warnings."

    return TransferRiskAssessment(
        level=level,
        is_unprotected=is_unprotected,
        requires_airport_change=requires_airport_change,
        requires_bag_recheck=requires_bag_recheck,
        requires_immigration_check=requires_immigration_check,
        has_overnight_layover=has_overnight_layover,
        has_tight_connection=has_tight_connection,
        summary=summary,
        items=items,
    )
