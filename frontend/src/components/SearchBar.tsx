import { useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowLeftRight,
  Calendar,
  Loader2,
  Luggage,
  Plus,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react'
import { AirlineFilter } from './AirlineFilter'
import { AirportInput } from './AirportInput'
import { DateRangePicker } from './DateRangePicker'
import type { AppSettings, MultiCityLegRequest, SearchRequest } from '../types'
import { addDaysISO, diffDaysISO, formatDateShort, todayLocalISO } from '../utils/format'

interface SearchBarProps {
  request: SearchRequest
  settings: AppSettings | null
  loading: boolean
  variant?: 'home' | 'inline-edit'
  validationError: string | null
  onChange: (next: SearchRequest) => void
  onSubmit: () => void
}

const CABIN_LABELS: Record<SearchRequest['cabin'], string> = {
  economy: 'Economy',
  premium_economy: 'Prem. Economy',
  business: 'Business',
  first: 'First',
}

export function SearchBar({
  request,
  settings,
  loading,
  variant = 'home',
  validationError,
  onChange,
  onSubmit,
}: SearchBarProps) {
  const [showTravellersDrawer, setShowTravellersDrawer] = useState(false)
  const [datePickerField, setDatePickerField] = useState<'departure' | 'return' | number | null>(
    null,
  )
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null)
  const depButtonRef = useRef<HTMLButtonElement>(null)
  const retButtonRef = useRef<HTMLButtonElement>(null)

  const legs: MultiCityLegRequest[] =
    request.legs && request.legs.length >= 2
      ? request.legs
      : [
          {
            origin: request.origin || 'SHJ',
            destination: request.destination || '',
            departure_date: request.departure_date || addDaysISO(todayLocalISO(), 21),
          },
          {
            origin: request.destination || '',
            destination: request.origin || 'SHJ',
            departure_date:
              request.return_date ||
              addDaysISO(request.departure_date || addDaysISO(todayLocalISO(), 21), 5),
          },
        ]

  const tripLength =
    request.trip_type === 'round-trip' && request.departure_date && request.return_date
      ? Math.max(1, diffDaysISO(request.departure_date, request.return_date))
      : 7

  const nearbyOptions =
    settings?.defaults.nearby_origin_airports.filter(
      (a) => a.code.toUpperCase() !== request.origin.toUpperCase(),
    ) ?? []

  const selectedNearby =
    request.nearby_origins ??
    nearbyOptions.filter((a) => a.enabled_by_default).map((a) => a.code.toUpperCase())

  function handleSwap() {
    onChange({
      ...request,
      origin: request.destination || request.origin,
      destination: request.origin,
    })
  }

  function openDatePicker(field: 'departure' | 'return') {
    const el = field === 'departure' ? depButtonRef.current : retButtonRef.current
    if (el) {
      setAnchorRect(el.getBoundingClientRect())
    }
    setDatePickerField(field)
  }

  function openMultiLegPicker(legIndex: number, targetEl: HTMLElement) {
    setAnchorRect(targetEl.getBoundingClientRect())
    setDatePickerField(legIndex)
  }

  function updateLeg(legIndex: number, patch: Partial<MultiCityLegRequest>) {
    const nextLegs = legs.map((leg, i) => (i === legIndex ? { ...leg, ...patch } : leg))
    if (patch.departure_date) {
      for (let i = legIndex + 1; i < nextLegs.length; i += 1) {
        if (nextLegs[i].departure_date < nextLegs[i - 1].departure_date) {
          nextLegs[i] = { ...nextLegs[i], departure_date: nextLegs[i - 1].departure_date }
        }
      }
    }
    onChange({
      ...request,
      origin: nextLegs[0]?.origin || request.origin,
      destination: nextLegs[nextLegs.length - 1]?.destination || request.destination,
      departure_date: nextLegs[0]?.departure_date || request.departure_date,
      legs: nextLegs,
    })
  }

  function addMultiLeg() {
    if (legs.length >= 5) return
    const prev = legs[legs.length - 1]
    const nextDate = addDaysISO(prev?.departure_date || addDaysISO(todayLocalISO(), 21), 3)
    const nextLegs = [
      ...legs,
      {
        origin: prev?.destination || '',
        destination: '',
        departure_date: nextDate,
      },
    ]
    onChange({ ...request, legs: nextLegs })
  }

  function removeMultiLeg(idx: number) {
    if (legs.length <= 2) return
    const nextLegs = legs.filter((_, i) => i !== idx)
    onChange({ ...request, legs: nextLegs })
  }

  function handleTripLengthChange(days: number) {
    if (!Number.isFinite(days) || days < 1 || !request.departure_date) return
    onChange({
      ...request,
      return_date: addDaysISO(request.departure_date, Math.min(90, days)),
    })
  }

  function toggleNearbyCode(code: string) {
    const upper = code.toUpperCase()
    const next = selectedNearby.includes(upper)
      ? selectedNearby.filter((c) => c !== upper)
      : [...selectedNearby, upper]
    onChange({ ...request, nearby_origins: next })
  }

  const isHome = variant === 'home'
  const cardCls = isHome
    ? 'space-y-2 rounded-[24px] bg-[#FBF9F6] p-3.5 text-[#03195B] shadow-[0_18px_50px_rgba(2,15,58,0.16)] sm:p-6 min-[900px]:space-y-3 min-[900px]:rounded-[32px]'
    : 'space-y-3 rounded-[20px] border border-[#03195B]/12 bg-white p-4 text-[#03195B] sm:p-5'

  return (
    <div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onSubmit()
        }}
        className={cardCls}
      >
        {/* 1. Segmented Trip Control + Optional Airlines / Bag Filter */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="radiogroup"
            aria-label="Trip type"
            className="inline-flex rounded-full border border-[#03195B]/12 bg-white p-1"
          >
            {(
              [
                { id: 'one-way', label: 'One way' },
                { id: 'round-trip', label: 'Return' },
                { id: 'multi-city', label: 'Multi-city' },
              ] as const
            ).map((mode) => {
              const active = request.trip_type === mode.id
              return (
                <button
                  key={mode.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => {
                    if (mode.id === 'multi-city') {
                      const firstDep =
                        request.departure_date || addDaysISO(todayLocalISO(), 21)
                      const secondDep =
                        request.return_date && request.return_date >= firstDep
                          ? request.return_date
                          : addDaysISO(firstDep, 4)
                      const initLegs =
                        request.legs && request.legs.length >= 2
                          ? request.legs
                          : [
                              {
                                origin: request.origin || 'SHJ',
                                destination: request.destination || '',
                                departure_date: firstDep,
                              },
                              {
                                origin: request.destination || '',
                                destination: request.origin || 'SHJ',
                                departure_date: secondDep,
                              },
                            ]
                      onChange({
                        ...request,
                        trip_type: mode.id,
                        return_date: null,
                        legs: initLegs,
                      })
                      return
                    }
                    onChange({
                      ...request,
                      trip_type: mode.id,
                      return_date:
                        mode.id === 'round-trip'
                          ? request.return_date || addDaysISO(request.departure_date, 7)
                          : null,
                    })
                  }}
                  className={`min-h-[44px] cursor-pointer rounded-full px-4 text-xs font-medium transition-colors sm:text-sm ${
                    active
                      ? 'bg-[#FFA45C] text-[#03195B]'
                      : 'text-[#4B5E8C] hover:text-[#03195B]'
                  }`}
                >
                  {mode.label}
                </button>
              )
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <AirlineFilter
              selected={request.airlines}
              onChange={(airlines) => onChange({ ...request, airlines })}
            />
            <button
              type="button"
              onClick={() => setShowTravellersDrawer((v) => !v)}
              aria-expanded={showTravellersDrawer}
              className={`inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium transition-colors ${
                showTravellersDrawer
                  ? 'border-[#FFA45C] bg-white text-[#C2570A]'
                  : 'border-[#03195B]/12 bg-white text-[#4B5E8C] hover:border-[#03195B]/30 hover:text-[#03195B]'
              }`}
            >
              <SlidersHorizontal className="h-4 w-4" strokeWidth={1.5} />
              <span className="tabular-nums">{request.baggage_kg}kg &amp; options</span>
            </button>
          </div>
        </div>

        {/* 2. Route Inputs: Single From/To White Card OR Multi-City Legs */}
        {request.trip_type === 'multi-city' ? (
          <div className="space-y-2.5">
            {legs.map((leg, idx) => (
              <div
                key={`mc-leg-${idx}`}
                className="grid grid-cols-1 gap-2.5 rounded-[20px] border border-[#03195B]/12 bg-white p-3.5 sm:grid-cols-12 sm:items-end"
              >
                <div className="sm:col-span-4">
                  <AirportInput
                    id={`mc-origin-${variant}-${idx}`}
                    label={`Flight ${idx + 1} origin`}
                    value={leg.origin}
                    placeholder="SHJ"
                    onChange={(code) => updateLeg(idx, { origin: code })}
                  />
                </div>
                <div className="sm:col-span-4">
                  <AirportInput
                    id={`mc-dest-${variant}-${idx}`}
                    label="Destination"
                    value={leg.destination}
                    placeholder="IST"
                    onChange={(code) => updateLeg(idx, { destination: code })}
                  />
                </div>
                <div className={legs.length > 2 ? 'sm:col-span-3' : 'sm:col-span-4'}>
                  <label
                    htmlFor={`mc-date-${variant}-${idx}`}
                    className="mb-1 block text-xs font-medium text-[#4B5E8C]"
                  >
                    Departure
                  </label>
                  <button
                    id={`mc-date-${variant}-${idx}`}
                    type="button"
                    data-date-trigger="true"
                    onClick={(e) => openMultiLegPicker(idx, e.currentTarget)}
                    aria-expanded={datePickerField === idx}
                    className={`flex min-h-[44px] w-full cursor-pointer items-center gap-2 rounded-[14px] border px-3 text-left text-sm font-medium tabular-nums transition-colors ${
                      datePickerField === idx
                        ? 'border-[#FFA45C] bg-[#FBF9F6] text-[#03195B]'
                        : 'border-[#03195B]/12 bg-white text-[#03195B] hover:border-[#03195B]/30'
                    }`}
                  >
                    <Calendar className="h-4 w-4 shrink-0 text-[#4B5E8C]" strokeWidth={1.5} />
                    <span className="truncate">
                      {leg.departure_date ? formatDateShort(leg.departure_date) : 'Pick date'}
                    </span>
                  </button>
                </div>
                {legs.length > 2 && (
                  <div className="flex justify-end sm:col-span-1">
                    <button
                      type="button"
                      aria-label={`Remove flight ${idx + 1}`}
                      onClick={() => removeMultiLeg(idx)}
                      className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-[14px] border border-[#03195B]/12 bg-white text-[#4B5E8C] hover:border-rose-400 hover:bg-rose-50 hover:text-rose-700"
                    >
                      <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                    </button>
                  </div>
                )}
              </div>
            ))}

            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              {legs.length < 5 ? (
                <button
                  type="button"
                  onClick={addMultiLeg}
                  className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-full border border-[#03195B]/12 bg-white px-4 text-xs font-medium text-[#03195B] hover:border-[#03195B]/30"
                >
                  <Plus className="h-4 w-4 text-[#C2570A]" strokeWidth={1.5} />
                  <span>Add flight ({legs.length}/5)</span>
                </button>
              ) : (
                <span className="text-xs text-[#4B5E8C]">Maximum 5 multi-city legs</span>
              )}
              <span className="text-xs text-[#4B5E8C]">
                Compares single multi-city vs. stitched tickets (20kg bag audit)
              </span>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {/* White From/To Panel + Right Round 44px Swap Button */}
            <div className="relative rounded-[20px] border border-[#03195B]/12 bg-white py-1 pl-4 pr-16 sm:py-1.5">
              <AirportInput
                id={`origin-input-${variant}`}
                label="From"
                variant="soarly-row"
                value={request.origin}
                placeholder="SHJ · Sharjah"
                onChange={(code) => onChange({ ...request, origin: code })}
              />

              <div className="my-1 h-px w-full bg-[#F3EFEA]" />

              <AirportInput
                id={`dest-input-${variant}`}
                label="To"
                variant="soarly-row"
                value={request.destination}
                placeholder="COK · Kochi"
                onChange={(code) => onChange({ ...request, destination: code })}
              />

              <button
                type="button"
                onClick={handleSwap}
                aria-label="Swap origin and destination"
                className="absolute right-3 top-1/2 flex h-11 w-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-[#FFA45C] text-[#03195B] transition-colors hover:bg-[#F59347]"
              >
                <ArrowLeftRight className="h-4 w-4 rotate-90" strokeWidth={1.5} />
              </button>
            </div>

            {/* 3 Fields Row: Departure, Return (side-by-side on phone), Travellers & Bag */}
            <div className="grid grid-cols-2 gap-3 min-[900px]:grid-cols-3">
              <div className={request.trip_type === 'one-way' ? 'col-span-2 min-[900px]:col-span-2' : 'col-span-1'}>
                <label
                  htmlFor={`dep-date-${variant}`}
                  className="mb-1 block text-xs font-medium text-[#4B5E8C]"
                >
                  Departure
                </label>
                <button
                  ref={depButtonRef}
                  id={`dep-date-${variant}`}
                  type="button"
                  data-date-trigger="true"
                  onClick={() => openDatePicker('departure')}
                  aria-expanded={datePickerField === 'departure'}
                  className={`flex min-h-[52px] w-full cursor-pointer items-center justify-between rounded-[14px] border px-3.5 text-left text-sm font-medium tabular-nums transition-colors ${
                    datePickerField === 'departure'
                      ? 'border-[#FFA45C] bg-white text-[#C2570A]'
                      : 'border-[#03195B]/12 bg-white text-[#03195B] hover:border-[#03195B]/30'
                  }`}
                >
                  <span className="truncate">
                    {request.departure_date ? formatDateShort(request.departure_date) : 'Pick date'}
                  </span>
                  <Calendar className="h-4 w-4 shrink-0 text-[#4B5E8C]" strokeWidth={1.5} />
                </button>
              </div>

              {request.trip_type === 'round-trip' && (
                <div className="col-span-1">
                  <label
                    htmlFor={`ret-date-${variant}`}
                    className="mb-1 block text-xs font-medium text-[#4B5E8C]"
                  >
                    Return
                  </label>
                  <button
                    ref={retButtonRef}
                    id={`ret-date-${variant}`}
                    type="button"
                    data-date-trigger="true"
                    onClick={() => openDatePicker('return')}
                    aria-expanded={datePickerField === 'return'}
                    className={`flex min-h-[52px] w-full cursor-pointer items-center justify-between rounded-[14px] border px-3.5 text-left text-sm font-medium tabular-nums transition-colors ${
                      datePickerField === 'return'
                        ? 'border-[#FFA45C] bg-white text-[#C2570A]'
                        : 'border-[#03195B]/12 bg-white text-[#03195B] hover:border-[#03195B]/30'
                    }`}
                  >
                    <span className={`truncate ${!request.return_date ? 'text-[#4B5E8C]' : ''}`}>
                      {request.return_date ? formatDateShort(request.return_date) : 'Pick return'}
                    </span>
                    <Calendar className="h-4 w-4 shrink-0 text-[#4B5E8C]" strokeWidth={1.5} />
                  </button>
                </div>
              )}

              <div className="col-span-2 min-[900px]:col-span-1">
                <label
                  htmlFor={`travellers-trigger-${variant}`}
                  className="mb-1 block text-xs font-medium text-[#4B5E8C]"
                >
                  Travellers
                </label>
                <button
                  id={`travellers-trigger-${variant}`}
                  type="button"
                  onClick={() => setShowTravellersDrawer((v) => !v)}
                  aria-expanded={showTravellersDrawer}
                  className={`flex min-h-[52px] w-full cursor-pointer items-center justify-between rounded-[14px] border px-3.5 text-left text-sm font-medium tabular-nums transition-colors ${
                    showTravellersDrawer
                      ? 'border-[#FFA45C] bg-white text-[#C2570A]'
                      : 'border-[#03195B]/12 bg-white text-[#03195B] hover:border-[#03195B]/30'
                  }`}
                >
                  <span className="truncate text-xs sm:text-sm">
                    {request.adults} {request.adults === 1 ? 'adult' : 'adults'} ·{' '}
                    {CABIN_LABELS[request.cabin]} · {request.baggage_kg}kg
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Collapsible Travellers, Bag & Optimization Controls Drawer */}
        {showTravellersDrawer && (
          <div className="space-y-3 rounded-[20px] border border-[#03195B]/12 bg-white p-4 text-xs">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label
                  htmlFor={`adults-select-${variant}`}
                  className="mb-1 block font-medium text-[#4B5E8C]"
                >
                  Adults
                </label>
                <select
                  id={`adults-select-${variant}`}
                  value={request.adults}
                  onChange={(e) => onChange({ ...request, adults: Number(e.target.value) })}
                  className="min-h-[44px] w-full rounded-[14px] border border-[#03195B]/12 bg-[#FBF9F6] px-3 font-medium text-[#03195B] tabular-nums"
                >
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <option key={n} value={n}>
                      {n} {n === 1 ? 'adult' : 'adults'}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor={`cabin-select-${variant}`}
                  className="mb-1 block font-medium text-[#4B5E8C]"
                >
                  Cabin class
                </label>
                <select
                  id={`cabin-select-${variant}`}
                  value={request.cabin}
                  onChange={(e) =>
                    onChange({
                      ...request,
                      cabin: e.target.value as SearchRequest['cabin'],
                    })
                  }
                  className="min-h-[44px] w-full rounded-[14px] border border-[#03195B]/12 bg-[#FBF9F6] px-3 font-medium text-[#03195B]"
                >
                  <option value="economy">Economy</option>
                  <option value="premium_economy">Premium Economy</option>
                  <option value="business">Business</option>
                  <option value="first">First</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor={`bag-select-${variant}`}
                  className="mb-1 flex items-center gap-1.5 font-medium text-[#4B5E8C]"
                >
                  <Luggage className="h-4 w-4" strokeWidth={1.5} />
                  <span>Required baggage</span>
                </label>
                <select
                  id={`bag-select-${variant}`}
                  value={request.baggage_kg}
                  onChange={(e) => onChange({ ...request, baggage_kg: Number(e.target.value) })}
                  className="min-h-[44px] w-full rounded-[14px] border border-[#03195B]/12 bg-[#FBF9F6] px-3 font-medium text-[#03195B] tabular-nums"
                >
                  <option value={20}>20kg carry-on / checked</option>
                  <option value={30}>30kg checked bag</option>
                  <option value={7}>7kg cabin bag only</option>
                  <option value={0}>Under-seat personal item (0kg)</option>
                </select>
              </div>
            </div>

            {request.trip_type === 'round-trip' && (
              <div className="flex flex-wrap items-center gap-3">
                <label
                  htmlFor={`days-input-${variant}`}
                  className="font-medium text-[#4B5E8C]"
                >
                  Trip length (days)
                </label>
                <input
                  id={`days-input-${variant}`}
                  type="number"
                  min={1}
                  max={90}
                  value={tripLength}
                  onChange={(e) => handleTripLengthChange(Number(e.target.value))}
                  className="min-h-[44px] w-20 rounded-[14px] border border-[#03195B]/12 bg-[#FBF9F6] px-3 text-center font-mono font-medium text-[#03195B] tabular-nums"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[#03195B]/10 pt-3 text-xs">
              {request.trip_type !== 'multi-city' && (
                <>
                  <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-2 text-[#03195B]">
                    <input
                      type="checkbox"
                      checked={request.scan_date_shifts}
                      onChange={(e) =>
                        onChange({ ...request, scan_date_shifts: e.target.checked })
                      }
                      className="h-4 w-4 accent-[#C2570A]"
                    />
                    <span>±3-day midweek shift</span>
                  </label>

                  <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-2 text-[#03195B]">
                    <input
                      type="checkbox"
                      checked={request.scan_nearby_airports}
                      onChange={(e) =>
                        onChange({ ...request, scan_nearby_airports: e.target.checked })
                      }
                      className="h-4 w-4 accent-[#C2570A]"
                    />
                    <span>Nearby airports</span>
                  </label>
                </>
              )}

              {(request.trip_type === 'round-trip' || request.trip_type === 'multi-city') && (
                <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-2 text-[#03195B]">
                  <input
                    type="checkbox"
                    checked={request.scan_split_oneways}
                    onChange={(e) =>
                      onChange({ ...request, scan_split_oneways: e.target.checked })
                    }
                    className="h-4 w-4 accent-[#C2570A]"
                  />
                  <span>
                    {request.trip_type === 'multi-city'
                      ? 'Compare separate one-way tickets'
                      : 'Compare 2× one-way split'}
                  </span>
                </label>
              )}

              <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-2 text-[#03195B]">
                <input
                  type="checkbox"
                  checked={request.include_layovers}
                  onChange={(e) =>
                    onChange({ ...request, include_layovers: e.target.checked })
                  }
                  className="h-4 w-4 accent-[#C2570A]"
                />
                <span>Include 1-stop layovers (&le;5h unless &gt;30% cheaper)</span>
              </label>
            </div>

            {request.scan_nearby_airports &&
              request.trip_type !== 'multi-city' &&
              nearbyOptions.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-[#4B5E8C]">Alternate origins:</span>
                  {nearbyOptions.map((alt) => {
                    const active = selectedNearby.includes(alt.code.toUpperCase())
                    return (
                      <button
                        key={alt.code}
                        type="button"
                        onClick={() => toggleNearbyCode(alt.code)}
                        className={`min-h-[36px] cursor-pointer rounded-full border px-3 text-xs font-medium tabular-nums transition-colors ${
                          active
                            ? 'border-[#FFA45C] bg-[#FBF9F6] text-[#03195B]'
                            : 'border-[#03195B]/12 bg-white text-[#4B5E8C]'
                        }`}
                      >
                        {alt.code} (+{alt.ground_transfer_rt_aed} AED)
                      </button>
                    )
                  })}
                </div>
              )}

            {request.airlines.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-medium text-[#4B5E8C]">Filtered airlines:</span>
                {request.airlines.map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() =>
                      onChange({
                        ...request,
                        airlines: request.airlines.filter((c) => c !== code),
                      })
                    }
                    className="inline-flex min-h-[32px] items-center gap-1 rounded-full border border-[#FFA45C] bg-[#FBF9F6] px-2.5 text-xs font-semibold text-[#03195B] tabular-nums"
                  >
                    <span>{code}</span>
                    <X className="h-4 w-4" strokeWidth={1.5} />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Validation Callout */}
        {validationError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-[14px] border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-900"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
            <div>
              <span className="font-semibold">Missing trip brief details: </span>
              <span>{validationError}</span>
            </div>
          </div>
        )}

        {/* Full-Width Apricot CTA (64px tall, 20px radius, 2px white inner top highlight on Home) */}
        <button
          type="submit"
          disabled={loading}
          className={`${
            isHome
              ? 'soar-apricot-home-btn h-16 rounded-[20px] text-base'
              : 'soar-apricot-btn min-h-[48px] rounded-[14px] text-sm'
          } flex w-full cursor-pointer items-center justify-center gap-2 font-semibold text-[#03195B] disabled:cursor-not-allowed disabled:opacity-60`}
        >
          {loading && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />}
          <span>{loading ? 'Searching live flights' : isHome ? 'Search flights' : 'Update flights'}</span>
        </button>
      </form>

      <DateRangePicker
        tripType={
          typeof datePickerField === 'number' || request.trip_type === 'one-way'
            ? 'one-way'
            : 'round-trip'
        }
        departureDate={
          typeof datePickerField === 'number'
            ? legs[datePickerField]?.departure_date || request.departure_date
            : request.departure_date
        }
        returnDate={typeof datePickerField === 'number' ? null : request.return_date}
        activeField={typeof datePickerField === 'number' ? 'departure' : datePickerField}
        anchorRect={anchorRect}
        onChange={(dep, ret) => {
          if (typeof datePickerField === 'number') {
            updateLeg(datePickerField, { departure_date: dep })
          } else {
            onChange({
              ...request,
              departure_date: dep,
              return_date: ret,
            })
          }
        }}
        onSelectField={(field) => {
          if (typeof datePickerField === 'number') {
            if (field === null) setDatePickerField(null)
          } else {
            setDatePickerField(field)
          }
        }}
        onClose={() => setDatePickerField(null)}
      />
    </div>
  )
}
