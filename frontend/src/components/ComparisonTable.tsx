import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Armchair,
  ChevronDown,
  Leaf,
  Loader2,
  Luggage,
  Moon,
  Plane,
  Plug,
  ShieldAlert,
  Sun,
  Tv,
  Utensils,
  Wifi,
} from 'lucide-react'
import { fetchFlightBookingOptions } from '../api'
import { AirlineLogo, AirlineLogoGroup } from './AirlineLogo'
import { PlatformLogo } from './PlatformLogo'
import type {
  BookingPlatformPrice,
  FlightLegOut,
  FlightOption,
  SearchRequest,
  SearchResponse,
} from '../types'
import {
  formatBaggageSummary,
  formatDateShort,
  formatDuration,
  formatMoney,
  formatTimeShort,
} from '../utils/format'

interface ComparisonTableProps {
  result: SearchResponse
  selectedOptionId: string | null
  onSelectOption: (id: string | null) => void
  serpApiEnabled?: boolean
}

function formatSeatQuality(q?: string | null): string | null {
  if (!q) return null
  if (q === 'below_average') return 'Tight legroom'
  if (q === 'above_average') return 'Extra legroom'
  if (q === 'extra_reclining') return 'Extra recline'
  if (q === 'lie_flat' || q === 'lie_flat_suite_with_door') return 'Lie-flat seat'
  if (q === 'average') return null
  return q.replace(/_/g, ' ')
}

function getDepartureTimeBucket(opt: FlightOption): 'day' | 'night' {
  const dep = opt.outbound_legs[0]?.departure_time ?? ''
  const timePart = dep.includes(' ') ? dep.split(' ')[1] : dep
  const hour = Number.parseInt((timePart || '').split(':')[0] ?? '', 10)
  if (Number.isNaN(hour)) return 'day'
  return hour >= 6 && hour < 18 ? 'day' : 'night'
}

function buildAggregatorLinks(opt: FlightOption, req: SearchRequest) {
  const from = opt.origin_airport.toUpperCase()
  const to = opt.destination_airport.toUpperCase()
  const dep = opt.departure_date
  const ret = opt.return_date
  const adults = req.adults || 1
  const curr = (opt.true_cost.base_fare_currency || req.currency || 'AED').toUpperCase()

  if (req.trip_type === 'multi-city' && opt.segment_legs && opt.segment_legs.length >= 2) {
    const legSpecs = opt.segment_legs.map((seg, idx) => {
      const segFrom = (seg[0]?.departure_airport || req.legs?.[idx]?.origin || from).toUpperCase()
      const segTo = (
        seg[seg.length - 1]?.arrival_airport ||
        req.legs?.[idx]?.destination ||
        to
      ).toUpperCase()
      const rawTimeDate = seg[0]?.departure_time?.slice(0, 10)
      const segDate =
        rawTimeDate && /^\d{4}-\d{2}-\d{2}$/.test(rawTimeDate)
          ? rawTimeDate
          : req.legs?.[idx]?.departure_date || dep
      return { segFrom, segTo, segDate }
    })
    const kayakSegs = legSpecs.map((s) => `${s.segFrom}-${s.segTo}/${s.segDate}`).join('/')
    const skySegs = legSpecs
      .map((s) => `${s.segFrom.toLowerCase()}/${s.segDate}/${s.segTo.toLowerCase()}`)
      .join('/')

    return [
      {
        name: 'Skyscanner',
        domain: 'skyscanner.com',
        url: `https://www.skyscanner.com/transport/d/${skySegs}/?adults=${adults}&currency=${curr}`,
      },
      {
        name: 'Kayak',
        domain: 'kayak.com',
        url: `https://www.kayak.com/flights/${kayakSegs}/${adults}adults?sort=price_a&currency=${curr}`,
      },
      {
        name: 'Momondo',
        domain: 'momondo.com',
        url: `https://www.momondo.com/flight-search/${kayakSegs}/${adults}adults?sort=price_a`,
      },
    ]
  }

  const depYm = dep.replace(/-/g, '').slice(2)
  const retYm = ret ? `/${ret.replace(/-/g, '').slice(2)}` : ''

  return [
    {
      name: 'Skyscanner',
      domain: 'skyscanner.com',
      url: `https://www.skyscanner.com/transport/flights/${from.toLowerCase()}/${to.toLowerCase()}/${depYm}${retYm}/?adults=${adults}&currency=${curr}`,
    },
    {
      name: 'Kayak',
      domain: 'kayak.com',
      url: `https://www.kayak.com/flights/${from}-${to}/${dep}${ret ? `/${ret}` : ''}/${adults}adults?sort=price_a&currency=${curr}`,
    },
    {
      name: 'Momondo',
      domain: 'momondo.com',
      url: `https://www.momondo.com/flight-search/${from}-${to}/${dep}${ret ? `/${ret}` : ''}/${adults}adults?sort=price_a`,
    },
    {
      name: 'Wego',
      domain: 'wego.com',
      url: `https://www.wego.com/flights/searches?from=${from}&to=${to}&departureDate=${dep}${ret ? `&returnDate=${ret}` : ''}&adults=${adults}&currency=${curr}`,
    },
  ]
}

function LegTimeline({ label, legs }: { label: string; legs: FlightLegOut[] }) {
  if (legs.length === 0) return null
  return (
    <div className="space-y-2">
      <div className="text-xs font-medium text-[#03195B]">{label}</div>
      <div className="space-y-2">
        {legs.map((leg, idx) => {
          const qualityText = formatSeatQuality(leg.seat_quality)
          const hasAmenities = Boolean(
            leg.aircraft ||
              leg.legroom ||
              leg.operating_airline ||
              leg.wifi ||
              leg.power ||
              leg.usb_power ||
              leg.in_seat_video ||
              leg.co2_emissions_g,
          )
          return (
            <div key={`${leg.flight_number}-${idx}`} className="space-y-1">
              <div className="space-y-2 rounded-[12px] border border-[#03195B]/8 bg-white p-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <AirlineLogo code={leg.airline_code} name={leg.airline_name} size="sm" />
                    <span className="font-mono font-medium text-[#03195B] tabular-nums">
                      {leg.flight_number}
                    </span>
                    <span className="text-[#4B5E8C]">{leg.airline_name}</span>
                  </div>
                  <div className="flex items-center gap-2 font-mono text-xs font-medium text-[#03195B] tabular-nums">
                    <span>
                      {leg.departure_airport} {formatTimeShort(leg.departure_time)}
                    </span>
                    <span className="text-[#5C6784]">──</span>
                    <span>
                      {leg.arrival_airport} {formatTimeShort(leg.arrival_time)}
                    </span>
                    <span className="font-sans font-normal text-[#5C6784]">
                      ({formatDuration(leg.duration_minutes)})
                    </span>
                  </div>
                </div>

                {hasAmenities && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[#03195B]/8 pt-2 text-xs text-[#5C6784]">
                    {leg.aircraft && (
                      <span className="inline-flex items-center gap-1.5">
                        <Plane className="h-4 w-4 text-[#5C6784]" strokeWidth={1.5} />
                        {leg.aircraft}
                      </span>
                    )}
                    {leg.legroom && (
                      <span className="tabular-nums">
                        {leg.legroom}
                        {qualityText ? ` · ${qualityText}` : ''}
                      </span>
                    )}
                    {leg.operating_airline && <span>Operated by {leg.operating_airline}</span>}
                    {leg.wifi === true && (
                      <span className="inline-flex items-center gap-1.5">
                        <Wifi className="h-4 w-4 text-[#5C6784]" strokeWidth={1.5} />
                        {leg.wifi_tier === 'free' ? 'Free Wi-Fi' : 'Paid Wi-Fi'}
                      </span>
                    )}
                    {(leg.power || leg.usb_power) && (
                      <span className="inline-flex items-center gap-1.5">
                        <Plug className="h-4 w-4 text-[#5C6784]" strokeWidth={1.5} />
                        {leg.power && leg.usb_power
                          ? 'AC & USB power'
                          : leg.usb_power
                            ? 'USB power'
                            : 'In-seat power'}
                      </span>
                    )}
                    {leg.in_seat_video && (
                      <span className="inline-flex items-center gap-1.5">
                        <Tv className="h-4 w-4 text-[#5C6784]" strokeWidth={1.5} />
                        Seatback TV
                      </span>
                    )}
                    {typeof leg.co2_emissions_g === 'number' && leg.co2_emissions_g > 0 && (
                      <span className="inline-flex items-center gap-1.5 tabular-nums">
                        <Leaf className="h-4 w-4 text-[#5C6784]" strokeWidth={1.5} />
                        ~{Math.round(leg.co2_emissions_g / 1000)} kg CO₂
                      </span>
                    )}
                  </div>
                )}
              </div>
              {leg.layover_after_minutes !== null && leg.layover_after_minutes > 0 && (
                <div
                  className={`px-2 text-xs font-medium tabular-nums ${
                    leg.is_overnight_layover || leg.layover_after_minutes > 300
                      ? 'text-amber-800'
                      : 'text-[#5C6784]'
                  }`}
                >
                  Layover at {leg.layover_airport || leg.arrival_airport}:{' '}
                  {formatDuration(leg.layover_after_minutes)}
                  {leg.is_overnight_layover ? ' (Overnight)' : ''}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function ComparisonTable({
  result,
  selectedOptionId,
  onSelectOption,
  serpApiEnabled = false,
}: ComparisonTableProps) {
  const [tab, setTab] = useState<'cheapest' | 'finalists' | 'best' | 'all'>('finalists')
  const [airlineFilter, setAirlineFilter] = useState<string | null>(null)
  const [timeFilter, setTimeFilter] = useState<'all' | 'day' | 'night'>('all')
  const [localAdjustments, setLocalAdjustments] = useState<
    Record<string, { bag: number; ground: number }>
  >({})
  const [platformCache, setPlatformCache] = useState<Record<string, BookingPlatformPrice[]>>({})
  const [platformLoading, setPlatformLoading] = useState<Record<string, boolean>>({})
  const [platformChecked, setPlatformChecked] = useState<Record<string, boolean>>({})
  const platformRequestedRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    setTab('finalists')
    setAirlineFilter(null)
    setTimeFilter('all')
    setLocalAdjustments({})
    setPlatformCache({})
    setPlatformLoading({})
    setPlatformChecked({})
    platformRequestedRef.current = new Set()
  }, [result.search_id])

  const getAdjustedCost = useCallback(
    (opt: FlightOption) => {
      const adj = localAdjustments[opt.id]
      const bag = adj ? adj.bag : opt.true_cost.estimated_bag_fee
      const ground = adj ? adj.ground : opt.true_cost.ground_transfer_cost
      const total = opt.true_cost.base_fare + bag + opt.true_cost.estimated_seat_fee + ground
      return { bag, ground, total }
    },
    [localAdjustments],
  )

  const uniqueAirlines = useMemo(
    () => Array.from(new Set(result.all_options.flatMap((o) => o.airlines).filter(Boolean))),
    [result.all_options],
  )

  const bestSorted = useMemo(
    () =>
      [...result.all_options].sort(
        (a, b) =>
          a.score - b.score || a.true_cost.estimated_true_total - b.true_cost.estimated_true_total,
      ),
    [result.all_options],
  )

  const cheapestSorted = useMemo(
    () =>
      [...result.all_options].sort(
        (a, b) =>
          getAdjustedCost(a).total - getAdjustedCost(b).total ||
          a.true_cost.base_fare - b.true_cost.base_fare ||
          a.total_duration_minutes - b.total_duration_minutes,
      ),
    [result.all_options, getAdjustedCost],
  )

  const allSorted = useMemo(
    () =>
      [...result.all_options].sort(
        (a, b) =>
          getAdjustedCost(a).total - getAdjustedCost(b).total ||
          a.departure_date.localeCompare(b.departure_date) ||
          (a.outbound_legs[0]?.departure_time ?? '').localeCompare(
            b.outbound_legs[0]?.departure_time ?? '',
          ),
      ),
    [result.all_options, getAdjustedCost],
  )

  const baseList =
    tab === 'finalists'
      ? result.top_options
      : tab === 'best'
        ? bestSorted
        : tab === 'cheapest'
          ? cheapestSorted
          : allSorted

  const airlineFiltered = airlineFilter
    ? baseList.filter((o) => o.airlines.includes(airlineFilter))
    : baseList

  const dayCount = useMemo(
    () => airlineFiltered.filter((o) => getDepartureTimeBucket(o) === 'day').length,
    [airlineFiltered],
  )
  const nightCount = useMemo(
    () => airlineFiltered.filter((o) => getDepartureTimeBucket(o) === 'night').length,
    [airlineFiltered],
  )

  const displayed =
    timeFilter === 'all'
      ? airlineFiltered
      : airlineFiltered.filter((o) => getDepartureTimeBucket(o) === timeFilter)

  const handleCheckPartnerPrices = useCallback(
    (target: FlightOption) => {
      if (
        platformRequestedRef.current.has(target.id) ||
        target.is_self_transfer ||
        target.angle_tag === 'Split 2× One-Way' ||
        target.outbound_legs.length === 0
      ) {
        return
      }
      platformRequestedRef.current.add(target.id)
      setPlatformLoading((prev) => ({ ...prev, [target.id]: true }))
      fetchFlightBookingOptions(target, result.request)
        .then((res) => {
          setPlatformCache((prev) => ({ ...prev, [target.id]: res.options ?? [] }))
        })
        .catch(() => {
          setPlatformCache((prev) => ({ ...prev, [target.id]: [] }))
        })
        .finally(() => {
          setPlatformLoading((prev) => ({ ...prev, [target.id]: false }))
          setPlatformChecked((prev) => ({ ...prev, [target.id]: true }))
        })
    },
    [result.request],
  )

  if (result.top_options.length === 0) {
    return (
      <section className="rounded-[16px] border border-[#03195B]/10 bg-white p-6 text-center">
        <p className="text-sm font-medium text-[#03195B]">No live flights matched your search</p>
        <p className="mt-1 text-xs text-[#5C6784]">
          Try enabling “Include 1-stop layovers”, checking nearby airports, or picking another date
        </p>
      </section>
    )
  }

  return (
    <section className="space-y-4">
      {/* Quiet Segmented Sort & Filter Bar */}
      <div className="space-y-2.5">
        <div className="flex flex-col gap-2.5 min-[900px]:flex-row min-[900px]:items-center min-[900px]:justify-between">
          <div
            role="tablist"
            aria-label="Sort and view flights"
            className="no-scrollbar inline-flex flex-nowrap items-center gap-1 overflow-x-auto rounded-[12px] bg-[#F3EFEA] p-1"
          >
            {(
              [
                { id: 'finalists', label: `Top picks`, count: result.top_options.length },
                { id: 'cheapest', label: 'Cheapest', count: null },
                { id: 'best', label: 'Best balance', count: null },
                { id: 'all', label: 'All', count: allSorted.length },
              ] as const
            ).map((item) => {
              const active = tab === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(item.id)}
                  className={`inline-flex min-h-[36px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[8px] px-3 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-white text-[#03195B] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : 'text-[#4B5E8C] hover:text-[#03195B]'
                  }`}
                >
                  <span>{item.label}</span>
                  {item.count !== null && (
                    <span className="font-mono text-xs text-[#5C6784] tabular-nums">
                      {item.count}
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          <div
            role="group"
            aria-label="Filter flights by departure time"
            className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 min-[900px]:flex-wrap"
          >
            <button
              type="button"
              onClick={() => setTimeFilter('all')}
              className={`min-h-[36px] shrink-0 cursor-pointer whitespace-nowrap rounded-[8px] border px-3 text-xs font-medium transition-colors ${
                timeFilter === 'all'
                  ? 'border-[#FFA45C] bg-[#FFF6EE] text-[#03195B]'
                  : 'border-[#03195B]/10 bg-white text-[#4B5E8C] hover:border-[#03195B]/25 hover:text-[#03195B]'
              }`}
            >
              All times
            </button>
            <button
              type="button"
              onClick={() => setTimeFilter((cur) => (cur === 'day' ? 'all' : 'day'))}
              className={`inline-flex min-h-[36px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[8px] border px-3 text-xs font-medium tabular-nums transition-colors ${
                timeFilter === 'day'
                  ? 'border-[#FFA45C] bg-[#FFF6EE] text-[#03195B]'
                  : 'border-[#03195B]/10 bg-white text-[#4B5E8C] hover:border-[#03195B]/25 hover:text-[#03195B]'
              }`}
            >
              <Sun className="h-4 w-4 opacity-75" strokeWidth={1.5} />
              <span>Day</span>
              <span className="font-mono opacity-75">{dayCount}</span>
            </button>
            <button
              type="button"
              onClick={() => setTimeFilter((cur) => (cur === 'night' ? 'all' : 'night'))}
              className={`inline-flex min-h-[36px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[8px] border px-3 text-xs font-medium tabular-nums transition-colors ${
                timeFilter === 'night'
                  ? 'border-[#FFA45C] bg-[#FFF6EE] text-[#03195B]'
                  : 'border-[#03195B]/10 bg-white text-[#4B5E8C] hover:border-[#03195B]/25 hover:text-[#03195B]'
              }`}
            >
              <Moon className="h-4 w-4 opacity-75" strokeWidth={1.5} />
              <span>Night</span>
              <span className="font-mono opacity-75">{nightCount}</span>
            </button>
            {uniqueAirlines.length > 1 && (
              <>
                <span className="mx-1 h-4 w-px shrink-0 bg-[#03195B]/12 min-[900px]:hidden" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => setAirlineFilter(null)}
                  className={`min-h-[36px] shrink-0 cursor-pointer whitespace-nowrap rounded-[8px] border px-3 text-xs font-medium transition-colors min-[900px]:hidden ${
                    airlineFilter === null
                      ? 'border-[#FFA45C] bg-[#FFF6EE] text-[#03195B]'
                      : 'border-[#03195B]/10 bg-white text-[#4B5E8C]'
                  }`}
                >
                  All airlines
                </button>
                {uniqueAirlines.map((name) => (
                  <button
                    key={`mob-${name}`}
                    type="button"
                    onClick={() => setAirlineFilter((cur) => (cur === name ? null : name))}
                    className={`min-h-[36px] shrink-0 cursor-pointer whitespace-nowrap rounded-[8px] border px-3 text-xs font-medium transition-colors min-[900px]:hidden ${
                      airlineFilter === name
                        ? 'border-[#FFA45C] bg-[#FFF6EE] text-[#03195B]'
                        : 'border-[#03195B]/10 bg-white text-[#4B5E8C]'
                    }`}
                  >
                    {name}
                  </button>
                ))}
              </>
            )}
          </div>
        </div>

        {/* Desktop Carrier Filter Strip */}
        {uniqueAirlines.length > 1 && (
          <div className="hidden flex-wrap items-center gap-1.5 min-[900px]:flex">
            <button
              type="button"
              onClick={() => setAirlineFilter(null)}
              className={`min-h-[32px] cursor-pointer rounded-[8px] border px-3 text-xs font-medium transition-colors ${
                airlineFilter === null
                  ? 'border-[#FFA45C] bg-[#FFF6EE] text-[#03195B]'
                  : 'border-[#03195B]/10 bg-white text-[#4B5E8C] hover:border-[#03195B]/25 hover:text-[#03195B]'
              }`}
            >
              All airlines
            </button>
            {uniqueAirlines.map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => setAirlineFilter((cur) => (cur === name ? null : name))}
                className={`min-h-[32px] cursor-pointer rounded-[8px] border px-3 text-xs font-medium transition-colors ${
                  airlineFilter === name
                    ? 'border-[#FFA45C] bg-[#FFF6EE] text-[#03195B]'
                    : 'border-[#03195B]/10 bg-white text-[#4B5E8C] hover:border-[#03195B]/25 hover:text-[#03195B]'
                }`}
              >
                {name}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Result Cards List */}
      {displayed.length === 0 ? (
        <div className="rounded-[16px] border border-[#03195B]/10 bg-white p-8 text-center">
          <p className="text-sm font-medium text-[#03195B]">
            No flights match the active time or airline filters
          </p>
          <button
            type="button"
            onClick={() => {
              setTimeFilter('all')
              setAirlineFilter(null)
            }}
            className="mt-3 min-h-[36px] cursor-pointer rounded-[8px] border border-[#03195B]/10 bg-[#F3EFEA] px-4 text-xs font-medium text-[#03195B] transition-colors hover:border-[#03195B]/30"
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {displayed.map((opt) => {
            const isExpanded = selectedOptionId === opt.id
            const rowCurr = opt.true_cost.base_fare_currency
            const requiredKg = result.request.baggage_kg
            const { bag, ground, total } = getAdjustedCost(opt)
            const outFirst = opt.outbound_legs[0]
            const outLast = opt.outbound_legs[opt.outbound_legs.length - 1]
            const isBest = result.recommendations.best_overall_option_id === opt.id
            const isMultiCity =
              opt.segment_legs &&
              (opt.segment_legs.length > 2 ||
                (result.request.trip_type === 'multi-city' && opt.segment_legs.length >= 2))

            const effectivePlatforms = platformCache[opt.id] ?? opt.platform_prices ?? []
            const isPlatformLoading = Boolean(platformLoading[opt.id])
            const aggregatorLinks = buildAggregatorLinks(opt, result.request)

            const flightNums = [
              ...opt.outbound_legs.map((l) => l.flight_number),
              ...opt.return_legs.map((l) => l.flight_number),
            ]
              .filter(Boolean)
              .join(' · ')

            const bagSummary = formatBaggageSummary(opt.true_cost, requiredKg)
            const isLiteBuffer =
              !opt.true_cost.is_underseat_only &&
              bag > 0 &&
              (opt.true_cost.bag_included_checked_kg ?? 0) >= requiredKg

            const stopsText =
              opt.total_stops === 0
                ? 'Non-stop'
                : `${opt.total_stops} stop${opt.total_stops > 1 ? 's' : ''}`

            const isLiveBag = Boolean(opt.true_cost.bag_fee_verified_live)
            const liveBagWeight = opt.true_cost.bag_addon_weight_kg ?? requiredKg
            const hasLiteRisk =
              !isLiveBag &&
              !opt.true_cost.is_underseat_only &&
              bagSummary.meetsRequirement &&
              opt.true_cost.bag_fee_note.toLowerCase().includes('may be')

            const bagShort = isLiveBag
              ? bag > 0
                ? `+${formatMoney(bag, rowCurr)} live ${liveBagWeight}kg`
                : `Live ${requiredKg}kg included`
              : opt.true_cost.is_underseat_only
                ? 'Under-seat only'
                : bag > 0
                  ? `+${formatMoney(bag, rowCurr)} bag`
                  : hasLiteRisk
                    ? `Verify ${requiredKg}kg`
                    : bagSummary.meetsRequirement
                      ? `${requiredKg}kg included`
                      : 'Bag extra'

            const fareSubline =
              bag > 0
                ? `${formatMoney(opt.true_cost.base_fare, rowCurr)} + ${formatMoney(bag, rowCurr)} ${isLiveBag ? 'live bag' : 'bag'}`
                : ground > 0
                  ? `${formatMoney(opt.true_cost.base_fare, rowCurr)} + ${formatMoney(ground, rowCurr)} taxi`
                  : isLiveBag
                    ? `Live fare · ${opt.true_cost.bag_fee_source || 'Duffel'} bag included`
                    : opt.true_cost.is_underseat_only
                      ? 'Live fare · bag extra'
                      : hasLiteRisk
                        ? 'Live fare · verify 20kg bag'
                        : bagSummary.meetsRequirement
                          ? `Live fare · ${requiredKg}kg bag included`
                          : 'Live fare · bag extra'

            const showGroundInput = ground > 0 || opt.origin_airport !== result.request.origin
            const transferRisk = opt.transfer_risk
            const riskLevel = transferRisk?.level ?? (opt.is_self_transfer ? 'high' : 'low')
            const riskItems = transferRisk?.items ?? []
            const completenessPct = opt.true_cost.cost_completeness_pct ?? (isLiveBag ? 100 : 70)
            const confidenceLabel =
              opt.true_cost.cost_confidence_label ??
              (completenessPct === 100 ? '100% verified' : `${completenessPct}% verified`)
            const bagItemStatus =
              opt.true_cost.cost_items?.find((c) => c.key === 'checked_baggage')?.status ??
              (isLiveBag ? 'verified' : bag > 0 ? 'estimated' : 'unknown')
            const effectiveBagStatus =
              bag !== opt.true_cost.estimated_bag_fee ? 'estimated' : bagItemStatus
            const verifiedSubtotal =
              opt.true_cost.verified_subtotal ??
              (opt.true_cost.base_fare + (effectiveBagStatus === 'verified' ? bag : 0))
            const notIncludedList = opt.true_cost.not_included ?? []
            const criticalWarnings = opt.caveats.filter(
              (c) =>
                c.includes('self-transfer') ||
                c.includes('overnight') ||
                c.includes('layover >5h'),
            )

            return (
              <article
                key={opt.id}
                id={`opt-row-${opt.id}`}
                className={`group overflow-hidden rounded-[16px] border transition-[transform,border-color,background-color,box-shadow] duration-200 ease-out motion-reduce:transition-none ${
                  isExpanded
                    ? 'border-[#FFA45C] bg-white shadow-[0_8px_24px_rgba(3,25,91,0.08)]'
                    : 'border-[#03195B]/10 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)] active:scale-[0.995] [@media(hover:hover)]:hover:-translate-y-0.5 [@media(hover:hover)]:hover:border-[#FFA45C] [@media(hover:hover)]:hover:shadow-[0_8px_24px_rgba(3,25,91,0.08)] motion-reduce:active:scale-100 motion-reduce:hover:translate-y-0'
                }`}
              >
                {/* Clickable Horizontal Flight Row */}
                <button
                  type="button"
                  onClick={() => onSelectOption(isExpanded ? null : opt.id)}
                  aria-expanded={isExpanded}
                  className="block w-full cursor-pointer p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#03195B] sm:p-5"
                >
                  <div className="grid grid-cols-1 items-center gap-4 tabular-nums min-[900px]:grid-cols-12">
                    {/* Airline */}
                    <div className="flex min-w-0 items-center gap-3 min-[900px]:col-span-3">
                      <AirlineLogoGroup
                        codes={opt.airline_codes}
                        names={opt.airlines}
                        size="md"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-medium text-[#03195B]">
                            {opt.airlines.join(' + ')}
                          </span>
                          {isBest && (
                            <span className="rounded-[8px] bg-[#FFA45C]/25 px-1.5 py-0.5 text-xs font-medium text-[#03195B]">
                              Best
                            </span>
                          )}
                          {riskLevel === 'high' && (
                            <span className="inline-flex items-center gap-1 rounded-[8px] bg-red-50 px-1.5 py-0.5 text-xs font-medium text-red-700">
                              <ShieldAlert className="h-4 w-4" strokeWidth={1.5} />
                              {transferRisk?.is_unprotected
                                ? 'Unprotected'
                                : transferRisk?.requires_airport_change
                                  ? 'Airport change'
                                  : 'Transfer risk'}
                            </span>
                          )}
                          {riskLevel === 'moderate' && (
                            <span className="inline-flex items-center gap-1 rounded-[8px] bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-800">
                              <AlertTriangle className="h-4 w-4" strokeWidth={1.5} />
                              {transferRisk?.has_overnight_layover
                                ? 'Overnight'
                                : transferRisk?.has_tight_connection
                                  ? 'Tight transfer'
                                  : 'Layover'}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-[#5C6784]">
                          <span className="truncate font-mono">
                            {flightNums || formatDateShort(opt.departure_date)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1.5">
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                completenessPct === 100
                                  ? 'bg-[#16A34A]'
                                  : completenessPct >= 80
                                    ? 'bg-[#FFA45C]'
                                    : 'bg-amber-500'
                              }`}
                              aria-hidden="true"
                            />
                            <span className="text-[#4B5E8C]">{confidenceLabel}</span>
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Timeline: Dep Time — Duration / Signature Route Line / Stops — Arr Time */}
                    {isMultiCity && opt.segment_legs ? (
                      <div className="min-[900px]:col-span-6">
                        <div className="text-sm font-medium text-[#03195B]">{opt.route_label}</div>
                        <div className="mt-1.5 h-px w-full bg-[#03195B]/20 transition-colors group-hover:bg-[#FFA45C]" />
                        <div className="mt-1 text-xs text-[#5C6784]">
                          {opt.segment_legs.length} flights · {formatDateShort(opt.departure_date)}
                          {opt.return_date ? ` – ${formatDateShort(opt.return_date)}` : ''} · {bagShort}
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-3 min-[900px]:col-span-6">
                        <div>
                          <div className="text-xl font-medium text-[#03195B]">
                            {outFirst ? formatTimeShort(outFirst.departure_time) : '—'}
                          </div>
                          <div className="font-mono text-xs text-[#5C6784]">
                            {opt.origin_airport}
                          </div>
                        </div>

                        <div className="flex-1 text-center">
                          <div className="text-xs text-[#5C6784]">
                            {formatDuration(opt.total_duration_minutes)}
                          </div>
                          <div className="my-1.5 h-px w-full bg-[#03195B]/20 transition-colors group-hover:bg-[#FFA45C]" />
                          <div className="text-xs text-[#4B5E8C]">
                            {stopsText} · {bagShort}
                          </div>
                        </div>

                        <div className="text-right">
                          <div className="text-xl font-medium text-[#03195B]">
                            {outLast ? formatTimeShort(outLast.arrival_time) : '—'}
                          </div>
                          <div className="font-mono text-xs text-[#5C6784]">
                            {opt.destination_airport}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Price + Subtle Expand Chevron */}
                    <div className="flex min-w-0 items-center justify-between gap-3 border-t border-[#03195B]/8 pt-3 min-[900px]:col-span-3 min-[900px]:justify-end min-[900px]:border-t-0 min-[900px]:pt-0">
                      <div className="min-w-0 min-[900px]:text-right">
                        <div className="font-mono text-xl font-semibold text-[#03195B]">
                          {formatMoney(total, rowCurr)}
                        </div>
                        <div className="truncate text-xs text-[#5C6784]">
                          {(opt.score_breakdown?.estimated_ranking_bag_fee ?? 0) > 0
                            ? 'Ranked with est. bag fee'
                            : fareSubline}
                        </div>
                      </div>

                      <span
                        aria-hidden="true"
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] transition-colors ${
                          isExpanded
                            ? 'bg-[#FFA45C] text-[#03195B]'
                            : 'bg-[#F3EFEA] text-[#4B5E8C] group-hover:bg-[#FFA45C]/25 group-hover:text-[#03195B]'
                        }`}
                      >
                        <ChevronDown
                          className={`soarly-chevron h-4 w-4 ${isExpanded ? 'is-open' : ''}`}
                          strokeWidth={1.5}
                        />
                      </span>
                    </div>
                  </div>
                </button>

                {/* Expandable Details & Partner Comparison Drawer */}
                <div
                  className={`soarly-drawer ${isExpanded ? 'is-open' : ''}`}
                  aria-hidden={!isExpanded}
                >
                  <div className="soarly-drawer-inner">
                    <div className="space-y-4 border-t border-[#03195B]/8 bg-[#FBF9F6] p-4 text-xs sm:p-5">
                      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                        <div className="space-y-4 lg:col-span-7">
                          {isMultiCity && opt.segment_legs ? (
                            opt.segment_legs.map((seg, sIdx) => (
                              <LegTimeline
                                key={`seg-${sIdx}`}
                                label={`Flight ${sIdx + 1}: ${seg[0]?.departure_airport ?? ''} ── ${seg[seg.length - 1]?.arrival_airport ?? ''}`}
                                legs={seg}
                              />
                            ))
                          ) : (
                            <>
                              <LegTimeline label="Outbound flight" legs={opt.outbound_legs} />
                              <LegTimeline label="Return flight" legs={opt.return_legs} />
                            </>
                          )}

                          {opt.extras && (
                            <div className="space-y-3 rounded-[12px] border border-[#03195B]/8 bg-white p-4">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-medium text-[#03195B]">
                                  Meals, seat &amp; add-ons
                                </span>
                                <span className="font-mono text-xs text-[#5C6784]">
                                  {opt.extras.meal_policy === 'included'
                                    ? 'Meal included'
                                    : opt.extras.meal_policy === 'buy_on_board'
                                      ? 'Buy on board'
                                      : opt.extras.meal_policy === 'paid_addon'
                                        ? 'Paid meal add-on'
                                        : 'Meal varies'}
                                </span>
                              </div>

                              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                <div className="rounded-[8px] border border-[#03195B]/8 bg-[#FBF9F6] p-3">
                                  <div className="flex items-center gap-1.5 text-[#5C6784]">
                                    <Utensils className="h-4 w-4 text-[#5C6784]" strokeWidth={1.5} />
                                    <span>Meals &amp; drinks</span>
                                  </div>
                                  <div className="mt-1 font-medium text-[#03195B]">
                                    {opt.extras.meal_title || 'See carrier meal policy'}
                                  </div>
                                  <p className="mt-0.5 leading-snug text-[#4B5E8C]">
                                    {opt.extras.meal_detail || opt.extras.meal_summary}
                                  </p>
                                </div>

                                <div className="rounded-[8px] border border-[#03195B]/8 bg-[#FBF9F6] p-3">
                                  <div className="flex items-center gap-1.5 text-[#5C6784]">
                                    <Armchair className="h-4 w-4 text-[#5C6784]" strokeWidth={1.5} />
                                    <span>Seat selection</span>
                                  </div>
                                  <div className="mt-1 font-medium text-[#03195B]">
                                    {opt.extras.seat_title || 'Check seat policy'}
                                  </div>
                                  <p className="mt-0.5 leading-snug text-[#4B5E8C]">
                                    {opt.extras.seat_detail || opt.extras.seat_selection_policy}
                                  </p>
                                </div>
                              </div>
                            </div>
                          )}

                          {(riskItems.length > 0 || criticalWarnings.length > 0) && (
                            <div
                              className={`rounded-[12px] border p-4 text-[#03195B] ${
                                riskLevel === 'high'
                                  ? 'border-red-200 bg-red-50/70'
                                  : 'border-amber-200 bg-amber-50/70'
                              }`}
                            >
                              <div
                                className={`mb-2 flex flex-wrap items-center justify-between gap-2 font-medium ${
                                  riskLevel === 'high' ? 'text-red-900' : 'text-amber-900'
                                }`}
                              >
                                <span className="inline-flex items-center gap-2">
                                  {riskLevel === 'high' ? (
                                    <ShieldAlert className="h-4 w-4 text-red-600" strokeWidth={1.5} />
                                  ) : (
                                    <AlertTriangle className="h-4 w-4 text-amber-700" strokeWidth={1.5} />
                                  )}
                                  <span>
                                    {riskLevel === 'high'
                                      ? 'High transfer & arrival risk'
                                      : 'Transfer & arrival note'}
                                  </span>
                                </span>
                                {transferRisk?.is_unprotected && (
                                  <span className="rounded-[8px] bg-red-100 px-2 py-0.5 font-mono text-xs font-medium text-red-800">
                                    Unprotected ticket
                                  </span>
                                )}
                              </div>
                              {transferRisk?.summary && (
                                <p className="mb-2.5 text-xs text-[#4B5E8C]">
                                  {transferRisk.summary}
                                </p>
                              )}
                              {riskItems.length > 0 ? (
                                <ul className="space-y-2">
                                  {riskItems.map((item) => (
                                    <li
                                      key={item.code}
                                      className="rounded-[8px] border border-[#03195B]/8 bg-white px-3 py-2"
                                    >
                                      <div className="font-medium text-[#03195B]">
                                        {item.title}
                                      </div>
                                      <div className="mt-0.5 text-xs leading-snug text-[#4B5E8C]">
                                        {item.detail}
                                      </div>
                                    </li>
                                  ))}
                                </ul>
                              ) : (
                                <ul className="list-disc space-y-1 pl-4 text-[#4B5E8C]">
                                  {criticalWarnings.map((w, i) => (
                                    <li key={i}>{w}</li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Confidence-Based Interactive True-Cost Ledger */}
                        <div className="flex flex-col justify-between rounded-[12px] border border-[#03195B]/8 bg-white p-4 lg:col-span-5">
                          <div className="space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-medium text-[#03195B]">
                                Door-to-door true cost
                              </span>
                              <span className="inline-flex items-center gap-1.5 font-mono text-xs text-[#4B5E8C]">
                                <span
                                  className={`h-1.5 w-1.5 rounded-full ${
                                    completenessPct === 100
                                      ? 'bg-[#16A34A]'
                                      : completenessPct >= 80
                                        ? 'bg-[#FFA45C]'
                                        : 'bg-amber-500'
                                  }`}
                                  aria-hidden="true"
                                />
                                {completenessPct}% verified
                              </span>
                            </div>

                            <div className="space-y-2.5 tabular-nums">
                              {/* Base airfare */}
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1.5 text-[#4B5E8C]">
                                  <span>
                                    Base airfare ({result.request.adults}{' '}
                                    {result.request.adults === 1 ? 'adult' : 'adults'})
                                  </span>
                                  <span className="rounded-[8px] bg-emerald-50 px-1.5 py-0.5 text-xs font-medium text-emerald-700">
                                    Verified
                                  </span>
                                </div>
                                <span className="font-mono font-medium text-[#03195B]">
                                  {formatMoney(opt.true_cost.base_fare, rowCurr)}
                                </span>
                              </div>

                              {/* Checked baggage */}
                              <div className="flex items-center justify-between gap-2">
                                <label
                                  htmlFor={`bag-${opt.id}`}
                                  className="flex flex-wrap items-center gap-1.5 text-[#4B5E8C]"
                                >
                                  <Luggage className="h-4 w-4 text-[#5C6784]" strokeWidth={1.5} />
                                  <span>{requiredKg}kg bag</span>
                                  <span
                                    className={`rounded-[8px] px-1.5 py-0.5 text-xs font-medium ${
                                      effectiveBagStatus === 'verified'
                                        ? 'bg-emerald-50 text-emerald-700'
                                        : effectiveBagStatus === 'estimated'
                                          ? 'bg-[#F3EFEA] text-[#4B5E8C]'
                                          : 'bg-amber-50 text-amber-800'
                                    }`}
                                  >
                                    {effectiveBagStatus === 'verified'
                                      ? 'Verified'
                                      : effectiveBagStatus === 'estimated'
                                        ? 'Estimated'
                                        : 'Unknown'}
                                  </span>
                                </label>
                                <input
                                  id={`bag-${opt.id}`}
                                  type="number"
                                  min={0}
                                  step={10}
                                  tabIndex={isExpanded ? 0 : -1}
                                  value={bag}
                                  onChange={(e) =>
                                    setLocalAdjustments((prev) => ({
                                      ...prev,
                                      [opt.id]: {
                                        bag: Math.max(0, Number(e.target.value) || 0),
                                        ground,
                                      },
                                    }))
                                  }
                                  className="min-h-[36px] w-24 rounded-[8px] border border-[#03195B]/12 bg-[#FBF9F6] px-3 text-right font-mono font-medium text-[#03195B] tabular-nums focus:border-[#03195B] focus:outline-none"
                                />
                              </div>

                              {/* Airport transfer */}
                              {showGroundInput && (
                                <div className="flex items-center justify-between gap-2">
                                  <label
                                    htmlFor={`ground-${opt.id}`}
                                    className="flex flex-wrap items-center gap-1.5 text-[#4B5E8C]"
                                  >
                                    <span>Transfer ({opt.origin_airport})</span>
                                    <span className="rounded-[8px] bg-[#F3EFEA] px-1.5 py-0.5 text-xs font-medium text-[#4B5E8C]">
                                      Estimated
                                    </span>
                                  </label>
                                  <input
                                    id={`ground-${opt.id}`}
                                    type="number"
                                    min={0}
                                    step={10}
                                    tabIndex={isExpanded ? 0 : -1}
                                    value={ground}
                                    onChange={(e) =>
                                      setLocalAdjustments((prev) => ({
                                        ...prev,
                                        [opt.id]: {
                                          bag,
                                          ground: Math.max(0, Number(e.target.value) || 0),
                                        },
                                      }))
                                    }
                                    className="min-h-[36px] w-24 rounded-[8px] border border-[#03195B]/12 bg-[#FBF9F6] px-3 text-right font-mono font-medium text-[#03195B] tabular-nums focus:border-[#03195B] focus:outline-none"
                                  />
                                </div>
                              )}

                              {/* Verified subtotal vs Estimated total */}
                              <div className="space-y-1.5 border-t border-[#03195B]/8 pt-3">
                                <div className="flex items-center justify-between text-xs text-[#5C6784]">
                                  <span>Verified subtotal</span>
                                  <span className="font-mono font-medium text-[#03195B]">
                                    {formatMoney(verifiedSubtotal, rowCurr)}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between text-sm font-medium text-[#03195B]">
                                  <span>
                                    {total > verifiedSubtotal
                                      ? 'Total with estimates'
                                      : 'Verified total'}
                                  </span>
                                  <span className="font-mono text-base font-semibold text-[#03195B]">
                                    {formatMoney(total, rowCurr)}
                                  </span>
                                </div>
                              </div>
                            </div>

                            {notIncludedList.length > 0 && (
                              <div className="rounded-[8px] border border-[#03195B]/8 bg-[#FBF9F6] p-3 text-xs leading-relaxed text-[#4B5E8C]">
                                <div className="font-medium text-[#03195B]">Not included</div>
                                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                                  {notIncludedList.map((item, idx) => (
                                    <li key={idx}>{item}</li>
                                  ))}
                                </ul>
                              </div>
                            )}

                            <p className="text-xs leading-relaxed text-[#5C6784]">
                              {isLiteBuffer
                                ? `Cheapest fare may be cabin-only (${opt.true_cost.bag_included_carryon_kg ?? 7}kg). Check ${requiredKg}kg bag inclusion on the airline site, or enter the exact bag fee above.`
                                : opt.true_cost.bag_fee_note}
                            </p>
                          </div>

                          <div className="mt-4 space-y-2">
                            <a
                              href={opt.google_flights_url}
                              target="_blank"
                              rel="noreferrer"
                              tabIndex={isExpanded ? 0 : -1}
                              className="flex min-h-[40px] w-full items-center justify-center rounded-[8px] bg-[#FFA45C] px-4 text-xs font-semibold text-[#03195B] transition-colors hover:bg-[#F59347]"
                            >
                              View booking options
                            </a>

                            {(opt.airline_booking_url || opt.airline_baggage_url) && (
                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                {opt.airline_booking_url && (
                                  <a
                                    href={opt.airline_booking_url}
                                    target="_blank"
                                    rel="noreferrer"
                                    tabIndex={isExpanded ? 0 : -1}
                                    className="inline-flex min-h-[36px] items-center justify-center rounded-[8px] border border-[#03195B]/10 bg-[#FBF9F6] px-3 text-xs font-medium text-[#03195B] transition-colors hover:border-[#03195B]/30"
                                  >
                                    <span className="truncate">{opt.airlines[0]} site</span>
                                  </a>
                                )}
                                {opt.airline_baggage_url && (
                                  <a
                                    href={opt.airline_baggage_url}
                                    target="_blank"
                                    rel="noreferrer"
                                    tabIndex={isExpanded ? 0 : -1}
                                    className="inline-flex min-h-[36px] items-center justify-center rounded-[8px] border border-[#03195B]/10 bg-[#FBF9F6] px-3 text-xs font-medium text-[#03195B] transition-colors hover:border-[#03195B]/30"
                                  >
                                    Baggage rules
                                  </a>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Multi-platform vendor quotes & aggregators */}
                      <div className="rounded-[12px] border border-[#03195B]/8 bg-white p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-[#03195B]">
                            Partner prices &amp; booking sites
                          </span>
                          <div className="flex items-center gap-3">
                            {typeof opt.co2_emissions_g === 'number' && opt.co2_emissions_g > 0 && (
                              <span className="inline-flex items-center gap-1.5 font-mono text-xs text-[#5C6784] tabular-nums">
                                <Leaf className="h-4 w-4 text-[#5C6784]" strokeWidth={1.5} />
                                ~{Math.round(opt.co2_emissions_g / 1000)} kg CO₂
                              </span>
                            )}
                            {serpApiEnabled &&
                              !isPlatformLoading &&
                              effectivePlatforms.length === 0 &&
                              !platformChecked[opt.id] &&
                              !opt.is_self_transfer &&
                              opt.angle_tag !== 'Split 2× One-Way' &&
                              opt.outbound_legs.length > 0 && (
                                <button
                                  type="button"
                                  tabIndex={isExpanded ? 0 : -1}
                                  onClick={() => handleCheckPartnerPrices(opt)}
                                  className="inline-flex min-h-[36px] cursor-pointer items-center rounded-[12px] border border-[#FFA45C] bg-[#FFF6EE] px-3 text-xs font-semibold text-[#03195B] transition-colors hover:bg-[#FFA45C]/25"
                                >
                                  Check partner prices
                                </button>
                              )}
                          </div>
                        </div>

                        {isPlatformLoading ? (
                          <div className="mt-3 flex items-center gap-2 rounded-[8px] border border-[#03195B]/8 bg-[#FBF9F6] px-3.5 py-2.5 text-xs text-[#4B5E8C]">
                            <Loader2 className="h-4 w-4 animate-spin text-[#C2570A]" strokeWidth={1.5} />
                            <span>Checking live partner prices</span>
                          </div>
                        ) : effectivePlatforms.length > 0 ? (
                          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                            {effectivePlatforms.map((platform, pIdx) => {
                              const lowestPlatformPrice =
                                effectivePlatforms[0]?.price ?? platform.price
                              const diff = Math.round(platform.price - lowestPlatformPrice)
                              const isLowest = pIdx === 0 || diff === 0
                              const bookHref =
                                platform.booking_url || platform.vendor_url || opt.google_flights_url
                              const ctaText = platform.is_airline_direct
                                ? 'Book direct'
                                : `Book on ${platform.vendor_name}`
                              return (
                                <div
                                  key={`${platform.vendor_name}-${platform.fare_name ?? pIdx}`}
                                  className={`flex flex-col justify-between gap-3 rounded-[12px] border p-3.5 ${
                                    isLowest
                                      ? 'border-[#FFA45C] bg-[#FFF8F2]'
                                      : 'border-[#03195B]/8 bg-white'
                                  }`}
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="flex min-w-0 items-center gap-2.5">
                                      <PlatformLogo
                                        name={platform.vendor_name}
                                        domain={platform.vendor_domain}
                                        isAirlineDirect={platform.is_airline_direct}
                                        airlineCode={opt.airline_codes[0]}
                                        size="md"
                                      />
                                      <div className="min-w-0">
                                        <div className="truncate font-medium text-[#03195B]">
                                          {platform.vendor_name}
                                        </div>
                                        <div className="text-xs text-[#5C6784]">
                                          {platform.is_airline_direct ? 'Airline direct' : 'Booking site'}
                                          {platform.fare_name ? ` · ${platform.fare_name}` : ''}
                                        </div>
                                      </div>
                                    </div>
                                    <span
                                      className={`shrink-0 font-mono text-xs font-medium tabular-nums ${
                                        isLowest ? 'text-[#C2570A]' : 'text-[#5C6784]'
                                      }`}
                                    >
                                      {isLowest ? 'Lowest' : `+${formatMoney(diff, platform.currency)}`}
                                    </span>
                                  </div>

                                  <div className="flex items-center justify-between gap-2 border-t border-[#03195B]/8 pt-2.5">
                                    <div className="font-mono text-base font-semibold text-[#03195B] tabular-nums">
                                      {formatMoney(platform.price, platform.currency)}
                                    </div>
                                    <a
                                      href={bookHref}
                                      target="_blank"
                                      rel="noreferrer"
                                      tabIndex={isExpanded ? 0 : -1}
                                      className="inline-flex min-h-[36px] items-center rounded-[8px] bg-[#FFA45C] px-3 text-xs font-semibold text-[#03195B] transition-colors hover:bg-[#F59347]"
                                    >
                                      {ctaText}
                                    </a>
                                  </div>
                                </div>
                              )
                            })}
                          </div>
                        ) : platformChecked[opt.id] ? (
                          <p className="mt-2.5 text-xs text-[#5C6784]">
                            No extra partner quotes returned for this flight — open Google Flights or compare below
                          </p>
                        ) : opt.is_self_transfer || opt.angle_tag === 'Split 2× One-Way' ? (
                          <p className="mt-2.5 text-xs text-[#5C6784]">
                            Separate tickets — compare each leg on Google Flights or the sites below
                          </p>
                        ) : null}

                        <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-[#03195B]/8 pt-3">
                          <span className="text-xs text-[#5C6784]">Compare on</span>
                          {aggregatorLinks.map((agg) => (
                            <a
                              key={agg.name}
                              href={agg.url}
                              target="_blank"
                              rel="noreferrer"
                              tabIndex={isExpanded ? 0 : -1}
                              className="inline-flex min-h-[36px] items-center gap-2 rounded-[8px] border border-[#03195B]/10 bg-[#FBF9F6] px-3 text-xs font-medium text-[#03195B] transition-colors hover:border-[#03195B]/30"
                            >
                              <PlatformLogo name={agg.name} domain={agg.domain} size="sm" />
                              <span>{agg.name}</span>
                            </a>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}
