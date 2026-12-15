import { useState } from 'react'
import { Bell, Check, Copy, ExternalLink, Loader2, ShieldAlert } from 'lucide-react'
import type { FlightOption, SearchResponse } from '../types'
import { formatBaggageSummary, formatDateShort, formatMoney, formatTimestampLocal } from '../utils/format'

interface TripSummaryPanelProps {
  result: SearchResponse
  selectedOptionId: string | null
  onCreateAlert?: (targetTotal: number, intervalHours: number) => Promise<void>
}

export function TripSummaryPanel({
  result,
  selectedOptionId,
  onCreateAlert,
}: TripSummaryPanelProps) {
  const [copied, setCopied] = useState(false)
  const [showAlertForm, setShowAlertForm] = useState(false)
  const [alertSaving, setAlertSaving] = useState(false)
  const [alertSaved, setAlertSaved] = useState(false)
  const [intervalHours, setIntervalHours] = useState(6)

  const { recommendations } = result
  const allById = new Map([...result.top_options, ...result.all_options].map((o) => [o.id, o]))
  const activeOption: FlightOption | undefined =
    (selectedOptionId ? allById.get(selectedOptionId) : undefined) ??
    (recommendations.best_overall_option_id ? allById.get(recommendations.best_overall_option_id) : undefined) ??
    result.top_options[0] ??
    result.all_options[0]

  const requiredKg = result.request.baggage_kg
  const defaultTarget = activeOption
    ? Math.max(50, Math.round(activeOption.true_cost.estimated_true_total * 0.9))
    : 500
  const [targetTotal, setTargetTotal] = useState<number>(defaultTarget)

  const originCode = (
    activeOption?.origin_airport ||
    result.request.legs?.[0]?.origin ||
    result.request.origin ||
    'ORIG'
  ).toUpperCase()
  const destCode = (
    activeOption?.destination_airport ||
    result.request.legs?.[result.request.legs.length - 1]?.destination ||
    result.request.destination ||
    'DEST'
  ).toUpperCase()

  const forecast = result.price_forecast
  const bagSummary = activeOption ? formatBaggageSummary(activeOption.true_cost, requiredKg) : null

  async function handleCopySummary() {
    if (!activeOption) return
    const text = `${activeOption.airlines.join(' + ')} (${originCode} → ${destCode}) on ${activeOption.departure_date}: ${formatMoney(activeOption.true_cost.estimated_true_total, activeOption.true_cost.base_fare_currency)} est. true total (base ${formatMoney(activeOption.true_cost.base_fare, activeOption.true_cost.base_fare_currency)} + bag ${formatMoney(activeOption.true_cost.estimated_bag_fee, activeOption.true_cost.base_fare_currency)}).`
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <aside aria-label="Your trip summary" className="space-y-4">
      <div className="space-y-5 rounded-[20px] border border-[#03195B]/10 bg-[#CBE9FD] p-5 text-[#03195B]">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Your trip</h2>
          <span className="font-mono text-xs text-[#52679B]">
            {selectedOptionId ? 'Selected flight' : 'Best overall pick'}
          </span>
        </div>

        {/* Route Header with Dashed Arc */}
        <div className="flex items-center justify-between gap-2 pt-1">
          <span className="font-mono text-2xl font-semibold">{originCode}</span>
          <svg viewBox="0 0 120 34" className="h-7 flex-1 text-[#03195B]" aria-hidden="true">
            <path
              d="M 8 28 Q 60 2 112 28"
              fill="none"
              stroke="currentColor"
              strokeOpacity="0.45"
              strokeWidth="2"
              strokeDasharray="4 4"
            />
            <circle cx="8" cy="28" r="3" fill="currentColor" />
            <circle cx="112" cy="28" r="3" fill="currentColor" />
          </svg>
          <span className="font-mono text-2xl font-semibold">{destCode}</span>
        </div>

        {activeOption ? (
          <>
            <div className="space-y-2.5 border-t border-[#03195B]/12 pt-4 text-xs tabular-nums">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#52679B]">Flight</span>
                <span className="text-right font-medium">
                  {activeOption.airlines.join(' + ')} ·{' '}
                  <span className="font-mono">
                    {activeOption.outbound_legs[0]?.flight_number || activeOption.airline_codes[0]}
                  </span>
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[#52679B]">Departure</span>
                <span className="font-medium">{formatDateShort(activeOption.departure_date)}</span>
              </div>

              {activeOption.return_date && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#52679B]">
                    {result.request.trip_type === 'multi-city' ? 'Final leg' : 'Return'}
                  </span>
                  <span className="font-medium">{formatDateShort(activeOption.return_date)}</span>
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <span className="text-[#52679B]">Baggage ({requiredKg}kg rule)</span>
                <span className="font-medium">{bagSummary?.shortLabel}</span>
              </div>

              {activeOption.true_cost.estimated_bag_fee > 0 && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#52679B]">
                    {activeOption.true_cost.bag_fee_verified_live
                      ? `Live bag (${activeOption.true_cost.bag_fee_source || 'Duffel'})`
                      : 'Est. bag add-on'}
                  </span>
                  <span className="font-medium">
                    +{formatMoney(activeOption.true_cost.estimated_bag_fee, activeOption.true_cost.base_fare_currency)}
                  </span>
                </div>
              )}

              {activeOption.true_cost.ground_transfer_cost > 0 && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#52679B]">Ground transfer ({originCode})</span>
                  <span className="font-medium">
                    +{formatMoney(activeOption.true_cost.ground_transfer_cost, activeOption.true_cost.base_fare_currency)}
                  </span>
                </div>
              )}

              {forecast && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#52679B]">Price forecast</span>
                  <span className="font-medium text-[#046C4E]">
                    {forecast.signal === 'buy_now'
                      ? 'Buy now'
                      : forecast.signal === 'wait'
                        ? 'Wait & track'
                        : 'Watch closely'}
                    {forecast.percentile_rank !== null
                      ? ` (${forecast.percentile_rank}${
                          forecast.percentile_rank % 100 >= 11 && forecast.percentile_rank % 100 <= 13
                            ? 'th'
                            : forecast.percentile_rank % 10 === 1
                              ? 'st'
                              : forecast.percentile_rank % 10 === 2
                                ? 'nd'
                                : forecast.percentile_rank % 10 === 3
                                  ? 'rd'
                                  : 'th'
                        } pct)`
                      : ''}
                  </span>
                </div>
              )}

              <div className="flex items-baseline justify-between border-t border-[#03195B]/12 pt-3">
                <span className="text-sm font-medium text-[#52679B]">Est. true total</span>
                <span className="font-mono text-2xl font-semibold text-[#03195B]">
                  {formatMoney(
                    activeOption.true_cost.estimated_true_total,
                    activeOption.true_cost.base_fare_currency,
                  )}
                </span>
              </div>
            </div>

            <div className="space-y-2.5">
              <a
                href={activeOption.google_flights_url}
                target="_blank"
                rel="noreferrer"
                className="soar-apricot-btn flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[14px] px-4 text-sm font-semibold text-[#03195B]"
              >
                <span>Booking options</span>
                <ExternalLink className="h-4 w-4" strokeWidth={1.75} />
              </a>

              {activeOption.airline_booking_url && (
                <a
                  href={activeOption.airline_booking_url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[14px] border border-[#A9CDF3] bg-white px-4 text-xs font-semibold text-[#03195B] transition-colors hover:border-[#3781FC]"
                >
                  <span>{activeOption.airlines[0]} direct site</span>
                  <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.5} />
                </a>
              )}

              <div className="grid grid-cols-2 gap-2">
                {onCreateAlert && (
                  <button
                    type="button"
                    onClick={() => {
                      setTargetTotal(defaultTarget)
                      setAlertSaved(false)
                      setShowAlertForm((v) => !v)
                    }}
                    className="flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-[14px] border border-[#A9CDF3] bg-white px-3 text-xs font-semibold text-[#03195B] hover:border-[#3781FC]"
                  >
                    <Bell className="h-3.5 w-3.5 text-[#1951FC]" strokeWidth={1.5} />
                    <span>{alertSaved ? 'Tracking' : 'Track alert'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleCopySummary}
                  className="flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-[14px] border border-[#A9CDF3] bg-white px-3 text-xs font-semibold text-[#03195B] hover:border-[#3781FC]"
                >
                  {copied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-700" strokeWidth={1.75} />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5 text-[#52679B]" strokeWidth={1.5} />
                      <span>Copy pick</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {showAlertForm && onCreateAlert && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault()
                  if (targetTotal <= 0) return
                  setAlertSaving(true)
                  try {
                    await onCreateAlert(targetTotal, intervalHours)
                    setAlertSaved(true)
                    setShowAlertForm(false)
                  } finally {
                    setAlertSaving(false)
                  }
                }}
                className="space-y-3 rounded-[16px] border border-[#A9CDF3] bg-white p-3.5 text-xs"
              >
                <div>
                  <label
                    htmlFor="trip-alert-target"
                    className="mb-1 block font-medium text-[#52679B]"
                  >
                    Target true total ({activeOption.true_cost.base_fare_currency})
                  </label>
                  <input
                    id="trip-alert-target"
                    type="number"
                    min={10}
                    value={targetTotal}
                    onChange={(e) => setTargetTotal(Math.max(10, Number(e.target.value) || 0))}
                    className="min-h-[44px] w-full rounded-[14px] border border-[#A9CDF3] bg-[#F8FBFF] px-3 font-mono font-semibold text-[#03195B] tabular-nums"
                  />
                </div>
                <div>
                  <label
                    htmlFor="trip-alert-interval"
                    className="mb-1 block font-medium text-[#52679B]"
                  >
                    Check interval
                  </label>
                  <select
                    id="trip-alert-interval"
                    value={intervalHours}
                    onChange={(e) => setIntervalHours(Number(e.target.value))}
                    className="min-h-[44px] w-full rounded-[14px] border border-[#A9CDF3] bg-[#F8FBFF] px-3 font-medium text-[#03195B]"
                  >
                    <option value={6}>Every 6 hours</option>
                    <option value={12}>Every 12 hours</option>
                    <option value={24}>Every 24 hours</option>
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={alertSaving}
                  className="flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-[14px] bg-[#1951FC] font-semibold text-white hover:bg-[#123FD0] disabled:opacity-60"
                >
                  {alertSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{alertSaving ? 'Saving…' : 'Save fare alert'}</span>
                </button>
              </form>
            )}
          </>
        ) : (
          <p className="text-xs leading-relaxed text-[#52679B]">
            Select an outbound flight on the left to inspect its 20kg bag breakdown and true total.
          </p>
        )}
      </div>

      {/* Concise Advisory Note Card (white bordered card matching pale booking screens) */}
      <div className="rounded-[20px] border border-[#A9CDF3] bg-white p-4 text-xs text-[#03195B]">
        <div className="flex items-center justify-between gap-2 font-semibold">
          <span className="inline-flex items-center gap-1.5">
            <ShieldAlert className="h-4 w-4 text-[#1951FC]" strokeWidth={1.5} />
            <span>Before you book</span>
          </span>
          <span className="font-mono text-[11px] font-normal text-[#52679B] tabular-nums">
            {formatTimestampLocal(result.fetched_at)}
          </span>
        </div>
        <p className="mt-1.5 leading-relaxed text-[#52679B] tabular-nums">
          {recommendations.what_to_watch}
        </p>
      </div>
    </aside>
  )
}
