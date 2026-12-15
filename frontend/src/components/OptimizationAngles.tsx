import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  CalendarRange,
  CheckCircle2,
  MapPin,
  Split,
  TrendingUp,
} from 'lucide-react'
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
    if (hasForecast) tabs.push({ id: 'forecast', label: 'Price forecast' })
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
      forecast.percentile_rank !== null
        ? `${forecast.percentile_rank}th percentile of 30-day curve · ${forecast.confidence} confidence`
        : `${forecast.confidence} confidence signal`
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
    <section className="overflow-hidden rounded-[20px] border border-[#A9CDF3] bg-white">
      {/* Unified Pill Tab Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#CBE9FD] bg-[#EEF6FE] px-4 py-2.5">
        <div
          role="tablist"
          aria-label="Deal optimization insights"
          className="no-scrollbar flex w-full flex-nowrap items-center gap-1.5 overflow-x-auto sm:w-auto sm:flex-wrap"
        >
          {availableTabs.map((t) => {
            const active = activeTab === t.id
            const Icon =
              t.id === 'dates'
                ? CalendarRange
                : t.id === 'forecast'
                  ? TrendingUp
                  : t.id === 'airports'
                    ? MapPin
                    : Split
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(t.id)}
                className={`inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-xs font-medium transition-colors sm:min-h-[44px] ${
                  active
                    ? 'bg-[#03195B] text-white'
                    : 'border border-[#03195B]/12 bg-white text-[#52679B] hover:border-[#1951FC] hover:text-[#03195B]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
                <span>{t.label}</span>
              </button>
            )
          })}
        </div>

        {tabHint && (
          <span
            className={`font-mono text-xs font-medium text-[#52679B] tabular-nums ${
              activeTab === 'dates' && dateSavingsVsExact > 0 ? 'hidden sm:inline' : ''
            }`}
          >
            {tabHint}
          </span>
        )}
      </div>

      {/* Tab Body */}
      <div className="p-4 sm:p-5">
        {/* Soarly 7-Day Bottom-Aligned Fare Strip (height proportional to fare, selected in #1951FC, others #CBE9FD) */}
        {activeTab === 'dates' && (
          <div className="space-y-3">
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
                      className={`flex snap-start cursor-pointer flex-col items-center justify-end rounded-[14px] px-1.5 py-2.5 text-center transition-opacity hover:opacity-90 sm:px-2 ${
                        pt.is_exact_date
                          ? 'bg-[#1951FC] text-white'
                          : 'bg-[#CBE9FD] text-[#03195B]'
                      }`}
                    >
                      <span className="whitespace-nowrap text-[11px] font-medium leading-tight opacity-90">
                        {pt.day_of_week} {pt.departure_date.slice(8)}
                      </span>
                      <span className="mt-0.5 whitespace-nowrap font-mono text-xs font-semibold leading-tight sm:text-sm">
                        {pt.base_fare !== null ? formatMoney(pt.base_fare, curr) : '—'}
                      </span>
                      {isCheapest && !pt.is_exact_date && (
                        <span className="mt-0.5 text-[10px] font-semibold leading-none text-[#1951FC]">
                          Low
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>

            {dateSavingsVsExact > 0 && cheapestDateObj ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[#A9CDF3] bg-[#EEF6FE] px-4 py-2.5 text-xs">
                <span className="font-medium text-[#03195B]">
                  {formatMonthDay(cheapestDateObj.departure_date)} saves{' '}
                  <strong>{formatMoney(dateSavingsVsExact, curr)}</strong> vs your selected date.
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onSearchDateShift(cheapestDateObj.departure_date, cheapestDateObj.return_date)
                  }
                  className="inline-flex min-h-[44px] cursor-pointer items-center gap-1 rounded-[14px] bg-[#1951FC] px-4 font-semibold text-white hover:bg-[#123FD0]"
                >
                  <span>Switch date</span>
                  <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-xs text-[#52679B]">
                <CheckCircle2 className="h-4 w-4 text-[#1951FC]" strokeWidth={1.5} />
                <span>Click any date bar above to re-run live fares for that day.</span>
              </div>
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
                  className={`flex items-center justify-between gap-3 rounded-[16px] border p-4 ${
                    isBestAir
                      ? 'border-[#1951FC] bg-[#EEF6FE]'
                      : 'border-[#A9CDF3] bg-[#F8FBFF]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-[#03195B] tabular-nums">
                        {n.airport_code}
                      </span>
                      <span className="text-xs text-[#52679B]">
                        {n.transfer_minutes_each_way > 0
                          ? `+${n.transfer_minutes_each_way}m transfer`
                          : 'Selected origin'}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-[#52679B] tabular-nums">
                      {mathParts.length > 0 ? mathParts.join(' + ') : n.status}
                    </div>
                  </div>

                  <div className="shrink-0 text-right tabular-nums">
                    <div className="font-mono text-base font-semibold text-[#03195B]">
                      {formatMoney(n.est_true_total, curr)}
                    </div>
                    <div className="text-xs font-medium text-[#1951FC]">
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
              <div className="flex items-center justify-between rounded-[16px] border border-[#A9CDF3] bg-[#F8FBFF] p-4">
                <div>
                  <div className="font-semibold text-[#03195B]">
                    {result.request.trip_type === 'multi-city'
                      ? 'Single multi-city ticket'
                      : 'Single round-trip ticket'}
                  </div>
                  <div className="text-[#52679B]">All segments protected on one booking</div>
                </div>
                <div className="font-mono text-base font-semibold text-[#03195B] tabular-nums">
                  {formatMoney(split.best_roundtrip_total, curr)}
                </div>
              </div>

              <div className="flex items-center justify-between rounded-[16px] border border-[#A9CDF3] bg-[#EEF6FE] p-4">
                <div>
                  <div className="font-semibold text-[#03195B]">
                    {result.request.trip_type === 'multi-city'
                      ? 'Separate one-way tickets'
                      : '2 separate one-way tickets'}
                  </div>
                  <div className="text-[#52679B]">
                    {[split.outbound_airline, split.return_airline].filter(Boolean).join(' + ')}
                  </div>
                </div>
                <div className="font-mono text-base font-bold text-[#03195B] tabular-nums">
                  {formatMoney(split.best_split_total, curr)}
                </div>
              </div>
            </div>

            {split.is_mixed_carrier && (
              <div className="flex items-start gap-2 rounded-[14px] border border-[#A9CDF3] bg-[#CBE9FD] p-3 text-xs text-[#03195B]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#1951FC]" strokeWidth={1.5} />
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
    forecast.signal === 'buy_now'
      ? 'Buy now'
      : forecast.signal === 'wait'
        ? 'Wait & track'
        : 'Watch closely'

  const dotCls =
    forecast.signal === 'buy_now'
      ? 'bg-emerald-600'
      : forecast.signal === 'wait'
        ? 'bg-[#1951FC]'
        : 'bg-[#03195B]'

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
      <div className="flex flex-col justify-between gap-4 rounded-[16px] border border-[#A9CDF3] bg-[#EEF6FE] p-4 lg:col-span-5">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-sm font-semibold text-[#03195B]">
              <span className={`h-2.5 w-2.5 rounded-full ${dotCls}`} aria-hidden="true" />
              <span>{signalLabel}</span>
            </span>
            <span className="rounded-full border border-[#A9CDF3] bg-white px-2.5 py-0.5 font-mono text-xs capitalize text-[#52679B]">
              {forecast.confidence} confidence
            </span>
          </div>

          <div className="text-sm font-semibold text-[#03195B]">{forecast.headline}</div>
          <p className="text-xs leading-relaxed text-[#52679B]">{forecast.rationale}</p>
        </div>

        <div className="grid grid-cols-2 gap-2.5 text-xs tabular-nums">
          <div className="rounded-[14px] border border-[#A9CDF3] bg-white p-3">
            <div className="text-[#52679B]">30-day range</div>
            <div className="mt-1 font-mono font-semibold text-[#03195B]">
              {forecast.window_min !== null && forecast.window_max !== null
                ? `${formatMoney(forecast.window_min, curr)} – ${formatMoney(forecast.window_max, curr)}`
                : '—'}
            </div>
          </div>
          <div className="rounded-[14px] border border-[#A9CDF3] bg-white p-3">
            <div className="text-[#52679B]">Best weekday</div>
            <div className="mt-1 font-mono font-semibold text-[#03195B]">
              {forecast.cheapest_day_of_week || '—'} · {forecast.observed_snapshot_count} saved
            </div>
          </div>
        </div>
      </div>

      <div className="flex flex-col justify-between gap-2.5 rounded-[16px] border border-[#A9CDF3] bg-white p-4 lg:col-span-7">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-sm font-semibold text-[#03195B]">
            Live 30-day forward base fare
          </span>
          {forecast.cheapest_forward_date && forecast.window_min !== null && (
            <button
              type="button"
              onClick={() => onSearchDateShift(forecast.cheapest_forward_date!)}
              className="inline-flex min-h-[36px] cursor-pointer items-center gap-1 rounded-full bg-[#CBE9FD] px-3 text-xs font-semibold text-[#03195B] hover:bg-[#A9CDF3]"
            >
              <span>
                Window low: {formatMonthDay(forecast.cheapest_forward_date)} (
                {formatMoney(forecast.window_min, curr)})
              </span>
              <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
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
              <line x1={padX} y1={padY} x2={width - padX} y2={padY} stroke="#CBE9FD" strokeWidth={1} />
              <line x1={padX} y1={height / 2} x2={width - padX} y2={height / 2} stroke="#CBE9FD" strokeWidth={1} />
              <line x1={padX} y1={height - padY} x2={width - padX} y2={height - padY} stroke="#A9CDF3" strokeWidth={1} />

              {p25Y !== null && (
                <>
                  <rect
                    x={padX}
                    y={p25Y}
                    width={width - padX * 2}
                    height={Math.max(0, height - padY - p25Y)}
                    fill="#CBE9FD"
                    fillOpacity={0.45}
                    rx={6}
                  />
                  <line
                    x1={padX}
                    y1={p25Y}
                    x2={width - padX}
                    y2={p25Y}
                    stroke="#3781FC"
                    strokeDasharray="4 4"
                    strokeWidth={1.2}
                  />
                </>
              )}

              <path
                d={pathD}
                fill="none"
                stroke="#1951FC"
                strokeWidth={2.5}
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
                      r={pt.is_target_date ? 5.5 : isMin ? 4.5 : 2.5}
                      fill={pt.is_target_date ? '#1951FC' : isMin ? '#046C4E' : '#3781FC'}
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
            <div className="mt-1 flex items-center justify-between gap-3 font-mono text-xs text-[#52679B] tabular-nums">
              <span className="shrink-0 whitespace-nowrap">{formatMonthDay(coords[0].departure_date)}</span>
              <span className="truncate text-center">{forecast.data_basis_note}</span>
              <span className="shrink-0 whitespace-nowrap">{formatMonthDay(coords[coords.length - 1].departure_date)}</span>
            </div>
          </div>
        ) : (
          <div className="rounded-[14px] border border-dashed border-[#A9CDF3] bg-[#F8FBFF] p-4 text-center text-xs text-[#52679B]">
            Live forward curve returned {coords.length} date point(s). Recorded snapshots plot as alert checks run.
          </div>
        )}
      </div>
    </div>
  )
}
