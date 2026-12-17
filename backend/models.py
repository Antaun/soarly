"""Pydantic v2 schemas for Soarly search requests, cost breakdowns, and settings."""

from __future__ import annotations

from typing import Literal
from pydantic import BaseModel, Field


class NearbyAirportConfig(BaseModel):
    code: str
    name: str
    ground_transfer_rt_aed: float = 0.0
    transfer_minutes_each_way: int = 0
    enabled_by_default: bool = True


def default_uae_nearby_airports() -> list[NearbyAirportConfig]:
    return [
        NearbyAirportConfig(
            code="SHJ",
            name="Sharjah International Airport",
            ground_transfer_rt_aed=0.0,
            transfer_minutes_each_way=0,
            enabled_by_default=True,
        ),
        NearbyAirportConfig(
            code="DXB",
            name="Dubai International Airport",
            ground_transfer_rt_aed=150.0,
            transfer_minutes_each_way=40,
            enabled_by_default=True,
        ),
        NearbyAirportConfig(
            code="DWC",
            name="Al Maktoum International Airport",
            ground_transfer_rt_aed=300.0,
            transfer_minutes_each_way=75,
            enabled_by_default=False,
        ),
        NearbyAirportConfig(
            code="AUH",
            name="Zayed International Airport (Abu Dhabi)",
            ground_transfer_rt_aed=480.0,
            transfer_minutes_each_way=105,
            enabled_by_default=False,
        ),
    ]


class ScoringWeights(BaseModel):
    price: float = Field(default=0.45, ge=0.0, le=1.0)
    time: float = Field(default=0.25, ge=0.0, le=1.0)
    baggage: float = Field(default=0.15, ge=0.0, le=1.0)
    risk: float = Field(default=0.15, ge=0.0, le=1.0)


class ScoreBreakdown(BaseModel):
    price_norm: float = 0.0
    time_norm: float = 0.0
    baggage_penalty: float = 0.0
    risk_penalty: float = 0.0
    weights: ScoringWeights = Field(default_factory=ScoringWeights)
    weighted_score: float = 0.0
    estimated_ranking_bag_fee: float = 0.0
    explanation: str = ""


class StandingDefaults(BaseModel):
    origin: str = "SHJ"
    currency: str = "AED"
    cabin: Literal["economy", "premium_economy", "business", "first"] = "economy"
    baggage_kg: int = 20
    prioritize_nonstop: bool = True
    include_layovers: bool = False
    max_stops: int = 1
    max_layover_hours: float = 5.0
    overnight_savings_threshold_pct: float = 30.0
    include_estimated_bag_fees: bool = False
    conservative_basic_bag_buffer: bool = True
    scoring_weights: ScoringWeights = Field(default_factory=ScoringWeights)
    nearby_origin_airports: list[NearbyAirportConfig] = Field(
        default_factory=default_uae_nearby_airports
    )


class AppSettings(BaseModel):
    defaults: StandingDefaults = Field(default_factory=StandingDefaults)
    gemini_api_key: str | None = None
    gemini_key_configured: bool = False
    gemini_key_hint: str | None = None
    gemini_key_from_env: bool = False
    enable_ai_audit: bool = False
    duffel_api_token: str | None = None
    duffel_token_configured: bool = False
    duffel_token_hint: str | None = None
    duffel_token_from_env: bool = False
    enable_duffel_baggage: bool = False
    serpapi_api_key: str | None = None
    serpapi_key_configured: bool = False
    serpapi_key_hint: str | None = None
    serpapi_key_from_env: bool = False
    enable_serpapi_insights: bool = False
    custom_bag_fees_aed: dict[str, float] = Field(default_factory=dict)


class MultiCityLegRequest(BaseModel):
    origin: str
    destination: str
    departure_date: str


class SearchRequest(BaseModel):
    trip_type: Literal["round-trip", "one-way", "multi-city"] = "round-trip"
    origin: str = "SHJ"
    destination: str = ""
    departure_date: str = ""
    return_date: str | None = None
    legs: list[MultiCityLegRequest] = Field(default_factory=list, max_length=6)
    adults: int = Field(default=1, ge=1, le=9)
    cabin: Literal["economy", "premium_economy", "business", "first"] = "economy"
    currency: str = "AED"
    baggage_kg: int = Field(default=20, ge=0, le=40)
    include_layovers: bool = False
    scan_date_shifts: bool = True
    scan_nearby_airports: bool = True
    nearby_origins: list[str] | None = Field(default=None, max_length=10)
    scan_split_oneways: bool = True
    airlines: list[str] = Field(default_factory=list, max_length=25)
    use_ai_audit: bool | None = None


class BookingPlatformPrice(BaseModel):
    vendor_name: str
    is_airline_direct: bool = False
    price: float
    currency: str
    fare_name: str | None = None
    vendor_url: str | None = None
    booking_url: str | None = None
    vendor_domain: str | None = None
    fetched_at: str


class FlightExtrasOut(BaseModel):
    meal_policy: Literal["included", "paid_addon", "buy_on_board", "varies"] = "varies"
    meal_summary: str
    seat_selection_policy: str
    meal_title: str = "Depends on fare"
    meal_detail: str = ""
    seat_title: str = "Check at booking"
    seat_detail: str = ""
    addons_url: str | None = None
    source_note: str = "Carrier policy reference — verify exact add-on pricing at airline checkout."


class FlightLegOut(BaseModel):
    airline_code: str
    airline_name: str
    flight_number: str
    departure_airport: str
    arrival_airport: str
    departure_time: str
    arrival_time: str
    duration_minutes: int
    layover_after_minutes: int | None = None
    layover_airport: str | None = None
    is_overnight_layover: bool = False
    aircraft: str | None = None
    operating_airline: str | None = None
    legroom: str | None = None
    seat_quality: str | None = None
    wifi: bool | None = None
    wifi_tier: str | None = None
    power: bool | None = None
    usb_power: bool | None = None
    power_type: str | None = None
    in_seat_video: bool | None = None
    video_type: str | None = None
    co2_emissions_g: int | None = None


class BookingOptionsRequest(BaseModel):
    origin_airport: str
    destination_airport: str
    departure_date: str
    return_date: str | None = None
    adults: int = Field(default=1, ge=1, le=9)
    cabin: Literal["economy", "premium_economy", "business", "first"] = "economy"
    currency: str = "AED"
    outbound_legs: list[FlightLegOut]
    return_legs: list[FlightLegOut] = Field(default_factory=list)
    segment_legs: list[list[FlightLegOut]] = Field(default_factory=list)


CostConfidence = Literal["verified", "estimated", "unknown"]
RiskSeverity = Literal["low", "moderate", "high"]


class CostLineItem(BaseModel):
    key: str
    label: str
    amount: float | None = None
    currency: str
    status: CostConfidence
    note: str = ""


class TransferRiskItem(BaseModel):
    code: str
    severity: RiskSeverity
    title: str
    detail: str


class TransferRiskAssessment(BaseModel):
    level: RiskSeverity = "low"
    is_unprotected: bool = False
    requires_airport_change: bool = False
    requires_bag_recheck: bool = False
    requires_immigration_check: bool = False
    has_overnight_layover: bool = False
    has_tight_connection: bool = False
    summary: str = "Protected single-ticket itinerary."
    items: list[TransferRiskItem] = Field(default_factory=list)


class TrueCostBreakdown(BaseModel):
    base_fare: float
    base_fare_currency: str
    base_fare_verified_live: bool = True
    estimated_bag_fee: float = 0.0
    bag_fee_verified_live: bool = False
    bag_fee_source: str | None = None
    bag_addon_weight_kg: int | None = None
    bag_fare_brand: str | None = None
    bag_fee_note: str = ""
    bag_included_carryon_kg: int | None = None
    bag_included_checked_kg: int | None = None
    is_underseat_only: bool = False
    estimated_seat_fee: float = 0.0
    ground_transfer_cost: float = 0.0
    ground_transfer_minutes_each_way: int = 0
    estimated_true_total: float
    verified_subtotal: float = 0.0
    estimated_additions: float = 0.0
    cost_completeness_pct: int = 100
    cost_confidence_label: str = "100% verified"
    cost_items: list[CostLineItem] = Field(default_factory=list)
    not_included: list[str] = Field(default_factory=list)
    fx_note: str | None = None


class FlightOption(BaseModel):
    id: str
    rank: int = 0
    angle_tag: str
    route_label: str
    origin_airport: str
    destination_airport: str
    departure_date: str
    return_date: str | None = None
    outbound_legs: list[FlightLegOut]
    return_legs: list[FlightLegOut] = Field(default_factory=list)
    segment_legs: list[list[FlightLegOut]] = Field(default_factory=list)
    total_stops: int
    total_duration_minutes: int
    airlines: list[str]
    airline_codes: list[str]
    booking_source: str = "Google Flights (Live)"
    fetched_at: str
    google_flights_url: str
    airline_booking_url: str | None = None
    airline_baggage_url: str | None = None
    is_self_transfer: bool = False
    has_long_or_overnight_layover: bool = False
    layover_savings_pct: float | None = None
    co2_emissions_g: int | None = None
    co2_emissions_delta_pct: int | None = None
    emissions_tag: str | None = None
    extras: FlightExtrasOut | None = None
    platform_prices: list[BookingPlatformPrice] = Field(default_factory=list)
    platform_prices_loaded: bool = False
    cheapest_platform: str | None = None
    true_cost: TrueCostBreakdown
    transfer_risk: TransferRiskAssessment = Field(default_factory=TransferRiskAssessment)
    caveats: list[str] = Field(default_factory=list)
    badges: list[str] = Field(default_factory=list)
    score: float = 0.0
    score_breakdown: ScoreBreakdown | None = None


class DateShiftPoint(BaseModel):
    departure_date: str
    return_date: str | None = None
    day_of_week: str
    is_midweek: bool
    base_fare: float | None = None
    currency: str
    is_exact_date: bool = False
    savings_vs_exact: float | None = None


class NearbyAirportSummary(BaseModel):
    airport_code: str
    airport_name: str
    cheapest_base_fare: float | None = None
    ground_transfer_rt: float
    transfer_minutes_each_way: int
    est_true_total: float | None = None
    nonstop_count: int = 0
    status: str = "ok"


class SplitTicketSummary(BaseModel):
    available: bool = False
    best_roundtrip_total: float | None = None
    best_split_total: float | None = None
    savings: float | None = None
    outbound_airline: str | None = None
    return_airline: str | None = None
    is_mixed_carrier: bool = False
    warning: str = ""


class Recommendations(BaseModel):
    best_overall_option_id: str | None = None
    best_overall_summary: str
    cheapest_viable_option_id: str | None = None
    cheapest_viable_summary: str
    what_to_watch: str
    generated_by: Literal["deterministic", "gemini-3.8-flash", "gemini-3.5-flash-lite"] = "deterministic"


class PriceSnapshot(BaseModel):
    id: str
    route_key: str
    origin: str
    destination: str
    trip_type: Literal["round-trip", "one-way", "multi-city"]
    departure_date: str
    return_date: str | None = None
    cabin: str = "economy"
    currency: str = "AED"
    adults: int = 1
    baggage_kg: int = 20
    base_fare: float
    estimated_true_total: float
    airline: str | None = None
    platform: str | None = None
    source: str = "search"
    fetched_at: str


class ForecastCurvePoint(BaseModel):
    departure_date: str
    return_date: str | None = None
    day_of_week: str
    base_fare: float
    currency: str
    is_target_date: bool = False


class HistoricalPricePoint(BaseModel):
    fetched_at: str
    base_fare: float
    estimated_true_total: float
    currency: str
    airline: str | None = None
    source: str = "search"


class PriceForecastOut(BaseModel):
    signal: Literal["buy_now", "watch", "wait", "insufficient_data"]
    confidence: Literal["high", "medium", "low"]
    position_label: str = "Near typical range"
    headline: str
    rationale: str
    currency: str
    current_base_fare: float
    current_true_total: float
    window_min: float | None = None
    window_p25: float | None = None
    window_median: float | None = None
    window_p75: float | None = None
    window_max: float | None = None
    percentile_rank: int | None = None
    days_to_departure: int | None = None
    cheapest_day_of_week: str | None = None
    cheapest_forward_date: str | None = None
    observed_snapshot_count: int = 0
    historical_avg_true_total: float | None = None
    historical_delta_pct: float | None = None
    insights_source: Literal["serpapi_google_flights", "live_window_and_snapshots"] = "live_window_and_snapshots"
    google_price_level: Literal["low", "typical", "high"] | None = None
    typical_price_low: float | None = None
    typical_price_high: float | None = None
    google_price_history: list[HistoricalPricePoint] = Field(default_factory=list)
    data_basis_note: str
    forward_curve: list[ForecastCurvePoint] = Field(default_factory=list)
    historical_points: list[HistoricalPricePoint] = Field(default_factory=list)


class FareAlert(BaseModel):
    id: str
    route_label: str
    request: SearchRequest
    target_true_total: float
    currency: str
    check_interval_hours: int = 6
    status: Literal["active", "triggered", "paused"] = "active"
    created_at: str
    last_checked_at: str | None = None
    last_base_fare: float | None = None
    last_true_total: float | None = None
    last_airline: str | None = None
    lowest_seen_total: float | None = None
    triggered_at: str | None = None
    check_count: int = 0
    last_error: str | None = None
    recent_totals: list[float] = Field(default_factory=list)


class FareAlertCreate(BaseModel):
    request: SearchRequest
    target_true_total: float = Field(..., gt=0)
    check_interval_hours: int = Field(default=6, ge=1, le=72)


class FareAlertUpdate(BaseModel):
    target_true_total: float | None = Field(default=None, gt=0)
    check_interval_hours: int | None = Field(default=None, ge=1, le=72)
    status: Literal["active", "triggered", "paused"] | None = None


class SearchResponse(BaseModel):
    search_id: str
    request: SearchRequest
    fetched_at: str
    data_source: str = "Google Flights (Live via fli)"
    top_options: list[FlightOption]
    all_options: list[FlightOption]
    suppressed_long_layover_count: int = 0
    date_shifts: list[DateShiftPoint] = Field(default_factory=list)
    nearby_comparison: list[NearbyAirportSummary] = Field(default_factory=list)
    split_comparison: SplitTicketSummary | None = None
    price_forecast: PriceForecastOut | None = None
    recommendations: Recommendations
    warnings: list[str] = Field(default_factory=list)


class SearchHistoryEntry(BaseModel):
    search_id: str
    origin: str
    destination: str
    trip_type: Literal["round-trip", "one-way", "multi-city"]
    departure_date: str
    return_date: str | None = None
    currency: str
    adults: int
    best_base_fare: float | None = None
    best_true_total: float | None = None
    best_airline: str | None = None
    fetched_at: str
