import { useEffect, useState } from 'react'
import { Check, Info, Loader2, X } from 'lucide-react'
import type { FlightOption, SearchResponse } from '../types'
import {
  formatBaggageSummary,
  formatDateShort,
  formatDuration,
  formatMoney,
  formatTimeShort,
  formatTimestampLocal,
} from '../utils/format'

interface TripSummaryPanelProps {
  result: SearchResponse
  selectedOptionId: string | null
  onCreateAlert?: (targetTotal: number, intervalHours: number) => Promise<void>
  isSheet?: boolean
  onCloseSheet?: () => void
}

function resolveActiveOption(
  result: SearchResponse,
  selectedOptionId: string | null,
): FlightOption | undefined {
  const allById = new Map([...result.top_options, ...result.all_options].map((o) => [o.id, o]))
  return (
    (selectedOptionId ? allById.get(selectedOptionId) : undefined) ??
    (result.recommendations.best_overall_option_id
      ? allById.get(result.recommendations.best_overall_option_id)
      : undefined) ??
    result.top_options[0] ??
    result.all_options[0]
  )
}

export function TripSummaryPanel({
  result,
  selectedOptionId,
  onCreateAlert,
  isSheet = false,
  onCloseSheet,
}: TripSummaryPanelProps) {
  const [copied, setCopied] = useState(false)
  const [showAlertForm, setShowAlertForm] = useState(false)
  const [alertSaving, setAlertSaving] = useState(false)
  const [alertSaved, setAlertSaved] = useState(false)
  const [intervalHours, setIntervalHours] = useState(6)

  const activeOption = resolveActiveOption(result, selectedOptionId)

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
  const outFirst = activeOption?.outbound_legs[0]
  const outLast = activeOption?.outbound_legs[activeOption.outbound_legs.length - 1]
  const stopsLabel =
    activeOption?.total_stops === 0
      ? 'Non-stop'
      : activeOption
        ? `${activeOption.total_stops} stop${activeOption.total_stops > 1 ? 's' : ''}`
        : ''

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
      {/* Tactile Boarding-Pass Card: Deep #03195B Navy Header Stub + Perforated Tear Line + Crisp White Ticket Body */}
      <div
        className={`overflow-hidden bg-white text-[#03195B] ${
          isSheet
            ? 'rounded-t-[24px]'
            : 'rounded-[16px] border border-[#03195B]/12 shadow-[0_6px_20px_rgba(3,25,91,0.06)]'
        }`}
      >
        {/* Top Navy Flight Stub */}
        <div className={`bg-[#03195B] px-5 pb-5 text-white ${isSheet ? 'pt-3' : 'pt-5'}`}>
          {isSheet && (
            <div
              aria-hidden="true"
              className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/30"
            />
          )}
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-medium text-white/90">Your trip</h2>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-[6px] bg-white/10 px-2 py-0.5 font-mono text-xs text-white/85">
                <span className="h-1.5 w-1.5 rounded-full bg-[#FFA45C]" aria-hidden="true" />
                {selectedOptionId ? 'Selected' : 'Best overall'}
              </span>
              {isSheet && onCloseSheet && (
                <button
                  type="button"
                  onClick={onCloseSheet}
                  aria-label="Close trip summary"
                  className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white/85 transition-colors hover:bg-white/20 hover:text-white"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              )}
            </div>
          </div>

          {/* Route Arc with Soarly Apricot Plane */}
          <div className="mt-4 flex items-center justify-between gap-3 tabular-nums">
            <div className="min-w-[56px]">
              <div className="font-mono text-[26px] font-semibold leading-none tracking-tight text-white">
                {originCode}
              </div>
              {outFirst && (
                <div className="mt-1 font-mono text-xs text-white/65">
                  {formatTimeShort(outFirst.departure_time)}
                </div>
              )}
            </div>

            <div className="flex flex-1 flex-col items-center">
              <svg viewBox="0 0 140 36" className="h-9 w-full overflow-visible" aria-hidden="true">
                <path
                  d="M 8 28 Q 70 2 132 28"
                  fill="none"
                  stroke="#FFFFFF"
                  strokeOpacity="0.32"
                  strokeWidth="1.5"
                  strokeDasharray="3 5"
                  strokeLinecap="round"
                />
                <circle cx="8" cy="28" r="2.5" fill="#FFFFFF" fillOpacity="0.65" />
                <circle cx="132" cy="28" r="2.5" fill="#FFFFFF" fillOpacity="0.65" />
                {/* Soarly signature apricot plane centered on arc peak */}
                <g transform="translate(70 15) scale(0.42)">
                  <path
                    d="M18 0L2 -5-4 -18-9 -18-6 -5-15 -4-19 -10-22 -10-20 0-22 10-19 10-15 4-6 5-9 18-4 18 2 5Z"
                    fill="#FFA45C"
                  />
                </g>
              </svg>
              {activeOption && (
                <div className="mt-0.5 whitespace-nowrap text-xs text-white/65">
                  {formatDuration(activeOption.total_duration_minutes)} · {stopsLabel}
                </div>
              )}
            </div>

            <div className="min-w-[56px] text-right">
              <div className="font-mono text-[26px] font-semibold leading-none tracking-tight text-white">
                {destCode}
              </div>
              {outLast && (
                <div className="mt-1 font-mono text-xs text-white/65">
                  {formatTimeShort(outLast.arrival_time)}
                </div>
              )}
            </div>
          </div>

          {activeOption && (
            <div className="mt-4 flex items-center justify-between gap-2 border-t border-white/12 pt-3 text-xs text-white/80 tabular-nums">
              <span className="min-w-0 truncate font-medium text-white">
                {activeOption.airlines.join(' + ')}{' '}
                <span className="font-mono text-white/65">
                  · {activeOption.outbound_legs[0]?.flight_number || activeOption.airline_codes[0]}
                </span>
              </span>
              <span className="shrink-0 font-mono text-white/75">
                {formatDateShort(activeOption.departure_date)}
                {activeOption.return_date ? ` – ${formatDateShort(activeOption.return_date)}` : ''}
              </span>
            </div>
          )}
        </div>

        {/* Perforated Boarding-Pass Tear Line with Side Notches */}
        <div className="relative flex items-center bg-white py-1" aria-hidden="true">
          <span className="-ml-2.5 h-5 w-5 shrink-0 rounded-full border border-[#03195B]/12 bg-[#FBF9F6]" />
          <div className="mx-2 flex-1 border-t border-dashed border-[#03195B]/20" />
          <span className="-mr-2.5 h-5 w-5 shrink-0 rounded-full border border-[#03195B]/12 bg-[#FBF9F6]" />
        </div>

        {/* Bottom White Ticket Body */}
        <div className="space-y-4 px-5 pt-2 pb-5">
          {activeOption ? (
            <>
              <div className="grid grid-cols-2 gap-x-4 gap-y-3 text-xs tabular-nums">
                <div className="min-w-0">
                  <div className="text-[#5C6784]">Baggage ({requiredKg}kg)</div>
                  <div className="mt-0.5 truncate font-medium text-[#03195B]">{bagSummary?.shortLabel}</div>
                </div>

                <div className="min-w-0 text-right">
                  <div className="text-[#5C6784]">Cost audit</div>
                  <div className="mt-0.5 inline-flex max-w-full items-center justify-end gap-1.5 font-medium text-[#03195B]">
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        (activeOption.true_cost.cost_completeness_pct ?? 0) === 100
                          ? 'bg-[#16A34A]'
                          : (activeOption.true_cost.cost_completeness_pct ?? 0) >= 80
                            ? 'bg-[#FFA45C]'
                            : 'bg-amber-500'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="truncate">{activeOption.true_cost.cost_confidence_label || 'Verified base'}</span>
                  </div>
                </div>

                {activeOption.true_cost.estimated_bag_fee > 0 && (
                  <div>
                    <div className="text-[#5C6784]">
                      {activeOption.true_cost.bag_fee_verified_live
                        ? `Live bag (${activeOption.true_cost.bag_fee_source || 'Duffel'})`
                        : 'Est. bag add-on'}
                    </div>
                    <div className="mt-0.5 font-mono font-medium text-[#03195B]">
                      +{formatMoney(activeOption.true_cost.estimated_bag_fee, activeOption.true_cost.base_fare_currency)}
                    </div>
                  </div>
                )}

                {activeOption.true_cost.ground_transfer_cost > 0 && (
                  <div className="text-right">
                    <div className="text-[#5C6784]">Transfer ({originCode})</div>
                    <div className="mt-0.5 font-mono font-medium text-[#03195B]">
                      +{formatMoney(activeOption.true_cost.ground_transfer_cost, activeOption.true_cost.base_fare_currency)}
                    </div>
                  </div>
                )}

                {forecast && (
                  <div className="col-span-2 flex items-center justify-between border-t border-[#03195B]/8 pt-2.5">
                    <span className="text-[#5C6784]">Price context</span>
                    <span
                      className={`font-medium ${
                        forecast.signal === 'buy_now'
                          ? 'text-[#16A34A]'
                          : forecast.signal === 'wait'
                            ? 'text-[#C2570A]'
                            : 'text-[#03195B]'
                      }`}
                    >
                      {forecast.position_label ||
                        (forecast.signal === 'buy_now'
                          ? 'Below 30-day window'
                          : forecast.signal === 'wait'
                            ? 'Above 30-day window'
                            : forecast.signal === 'insufficient_data'
                              ? 'Insufficient data'
                              : 'Near 30-day typical')}
                    </span>
                  </div>
                )}
              </div>

              <div className="flex items-baseline justify-between border-t border-[#03195B]/10 pt-3.5 tabular-nums">
                <span className="text-sm text-[#4B5E8C]">Door-to-door total</span>
                <span className="font-mono text-[26px] font-semibold leading-none text-[#03195B]">
                  {formatMoney(
                    activeOption.true_cost.estimated_true_total,
                    activeOption.true_cost.base_fare_currency,
                  )}
                </span>
              </div>

              <div className="space-y-2">
                <a
                  href={activeOption.google_flights_url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex min-h-[44px] w-full items-center justify-center rounded-[10px] bg-[#FFA45C] px-4 text-sm font-semibold text-[#03195B] transition-colors hover:bg-[#F59347]"
                >
                  View booking options
                </a>

                {activeOption.airline_booking_url && (
                  <a
                    href={activeOption.airline_booking_url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex min-h-[40px] w-full items-center justify-center rounded-[8px] border border-[#03195B]/10 bg-[#FBF9F6] px-4 text-xs font-medium text-[#03195B] transition-colors hover:border-[#03195B]/30"
                  >
                    {activeOption.airlines[0]} direct site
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
                      className="flex min-h-[40px] cursor-pointer items-center justify-center rounded-[8px] border border-[#03195B]/10 bg-white px-3 text-xs font-medium text-[#03195B] transition-colors hover:border-[#03195B]/30"
                    >
                      {alertSaved ? 'Tracking' : 'Track alert'}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleCopySummary}
                    className="flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-[8px] border border-[#03195B]/10 bg-white px-3 text-xs font-medium text-[#03195B] transition-colors hover:border-[#03195B]/30"
                  >
                    {copied ? (
                      <>
                        <Check className="h-4 w-4 text-[#16A34A]" strokeWidth={1.5} />
                        <span>Copied</span>
                      </>
                    ) : (
                      <span>Copy pick</span>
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
                  className="space-y-3 rounded-[12px] border border-[#03195B]/8 bg-[#FBF9F6] p-4 text-xs"
                >
                  <div>
                    <label
                      htmlFor="trip-alert-target"
                      className="mb-1 block font-medium text-[#4B5E8C]"
                    >
                      Target true total ({activeOption.true_cost.base_fare_currency})
                    </label>
                    <input
                      id="trip-alert-target"
                      type="number"
                      min={10}
                      value={targetTotal}
                      onChange={(e) => setTargetTotal(Math.max(10, Number(e.target.value) || 0))}
                      className="min-h-[40px] w-full rounded-[8px] border border-[#03195B]/12 bg-white px-3 font-mono font-medium text-[#03195B] tabular-nums focus:border-[#03195B] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="trip-alert-interval"
                      className="mb-1 block font-medium text-[#4B5E8C]"
                    >
                      Check interval
                    </label>
                    <select
                      id="trip-alert-interval"
                      value={intervalHours}
                      onChange={(e) => setIntervalHours(Number(e.target.value))}
                      className="min-h-[40px] w-full rounded-[8px] border border-[#03195B]/12 bg-white px-3 font-medium text-[#03195B] focus:border-[#03195B] focus:outline-none"
                    >
                      <option value={6}>Every 6 hours</option>
                      <option value={12}>Every 12 hours</option>
                      <option value={24}>Every 24 hours</option>
                    </select>
                  </div>
                  <button
                    type="submit"
                    disabled={alertSaving}
                    className="flex min-h-[40px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-[8px] bg-[#FFA45C] font-semibold text-[#03195B] transition-colors hover:bg-[#F59347] disabled:opacity-60"
                  >
                    {alertSaving && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />}
                    <span>{alertSaving ? 'Saving' : 'Save fare alert'}</span>
                  </button>
                </form>
              )}
            </>
          ) : (
            <p className="text-xs leading-relaxed text-[#5C6784]">
              Select a flight to inspect its baggage breakdown and door-to-door total
            </p>
          )}
        </div>
      </div>

      {/* Concise Advisory Note Card */}
      <div
        className={`bg-white text-xs text-[#03195B] ${
          isSheet
            ? 'border-t border-[#03195B]/8 px-5 pt-3.5 pb-5'
            : 'rounded-[16px] border border-[#03195B]/10 p-4'
        }`}
      >
        <div className="flex items-center justify-between gap-2 font-medium">
          <span className="inline-flex items-center gap-2">
            <Info className="h-4 w-4 text-[#5C6784]" strokeWidth={1.5} />
            <span>Before you book</span>
          </span>
          <span className="font-mono text-xs font-normal text-[#5C6784] tabular-nums">
            {formatTimestampLocal(result.fetched_at)}
          </span>
        </div>
        <p className="mt-2 leading-relaxed text-[#4B5E8C] tabular-nums">
          {result.recommendations.what_to_watch}
        </p>
      </div>
    </aside>
  )
}

export function MobileTripSummaryBar({
  result,
  selectedOptionId,
  onCreateAlert,
}: {
  result: SearchResponse
  selectedOptionId: string | null
  onCreateAlert?: (targetTotal: number, intervalHours: number) => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const activeOption = resolveActiveOption(result, selectedOptionId)

  useEffect(() => {
    setOpen(false)
  }, [result.search_id])

  useEffect(() => {
    if (!open) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  if (!activeOption) return null

  const totalText = formatMoney(
    activeOption.true_cost.estimated_true_total,
    activeOption.true_cost.base_fare_currency,
  )
  const airlineText = activeOption.airlines.join(' + ')
  const tagText = selectedOptionId ? 'Selected' : 'Best overall'

  return (
    <>
      {/* Floating Compact Navy Docked Summary Bar aligned above MobileBottomTabBar */}
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(82px+env(safe-area-inset-bottom))] z-30 px-3 min-[900px]:hidden">
        <div
          role="button"
          tabIndex={0}
          onClick={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              setOpen(true)
            }
          }}
          aria-haspopup="dialog"
          aria-expanded={open}
          className="pointer-events-auto mx-auto flex w-full max-w-[440px] cursor-pointer items-center justify-between gap-3 rounded-[20px] bg-[#03195B] py-2.5 pr-2.5 pl-4 text-white shadow-[0_12px_28px_rgba(3,25,91,0.28)] ring-1 ring-white/10 transition-transform active:scale-[0.985] motion-reduce:transition-none"
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-xs text-white/75">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#FFA45C]" aria-hidden="true" />
              <span className="shrink-0 font-medium text-white/90">{tagText}</span>
              <span aria-hidden="true">·</span>
              <span className="truncate">{airlineText}</span>
            </div>
            <div className="mt-0.5 flex items-baseline gap-2 tabular-nums">
              <span className="font-mono text-base font-semibold leading-tight text-white">
                {totalText}
              </span>
              <span className="font-mono text-xs text-white/65">
                {activeOption.origin_airport} → {activeOption.destination_airport}
              </span>
            </div>
          </div>

          <span className="inline-flex min-h-[40px] shrink-0 items-center justify-center rounded-[12px] bg-[#FFA45C] px-3.5 text-xs font-semibold text-[#03195B]">
            View trip
          </span>
        </div>
      </div>

      {/* Slide-Up Boarding-Pass Bottom Sheet */}
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Your trip summary"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false)
          }}
          className="soar-backdrop-in fixed inset-0 z-50 flex flex-col justify-end bg-[#03195B]/45 backdrop-blur-[2px] min-[900px]:hidden"
        >
          <div className="soar-sheet-in max-h-[88dvh] overflow-y-auto rounded-t-[24px] bg-white pb-[env(safe-area-inset-bottom)] shadow-[0_-16px_40px_rgba(3,25,91,0.28)]">
            <TripSummaryPanel
              result={result}
              selectedOptionId={selectedOptionId}
              onCreateAlert={onCreateAlert}
              isSheet
              onCloseSheet={() => setOpen(false)}
            />
          </div>
        </div>
      )}
    </>
  )
}
