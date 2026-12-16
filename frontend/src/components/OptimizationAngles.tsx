import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import type { PriceForecastOut, SearchResponse } from '../types'
import { formatMoney, parseLocalDate } from '../utils/format'

interface OptimizationAnglesProps {
  result: SearchResponse
  onSearchDateShift: (dep: string, ret: string | null) => void
}

type InsightTab = 'dates' | 'forecast' | 'airports' | 'split'

function formatMonthDay(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso
  return parseLocalDate(iso).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  })
}

export function OptimizationAngles({ result, onSearchDateShift }: OptimizationAnglesProps) {
  const curr = result.request.currency
  const hasDates = result.date_shifts.length > 0
  const forecast = result.price_forecast ?? null
  const hasForecast = Boolean(forecast)
  const hasNearby = result.nearby_comparison.length > 0
  const split = result.split_comparison
  const hasSplit = Boolean(split && split.available)

  const availableTabs = useMemo<Array<{ id: InsightTab; label: string }>>(() => {
    const tabs: Array<{ id: InsightTab; label: string }> = []
    if (hasDates) tabs.push({ id: 'dates', label: '7-day fare strip' })
    if (hasForecast) tabs.push({ id: 'forecast', label: 'Price context' })
    if (hasNearby) tabs.push({ id: 'airports', label: 'Nearby airports' })
    if (hasSplit) {
      tabs.push({
        id: 'split',
        label: result.request.trip_type === 'multi-city' ? 'Separate tickets' : 'Split 2× one-way',
      })
    }
    return tabs
  }, [hasDates, hasForecast, hasNearby, hasSplit, result.request.trip_type])

  const [activeTab, setActiveTab] = useState<InsightTab>(() => availableTabs[0]?.id ?? 'dates')

  useEffect(() => {
    if (availableTabs.length > 0 && !availableTabs.some((t) => t.id === activeTab)) {
      setActiveTab(availableTabs[0].id)
    }
  }, [result.search_id, availableTabs, activeTab])

  useEffect(() => {
    if (availableTabs[0]) {
      setActiveTab(availableTabs[0].id)
    }
  }, [result.search_id]) // eslint-disable-line react-hooks/exhaustive-deps

  if (availableTabs.length === 0) {
    return null
  }

  const validDatePrices = result.date_shifts
    .map((d) => d.base_fare)
    .filter((p): p is number => p !== null)
  const minDatePrice = validDatePrices.length ? Math.min(...validDatePrices) : null
  const maxDatePrice = validDatePrices.length ? Math.max(...validDatePrices) : null
  const exactDateObj = result.date_shifts.find((d) => d.is_exact_date)
  const cheapestDateObj =
    minDatePrice !== null
      ? result.date_shifts.find((d) => d.base_fare === minDatePrice) ?? null
      : null
  const dateSavingsVsExact =
    exactDateObj?.base_fare !== null &&
    exactDateObj?.base_fare !== undefined &&
    minDatePrice !== null
      ? Math.round(exactDateObj.base_fare - minDatePrice)
      : 0

  const validAirports = result.nearby_comparison.filter((n) => n.est_true_total !== null)
  const bestAirport =
    validAirports.length > 0
      ? validAirports.reduce((a, b) =>
          (a.est_true_total ?? Infinity) <= (b.est_true_total ?? Infinity) ? a : b,
        )
      : null
  const otherAirports = validAirports.filter(
    (n) => bestAirport && n.airport_code !== bestAirport.airport_code,
  )
  const minOtherAirport =
    otherAirports.length > 0
      ? otherAirports.reduce((a, b) =>
          (a.est_true_total ?? Infinity) <= (b.est_true_total ?? Infinity) ? a : b,
        )
      : null
  const airportDiff =
    bestAirport && minOtherAirport
      ? Math.round((minOtherAirport.est_true_total ?? 0) - (bestAirport.est_true_total ?? 0))
      : 0

  let tabHint = ''
  if (activeTab === 'dates') {
    if (dateSavingsVsExact > 0 && cheapestDateObj) {
      tabHint = `Shifting to ${formatMonthDay(cheapestDateObj.departure_date)} saves ${formatMoney(dateSavingsVsExact, curr)}`
    } else if (minDatePrice !== null && maxDatePrice !== null && maxDatePrice > minDatePrice) {
      tabHint = `Lowest dates save up to ${formatMoney(maxDatePrice - minDatePrice, curr)}`
    } else if (minDatePrice !== null) {
      tabHint = 'Selected date is already lowest in this ±3d window'
    }
  } else if (activeTab === 'forecast' && forecast) {
    tabHint =
      forecast.insights_source === 'serpapi_google_flights' &&
      forecast.typical_price_low !== null &&
      forecast.typical_price_high !== null
        ? `Google typical: ${formatMoney(forecast.typical_price_low, curr)} – ${formatMoney(forecast.typical_price_high, curr)}`
        : forecast.percentile_rank !== null
          ? `${forecast.percentile_rank}th percentile of 30-day window · ${forecast.observed_snapshot_count} tracked`
          : forecast.position_label || '30-day price context'
  } else if (activeTab === 'airports') {
    if (bestAirport && minOtherAirport && airportDiff > 0) {
      tabHint = `${bestAirport.airport_code} saves ${formatMoney(airportDiff, curr)} door-to-door`
    } else if (bestAirport) {
      tabHint = `${bestAirport.airport_code} is lowest door-to-door`
    }
  } else if (activeTab === 'split' && split) {
    const isMulti = result.request.trip_type === 'multi-city'
    if (split.savings !== null && split.savings > 0) {
      tabHint = isMulti
        ? `Separate tickets save ${formatMoney(split.savings, curr)}`
        : `2× one-way saves ${formatMoney(split.savings, curr)}`
    } else if (isMulti && (split.best_roundtrip_total === null || !split.available)) {
      tabHint = 'Separate tickets stitched across legs'
    } else {
      tabHint = isMulti ? 'Single multi-city ticket is cheaper' : 'Single round-trip ticket is cheaper'
    }
  }

  return (
    <section className="overflow-hidden rounded-[16px] border border-[#03195B]/10 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
      {/* Quiet Segmented Tab Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#03195B]/8 px-4 py-3 sm:px-5">
        <div
          role="tablist"
          aria-label="Deal optimization insights"
          className="no-scrollbar inline-flex w-full flex-nowrap items-center gap-1 overflow-x-auto rounded-[10px] bg-[#F3EFEA] p-1 sm:w-auto"
        >
          {availableTabs.map((t) => {
            const active = activeTab === t.id
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(t.id)}
                className={`inline-flex min-h-[36px] shrink-0 cursor-pointer items-center whitespace-nowrap rounded-[8px] px-3 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-white text-[#03195B] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                    : 'text-[#4B5E8C] hover:text-[#03195B]'
                }`}
              >
                {t.label}
              </button>
            )
          })}
        </div>

        {tabHint && (
          <span
            className={`font-mono text-xs text-[#5C6784] tabular-nums ${
              activeTab === 'dates' && dateSavingsVsExact > 0 ? 'hidden sm:inline' : ''
            }`}
          >
            {tabHint}
          </span>
        )}
      </div>

      {/* Tab Body */}
      <div className="p-4 sm:p-5">
        {/* 7-Day Bottom-Aligned Fare Strip — neutral bars, cobalt only on selected date */}
        {activeTab === 'dates' && (
          <div className="space-y-4">
            <div className="no-scrollbar -mx-1 overflow-x-auto px-1 pb-1">
              <div className="grid min-w-[546px] snap-x snap-mandatory grid-cols-7 items-end gap-2 tabular-nums sm:min-w-[480px]">
                {result.date_shifts.map((pt) => {
                  const isCheapest =
                    pt.base_fare !== null && minDatePrice !== null && pt.base_fare === minDatePrice
                  const ratio =
                    pt.base_fare === null || minDatePrice === null || maxDatePrice === null
                      ? 0
                      : maxDatePrice === minDatePrice
                        ? 0.5
                        : (pt.base_fare - minDatePrice) / (maxDatePrice - minDatePrice)
                  const barHeight = Math.round(76 + ratio * 48)

                  return (
                    <button
                      key={pt.departure_date}
                      type="button"
                      onClick={() => onSearchDateShift(pt.departure_date, pt.return_date)}
                      title={`Search ${pt.departure_date}${pt.return_date ? ` → ${pt.return_date}` : ''}`}
                      style={{ height: `${barHeight}px`, minHeight: '76px' }}
                      className={`flex snap-start cursor-pointer flex-col items-center justify-end rounded-[10px] border px-2 py-2.5 text-center transition-colors ${
                        pt.is_exact_date
                          ? 'border-[#F59347] bg-[#FFA45C] text-[#03195B]'
                          : isCheapest
                            ? 'border-[#FFA45C] bg-[#FFF8F2] text-[#03195B] hover:border-[#F59347]'
                            : 'border-[#03195B]/8 bg-[#F3EFEA] text-[#03195B] hover:bg-[#EAE3DA]'
                      }`}
                    >
                      <span
                        className={`whitespace-nowrap text-xs font-normal leading-tight ${
                          pt.is_exact_date ? 'text-[#03195B]/80' : 'text-[#4B5E8C]'
                        }`}
                      >
                        {pt.day_of_week} {pt.departure_date.slice(8)}
                      </span>
                      <span className="mt-1 whitespace-nowrap font-mono text-xs font-semibold leading-tight sm:text-sm">
                        {pt.base_fare !== null ? formatMoney(pt.base_fare, curr) : '—'}
                      </span>
                      {isCheapest && !pt.is_exact_date && (
                        <span className="mt-0.5 text-xs font-medium leading-none text-[#C2570A]">
                          Low
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>

            {dateSavingsVsExact > 0 && cheapestDateObj ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[#03195B]/8 bg-[#FBF9F6] px-4 py-3 text-xs">
                <span className="text-[#4B5E8C]">
                  {formatMonthDay(cheapestDateObj.departure_date)} saves{' '}
                  <span className="font-mono font-medium text-[#03195B]">
                    {formatMoney(dateSavingsVsExact, curr)}
                  </span>{' '}
                  vs selected date
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onSearchDateShift(cheapestDateObj.departure_date, cheapestDateObj.return_date)
                  }
                  className="inline-flex min-h-[36px] cursor-pointer items-center rounded-[8px] bg-[#FFA45C] px-3.5 text-xs font-semibold text-[#03195B] transition-colors hover:bg-[#F59347]"
                >
                  Switch date
                </button>
              </div>
            ) : (
              <p className="text-xs text-[#5C6784]">
                Select any date bar above to re-run live fares for that day
              </p>
            )}
          </div>
        )}

        {/* 30-Day Price Forecast Panel */}
        {activeTab === 'forecast' && forecast && (
          <PriceForecastPanel
            forecast={forecast}
            curr={curr}
            onSearchDateShift={(dep) => onSearchDateShift(dep, result.request.return_date)}
          />
        )}

        {/* Nearby Airports Panel */}
        {activeTab === 'airports' && (
          <div
            className={`grid grid-cols-1 gap-3 ${
              result.nearby_comparison.length >= 3 ? 'md:grid-cols-3' : 'sm:grid-cols-2'
            }`}
          >
            {result.nearby_comparison.map((n) => {
              const isBestAir = bestAirport?.airport_code === n.airport_code
              const diff =
                bestAirport && n.est_true_total !== null && bestAirport.est_true_total !== null
                  ? Math.round(n.est_true_total - bestAirport.est_true_total)
                  : 0
              const impliedBag =
                n.est_true_total !== null && n.cheapest_base_fare !== null
                  ? Math.max(
                      0,
                      Math.round(n.est_true_total - n.cheapest_base_fare - n.ground_transfer_rt),
                    )
                  : 0

              const mathParts: string[] = []
              if (n.cheapest_base_fare !== null) {
                mathParts.push(`${formatMoney(n.cheapest_base_fare, curr)} fare`)
              }
              if (impliedBag > 0) mathParts.push(`${formatMoney(impliedBag, curr)} est. bag`)
              if (n.ground_transfer_rt > 0) {
                mathParts.push(`${formatMoney(n.ground_transfer_rt, curr)} transfer`)
              }

              return (
                <div
                  key={n.airport_code}
                  className={`flex items-center justify-between gap-3 rounded-[12px] border p-4 ${
                    isBestAir
                      ? 'border-[#FFA45C] bg-[#FFF8F2]'
                      : 'border-[#03195B]/8 bg-white'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-medium text-[#03195B] tabular-nums">
                        {n.airport_code}
                      </span>
                      <span className="text-xs text-[#5C6784]">
                        {n.transfer_minutes_each_way > 0
                          ? `+${n.transfer_minutes_each_way}m transfer`
                          : 'Selected origin'}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-[#4B5E8C] tabular-nums">
                      {mathParts.length > 0 ? mathParts.join(' + ') : n.status}
                    </div>
                  </div>

                  <div className="shrink-0 text-right tabular-nums">
                    <div className="font-mono text-base font-medium text-[#03195B]">
                      {formatMoney(n.est_true_total, curr)}
                    </div>
                    <div className={`text-xs font-medium ${isBestAir ? 'text-[#C2570A]' : 'text-[#5C6784]'}`}>
                      {isBestAir
                        ? `${n.nonstop_count} nonstop · Best`
                        : diff > 0
                          ? `+${formatMoney(diff, curr)}`
                          : n.status}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {/* Split Comparison Panel */}
        {activeTab === 'split' && split && split.available && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex items-center justify-between rounded-[12px] border border-[#03195B]/8 bg-[#FBF9F6] p-4">
                <div>
                  <div className="font-medium text-[#03195B]">
                    {result.request.trip_type === 'multi-city'
                      ? 'Single multi-city ticket'
                      : 'Single round-trip ticket'}
                  </div>
                  <div className="text-[#4B5E8C]">All segments protected on one booking</div>
                </div>
                <div className="font-mono text-base font-medium text-[#03195B] tabular-nums">
                  {formatMoney(split.best_roundtrip_total, curr)}
                </div>
              </div>

              <div className="flex items-center justify-between rounded-[12px] border border-[#03195B]/8 bg-white p-4">
                <div>
                  <div className="font-medium text-[#03195B]">
                    {result.request.trip_type === 'multi-city'
                      ? 'Separate one-way tickets'
                      : '2 separate one-way tickets'}
                  </div>
                  <div className="text-[#4B5E8C]">
                    {[split.outbound_airline, split.return_airline].filter(Boolean).join(' + ')}
                  </div>
                </div>
                <div className="font-mono text-base font-semibold text-[#03195B] tabular-nums">
                  {formatMoney(split.best_split_total, curr)}
                </div>
              </div>
            </div>

            {split.is_mixed_carrier && (
              <div className="flex items-start gap-2 rounded-[10px] border border-red-200 bg-red-50/70 p-3 text-xs text-red-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" strokeWidth={1.5} />
                <span>{split.warning}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  )
}

function PriceForecastPanel({
  forecast,
  curr,
  onSearchDateShift,
}: {
  forecast: PriceForecastOut
  curr: string
  onSearchDateShift: (dep: string) => void
}) {
  const signalLabel =
    forecast.position_label ||
    (forecast.signal === 'buy_now'
      ? 'Below 30-day window'
      : forecast.signal === 'wait'
        ? 'Above 30-day window'
        : forecast.signal === 'insufficient_data'
          ? 'Insufficient data'
          : 'Near 30-day typical')

  const dotCls =
    forecast.signal === 'buy_now'
      ? 'bg-emerald-600'
      : forecast.signal === 'wait'
        ? 'bg-[#FFA45C]'
        : 'bg-[#5C6784]'

  const basisBadge =
    forecast.insights_source === 'serpapi_google_flights'
      ? 'Google 60d history'
      : `${forecast.forward_curve.length}d window · ${forecast.observed_snapshot_count} tracked`

  const curve = forecast.forward_curve
  const width = 660
  const height = 185
  const padX = 28
  const padY = 20

  const fares = curve.map((c) => c.base_fare)
  const minVal = fares.length ? Math.min(...fares) : forecast.current_base_fare
  const maxVal = fares.length ? Math.max(...fares) : forecast.current_base_fare
  const span = Math.max(1, maxVal - minVal)

  const coords = curve.map((pt, i) => {
    const x =
      curve.length <= 1 ? width / 2 : padX + (i / (curve.length - 1)) * (width - padX * 2)
    const y = height - padY - ((pt.base_fare - minVal) / span) * (height - padY * 2)
    return { ...pt, x, y }
  })

  const pathD = coords
    .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ')

  const p25Y =
    forecast.window_p25 !== null && fares.length > 0
      ? height - padY - ((forecast.window_p25 - minVal) / span) * (height - padY * 2)
      : null

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <div className="flex flex-col justify-between gap-4 rounded-[12px] border border-[#03195B]/8 bg-[#FBF9F6] p-4 lg:col-span-5">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-sm font-medium text-[#03195B]">
              <span className={`h-2 w-2 rounded-full ${dotCls}`} aria-hidden="true" />
              <span>{signalLabel}</span>
            </span>
            <span className="font-mono text-xs text-[#5C6784]">
              {basisBadge}
            </span>
          </div>

          <div className="text-sm font-medium text-[#03195B]">{forecast.headline}</div>
          <p className="text-xs leading-relaxed text-[#4B5E8C]">{forecast.rationale}</p>
        </div>

        <div className="grid grid-cols-2 gap-3 text-xs tabular-nums">
          <div className="rounded-[8px] border border-[#03195B]/8 bg-white p-3">
            <div className="text-[#5C6784]">
              {forecast.typical_price_low !== null && forecast.typical_price_high !== null
                ? 'Google typical range'
                : '30-day window range'}
            </div>
            <div className="mt-1 font-mono font-medium text-[#03195B]">
              {forecast.typical_price_low !== null && forecast.typical_price_high !== null
                ? `${formatMoney(forecast.typical_price_low, curr)} – ${formatMoney(forecast.typical_price_high, curr)}`
                : forecast.window_min !== null && forecast.window_max !== null
                  ? `${formatMoney(forecast.window_min, curr)} – ${formatMoney(forecast.window_max, curr)}`
                  : '—'}
            </div>
          </div>
          <div className="rounded-[8px] border border-[#03195B]/8 bg-white p-3">
            <div className="text-[#5C6784]">
              {forecast.google_price_history && forecast.google_price_history.length > 0
                ? 'Historical samples'
                : 'Best weekday'}
            </div>
            <div className="mt-1 font-mono font-medium text-[#03195B]">
              {forecast.google_price_history && forecast.google_price_history.length > 0
                ? `${forecast.google_price_history.length} pts · ${forecast.observed_snapshot_count} saved`
                : `${forecast.cheapest_day_of_week || '—'} · ${forecast.observed_snapshot_count} saved`}
            </div>
          </div>
        </div>
      </div>

      <div className="flex flex-col justify-between gap-3 rounded-[12px] border border-[#03195B]/8 bg-white p-4 lg:col-span-7">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-sm font-medium text-[#03195B]">
            Live 30-day forward base fare
          </span>
          {forecast.cheapest_forward_date && forecast.window_min !== null && (
            <button
              type="button"
              onClick={() => onSearchDateShift(forecast.cheapest_forward_date!)}
              className="inline-flex min-h-[32px] cursor-pointer items-center rounded-[8px] border border-[#03195B]/10 bg-[#F3EFEA] px-3 font-mono text-xs font-medium text-[#03195B] transition-colors hover:border-[#FFA45C] hover:bg-[#FFF8F2]"
            >
              Low: {formatMonthDay(forecast.cheapest_forward_date)} ({formatMoney(forecast.window_min, curr)})
            </button>
          )}
        </div>

        {coords.length >= 2 ? (
          <div className="w-full overflow-x-auto">
            <svg
              viewBox={`0 0 ${width} ${height}`}
              className="h-44 w-full min-w-[360px]"
              role="img"
              aria-label="Live 30-day flight fare trend chart"
            >
              <line x1={padX} y1={padY} x2={width - padX} y2={padY} stroke="#E5E7EB" strokeWidth={1} />
              <line x1={padX} y1={height / 2} x2={width - padX} y2={height / 2} stroke="#E5E7EB" strokeWidth={1} />
              <line x1={padX} y1={height - padY} x2={width - padX} y2={height - padY} stroke="#D1D5DB" strokeWidth={1} />

              {p25Y !== null && (
                <>
                  <rect
                    x={padX}
                    y={p25Y}
                    width={width - padX * 2}
                    height={Math.max(0, height - padY - p25Y)}
                    fill="#F3EFEA"
                    fillOpacity={0.6}
                    rx={4}
                  />
                  <line
                    x1={padX}
                    y1={p25Y}
                    x2={width - padX}
                    y2={p25Y}
                    stroke="#9CA3AF"
                    strokeDasharray="4 4"
                    strokeWidth={1}
                  />
                </>
              )}

              <path
                d={pathD}
                fill="none"
                stroke="#03195B"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {coords.map((pt) => {
                const isMin = pt.base_fare === minVal
                return (
                  <g key={pt.departure_date}>
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={pt.is_target_date ? 5 : isMin ? 4 : 2.5}
                      fill={pt.is_target_date ? '#FFA45C' : isMin ? '#16A34A' : '#5C6784'}
                      stroke="#FFFFFF"
                      strokeWidth={1.5}
                    >
                      <title>
                        {pt.departure_date} ({pt.day_of_week}): {formatMoney(pt.base_fare, curr)}
                      </title>
                    </circle>
                  </g>
                )
              })}
            </svg>
            <div className="mt-1 flex items-center justify-between gap-3 font-mono text-xs text-[#5C6784] tabular-nums">
              <span className="shrink-0 whitespace-nowrap">{formatMonthDay(coords[0].departure_date)}</span>
              <span className="truncate text-center">{forecast.data_basis_note}</span>
              <span className="shrink-0 whitespace-nowrap">{formatMonthDay(coords[coords.length - 1].departure_date)}</span>
            </div>
          </div>
        ) : (
          <div className="rounded-[10px] border border-dashed border-[#03195B]/15 bg-[#FBF9F6] p-4 text-center text-xs text-[#5C6784]">
            Live forward curve returned {coords.length} date point(s). Recorded snapshots plot as alert checks run.
          </div>
        )}
      </div>
    </div>
  )
}
