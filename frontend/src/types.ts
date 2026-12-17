export interface NearbyAirportConfig {
  code: string
  name: string
  ground_transfer_rt_aed: number
  transfer_minutes_each_way: number
  enabled_by_default: boolean
}

export interface ScoringWeights {
  price: number
  time: number
  baggage: number
  risk: number
}

export interface ScoreBreakdown {
  price_norm: number
  time_norm: number
  baggage_penalty: number
  risk_penalty: number
  weights: ScoringWeights
  weighted_score: number
  estimated_ranking_bag_fee?: number
  explanation: string
}

export interface StandingDefaults {
  origin: string
  currency: string
  cabin: 'economy' | 'premium_economy' | 'business' | 'first'
  baggage_kg: number
  prioritize_nonstop: boolean
  include_layovers: boolean
  max_stops: number
  max_layover_hours: number
  overnight_savings_threshold_pct: number
  include_estimated_bag_fees: boolean
  conservative_basic_bag_buffer: boolean
  scoring_weights?: ScoringWeights
  nearby_origin_airports: NearbyAirportConfig[]
}

export interface BaggagePolicyItem {
  code: string
  name: string
  included_carryon_kg: number | null
  included_checked_kg: number | null
  is_underseat_only_basic: boolean
  est_20kg_addon_oneway_aed: number
  lite_20kg_buffer_oneway_aed: number
  lite_fare_label: string
  baggage_url: string
  policy_note: string
}

export interface AppSettings {
  defaults: StandingDefaults
  gemini_api_key: string | null
  gemini_key_configured?: boolean
  gemini_key_hint?: string | null
  gemini_key_from_env?: boolean
  enable_ai_audit: boolean
  duffel_api_token: string | null
  duffel_token_configured?: boolean
  duffel_token_hint?: string | null
  duffel_token_from_env?: boolean
  enable_duffel_baggage: boolean
  serpapi_api_key?: string | null
  serpapi_key_configured?: boolean
  serpapi_key_hint?: string | null
  serpapi_key_from_env?: boolean
  enable_serpapi_insights?: boolean
  custom_bag_fees_aed: Record<string, number>
}

export interface AirportItem {
  iata: string
  name: string
  city: string
  country: string
  metro: string | null
}

export interface AirlineItem {
  code: string
  name: string
}

export interface MultiCityLegRequest {
  origin: string
  destination: string
  departure_date: string
}

export interface SearchRequest {
  trip_type: 'round-trip' | 'one-way' | 'multi-city'
  origin: string
  destination: string
  departure_date: string
  return_date: string | null
  legs?: MultiCityLegRequest[]
  adults: number
  cabin: 'economy' | 'premium_economy' | 'business' | 'first'
  currency: string
  baggage_kg: number
  include_layovers: boolean
  scan_date_shifts: boolean
  scan_nearby_airports: boolean
  nearby_origins: string[] | null
  scan_split_oneways: boolean
  airlines: string[]
  use_ai_audit: boolean | null
}

export interface BookingPlatformPrice {
  vendor_name: string
  is_airline_direct: boolean
  price: number
  currency: string
  fare_name: string | null
  vendor_url: string | null
  booking_url?: string | null
  vendor_domain?: string | null
  fetched_at: string
}

export interface FlightExtrasOut {
  meal_policy: 'included' | 'paid_addon' | 'buy_on_board' | 'varies'
  meal_summary: string
  seat_selection_policy: string
  meal_title?: string
  meal_detail?: string
  seat_title?: string
  seat_detail?: string
  addons_url: string | null
  source_note: string
}

export interface FlightLegOut {
  airline_code: string
  airline_name: string
  flight_number: string
  departure_airport: string
  arrival_airport: string
  departure_time: string
  arrival_time: string
  duration_minutes: number
  layover_after_minutes: number | null
  layover_airport: string | null
  is_overnight_layover: boolean
  aircraft?: string | null
  operating_airline?: string | null
  legroom?: string | null
  seat_quality?: string | null
  wifi?: boolean | null
  wifi_tier?: string | null
  power?: boolean | null
  usb_power?: boolean | null
  power_type?: string | null
  in_seat_video?: boolean | null
  video_type?: string | null
  co2_emissions_g?: number | null
}

export type CostConfidence = 'verified' | 'estimated' | 'unknown'
export type RiskSeverity = 'low' | 'moderate' | 'high'

export interface CostLineItem {
  key: string
  label: string
  amount: number | null
  currency: string
  status: CostConfidence
  note: string
}

export interface TransferRiskItem {
  code: string
  severity: RiskSeverity
  title: string
  detail: string
}

export interface TransferRiskAssessment {
  level: RiskSeverity
  is_unprotected: boolean
  requires_airport_change: boolean
  requires_bag_recheck: boolean
  requires_immigration_check: boolean
  has_overnight_layover: boolean
  has_tight_connection: boolean
  summary: string
  items: TransferRiskItem[]
}

export interface TrueCostBreakdown {
  base_fare: number
  base_fare_currency: string
  base_fare_verified_live: boolean
  estimated_bag_fee: number
  bag_fee_verified_live?: boolean
  bag_fee_source?: string | null
  bag_addon_weight_kg?: number | null
  bag_fare_brand?: string | null
  bag_fee_note: string
  bag_included_carryon_kg: number | null
  bag_included_checked_kg: number | null
  is_underseat_only: boolean
  estimated_seat_fee: number
  ground_transfer_cost: number
  ground_transfer_minutes_each_way: number
  estimated_true_total: number
  verified_subtotal?: number
  estimated_additions?: number
  cost_completeness_pct?: number
  cost_confidence_label?: string
  cost_items?: CostLineItem[]
  not_included?: string[]
  fx_note: string | null
}

export interface FlightOption {
  id: string
  rank: number
  angle_tag: string
  route_label: string
  origin_airport: string
  destination_airport: string
  departure_date: string
  return_date: string | null
  outbound_legs: FlightLegOut[]
  return_legs: FlightLegOut[]
  segment_legs?: FlightLegOut[][]
  total_stops: number
  total_duration_minutes: number
  airlines: string[]
  airline_codes: string[]
  booking_source: string
  fetched_at: string
  google_flights_url: string
  airline_booking_url: string | null
  airline_baggage_url: string | null
  is_self_transfer: boolean
  has_long_or_overnight_layover: boolean
  layover_savings_pct: number | null
  co2_emissions_g?: number | null
  co2_emissions_delta_pct?: number | null
  emissions_tag?: string | null
  extras?: FlightExtrasOut | null
  platform_prices?: BookingPlatformPrice[]
  platform_prices_loaded?: boolean
  cheapest_platform?: string | null
  true_cost: TrueCostBreakdown
  transfer_risk?: TransferRiskAssessment
  caveats: string[]
  badges: string[]
  score: number
  score_breakdown?: ScoreBreakdown | null
}

export interface DateShiftPoint {
  departure_date: string
  return_date: string | null
  day_of_week: string
  is_midweek: boolean
  base_fare: number | null
  currency: string
  is_exact_date: boolean
  savings_vs_exact: number | null
}

export interface NearbyAirportSummary {
  airport_code: string
  airport_name: string
  cheapest_base_fare: number | null
  ground_transfer_rt: number
  transfer_minutes_each_way: number
  est_true_total: number | null
  nonstop_count: number
  status: string
}

export interface SplitTicketSummary {
  available: boolean
  best_roundtrip_total: number | null
  best_split_total: number | null
  savings: number | null
  outbound_airline: string | null
  return_airline: string | null
  is_mixed_carrier: boolean
  warning: string
}

export interface Recommendations {
  best_overall_option_id: string | null
  best_overall_summary: string
  cheapest_viable_option_id: string | null
  cheapest_viable_summary: string
  what_to_watch: string
  generated_by: 'deterministic' | 'gemini-3.8-flash' | 'gemini-3.5-flash-lite'
}

export interface ForecastCurvePoint {
  departure_date: string
  return_date: string | null
  day_of_week: string
  base_fare: number
  currency: string
  is_target_date: boolean
}

export interface HistoricalPricePoint {
  fetched_at: string
  base_fare: number
  estimated_true_total: number
  currency: string
  airline: string | null
  source: string
}

export interface PriceForecastOut {
  signal: 'buy_now' | 'watch' | 'wait' | 'insufficient_data'
  confidence: 'high' | 'medium' | 'low'
  position_label?: string
  headline: string
  rationale: string
  currency: string
  current_base_fare: number
  current_true_total: number
  window_min: number | null
  window_p25: number | null
  window_median: number | null
  window_p75: number | null
  window_max: number | null
  percentile_rank: number | null
  days_to_departure: number | null
  cheapest_day_of_week: string | null
  cheapest_forward_date: string | null
  observed_snapshot_count: number
  historical_avg_true_total: number | null
  historical_delta_pct: number | null
  insights_source?: 'serpapi_google_flights' | 'live_window_and_snapshots'
  google_price_level?: 'low' | 'typical' | 'high' | null
  typical_price_low?: number | null
  typical_price_high?: number | null
  google_price_history?: HistoricalPricePoint[]
  data_basis_note: string
  forward_curve: ForecastCurvePoint[]
  historical_points: HistoricalPricePoint[]
}

export interface FareAlert {
  id: string
  route_label: string
  request: SearchRequest
  target_true_total: number
  currency: string
  check_interval_hours: number
  status: 'active' | 'triggered' | 'paused'
  created_at: string
  last_checked_at: string | null
  last_base_fare: number | null
  last_true_total: number | null
  last_airline: string | null
  lowest_seen_total: number | null
  triggered_at: string | null
  check_count: number
  last_error: string | null
  recent_totals: number[]
}

export interface FareAlertCreate {
  request: SearchRequest
  target_true_total: number
  check_interval_hours: number
}

export interface FareAlertUpdate {
  target_true_total?: number
  check_interval_hours?: number
  status?: 'active' | 'triggered' | 'paused'
}

export interface SearchResponse {
  search_id: string
  request: SearchRequest
  fetched_at: string
  data_source: string
  top_options: FlightOption[]
  all_options: FlightOption[]
  suppressed_long_layover_count: number
  date_shifts: DateShiftPoint[]
  nearby_comparison: NearbyAirportSummary[]
  split_comparison: SplitTicketSummary | null
  price_forecast?: PriceForecastOut | null
  recommendations: Recommendations
  warnings: string[]
}

export interface SearchHistoryEntry {
  search_id: string
  origin: string
  destination: string
  trip_type: 'round-trip' | 'one-way' | 'multi-city'
  departure_date: string
  return_date: string | null
  currency: string
  adults: number
  best_base_fare: number | null
  best_true_total: number | null
  best_airline: string | null
  fetched_at: string
}

export interface ProgressStep {
  step: string
  message: string
}
