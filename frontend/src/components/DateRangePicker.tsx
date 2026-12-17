import { useEffect, useMemo, useRef, useState } from 'react'
import { Calendar, ChevronLeft, ChevronRight, X } from 'lucide-react'
import {
  addDaysISO,
  diffDaysISO,
  formatDateShort,
  parseLocalDate,
  todayLocalISO,
  toLocalISO,
} from '../utils/format'

interface DateRangePickerProps {
  tripType: 'round-trip' | 'one-way'
  departureDate: string
  returnDate: string | null
  activeField: 'departure' | 'return' | null
  anchorRect: DOMRect | null
  onChange: (dep: string, ret: string | null) => void
  onSelectField: (field: 'departure' | 'return' | null) => void
  onClose: () => void
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const QUICK_DAYS = [3, 5, 7, 10, 14]

function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1)
}

function addMonths(d: Date, delta: number): Date {
  return new Date(d.getFullYear(), d.getMonth() + delta, 1)
}

function buildMonthGrid(monthDate: Date): Array<{ iso: string; day: number } | null> {
  const year = monthDate.getFullYear()
  const month = monthDate.getMonth()
  const firstDay = new Date(year, month, 1)
  // Convert Sun=0..Sat=6 -> Mon=0..Sun=6
  const startOffset = (firstDay.getDay() + 6) % 7
  const daysInMonth = new Date(year, month + 1, 0).getDate()

  const cells: Array<{ iso: string; day: number } | null> = []
  for (let i = 0; i < startOffset; i += 1) {
    cells.push(null)
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push({
      iso: toLocalISO(new Date(year, month, day)),
      day,
    })
  }
  while (cells.length % 7 !== 0) {
    cells.push(null)
  }
  return cells
}

export function DateRangePicker({
  tripType,
  departureDate,
  returnDate,
  activeField,
  anchorRect,
  onChange,
  onSelectField,
  onClose,
}: DateRangePickerProps) {
  const todayISO = todayLocalISO()
  const minMonth = useMemo(() => startOfMonth(parseLocalDate(todayISO)), [todayISO])

  const initialMonth = useMemo(() => {
    const target =
      activeField === 'return' && returnDate
        ? parseLocalDate(returnDate)
        : departureDate
          ? parseLocalDate(departureDate)
          : new Date()
    const m = startOfMonth(target)
    return m < minMonth ? minMonth : m
  }, [activeField, departureDate, returnDate, minMonth])

  const [viewMonth, setViewMonth] = useState<Date>(initialMonth)
  const [hoverDate, setHoverDate] = useState<string | null>(null)
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1200,
  )
  const popoverRef = useRef<HTMLDivElement>(null)
  const wasOpenRef = useRef(false)

  useEffect(() => {
    const isOpen = Boolean(activeField)
    if (isOpen && !wasOpenRef.current) {
      setViewMonth(initialMonth)
      setHoverDate(null)
    }
    wasOpenRef.current = isOpen
  }, [activeField, initialMonth])

  useEffect(() => {
    function handleResize() {
      setViewportWidth(window.innerWidth)
    }
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  useEffect(() => {
    if (!activeField) return
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose()
      }
    }
    function handlePointerDown(e: MouseEvent) {
      const target = e.target as HTMLElement | null
      if (!target) return
      if (target.closest('[data-date-trigger="true"]')) return
      if (popoverRef.current && !popoverRef.current.contains(target)) {
        onClose()
      }
    }
    document.addEventListener('keydown', handleKey)
    document.addEventListener('mousedown', handlePointerDown)
    return () => {
      document.removeEventListener('keydown', handleKey)
      document.removeEventListener('mousedown', handlePointerDown)
    }
  }, [activeField, onClose])

  if (!activeField) return null

  const isTwoMonth = viewportWidth >= 640
  const monthsToShow = isTwoMonth ? [viewMonth, addMonths(viewMonth, 1)] : [viewMonth]
  const canGoPrev = viewMonth > minMonth

  const popoverWidth = isTwoMonth ? Math.min(640, viewportWidth - 24) : Math.min(350, viewportWidth - 24)
  const margin = 12
  let left = anchorRect ? anchorRect.left : margin
  if (left + popoverWidth > viewportWidth - margin) {
    left = Math.max(margin, viewportWidth - popoverWidth - margin)
  }
  if (left < margin) left = margin

  const vh = typeof window !== 'undefined' ? window.innerHeight : 900
  const top = anchorRect ? Math.min(anchorRect.bottom + 6, vh - 460) : 140
  const safeTop = Math.max(12, top)

  const previewEnd =
    tripType === 'round-trip' && activeField === 'return' && hoverDate && departureDate && hoverDate >= departureDate
      ? hoverDate
      : returnDate

  const tripDays =
    tripType === 'round-trip' && departureDate && returnDate && returnDate >= departureDate
      ? diffDaysISO(departureDate, returnDate)
      : null

  function handleDayClick(iso: string) {
    if (iso < todayISO) return

    if (tripType === 'one-way') {
      onChange(iso, null)
      onClose()
      return
    }

    if (activeField === 'departure') {
      const nextRet = returnDate && returnDate >= iso ? returnDate : null
      onChange(iso, nextRet)
      onSelectField('return')
      return
    }

    // activeField === 'return'
    if (!departureDate || iso < departureDate) {
      onChange(iso, null)
      onSelectField('return')
      return
    }

    onChange(departureDate, iso)
    onClose()
  }

  function handleQuickDuration(days: number) {
    const base = departureDate || todayISO
    const nextRet = addDaysISO(base, days)
    onChange(base, nextRet)
    onClose()
  }

  return (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label="Flight calendar date selector"
      style={{
        position: 'fixed',
        top: `${safeTop}px`,
        left: `${left}px`,
        width: `${popoverWidth}px`,
      }}
      className="z-50 max-h-[calc(100vh-24px)] overflow-y-auto rounded-[20px] border border-[#03195B]/12 bg-white p-5 shadow-[0_12px_32px_rgba(3,25,91,0.12)]"
    >
      {/* Top Status & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#03195B]/10 pb-3">
        <div className="flex items-center gap-2 text-xs">
          <Calendar className="h-4 w-4 text-[var(--accent-primary)]" strokeWidth={1.5} />
          <span className="font-semibold text-[var(--ink-primary)]">
            {tripType === 'one-way'
              ? 'Select departure date'
              : activeField === 'departure'
                ? 'Select departure date'
                : 'Select return date'}
          </span>
          <span className="hidden text-[var(--ink-muted)] sm:inline">·</span>
          <span className="hidden text-[var(--ink-secondary)] tabular-nums sm:inline">
            {departureDate ? formatDateShort(departureDate) : '—'}
            {tripType === 'round-trip' && (
              <>
                {' → '}
                {returnDate ? formatDateShort(returnDate) : 'Pick return'}
                {tripDays !== null ? ` (${tripDays}d)` : ''}
              </>
            )}
          </span>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close calendar"
          className="rounded-full p-1 text-[var(--ink-secondary)] hover:bg-[var(--bg-rail)] hover:text-[var(--ink-primary)]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Round-trip Active Field Switcher + Quick Trip Length Chips */}
      {tripType === 'round-trip' && (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-full border border-[var(--border-subtle)] bg-[var(--bg-rail)] p-1 text-xs">
            <button
              type="button"
              onClick={() => onSelectField('departure')}
              className={`rounded-full px-3 py-1 font-semibold transition ${
                activeField === 'departure'
                  ? 'bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-xs'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              Departure
            </button>
            <button
              type="button"
              onClick={() => onSelectField('return')}
              className={`rounded-full px-3 py-1 font-semibold transition ${
                activeField === 'return'
                  ? 'bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-xs'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              Return
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <span className="mr-1 text-xs text-[var(--ink-muted)]">Trip:</span>
            {QUICK_DAYS.map((d) => {
              const active = tripDays === d
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => handleQuickDuration(d)}
                  className={`rounded-full border px-2 py-0.5 text-xs font-medium tabular-nums transition ${
                    active
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-tint)] text-[var(--accent-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-rail)]/60 text-[var(--ink-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {d}d
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* Months Grid */}
      <div className={`mt-3 grid gap-5 ${isTwoMonth ? 'grid-cols-2' : 'grid-cols-1'}`}>
        {monthsToShow.map((monthDate, mIdx) => {
          const cells = buildMonthGrid(monthDate)
          const monthLabel = monthDate.toLocaleDateString('en-US', {
            month: 'long',
            year: 'numeric',
          })

          return (
            <div key={monthLabel} className="select-none">
              <div className="mb-2 flex items-center justify-between">
                {mIdx === 0 ? (
                  <button
                    type="button"
                    disabled={!canGoPrev}
                    onClick={() => setViewMonth((m) => addMonths(m, -1))}
                    aria-label="Previous month"
                    className="flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border-subtle)] text-[var(--ink-secondary)] transition hover:bg-[var(--bg-rail)] disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                ) : (
                  <span className="w-7" />
                )}

                <span className="text-xs font-semibold text-[var(--ink-primary)]">{monthLabel}</span>

                {mIdx === monthsToShow.length - 1 ? (
                  <button
                    type="button"
                    onClick={() => setViewMonth((m) => addMonths(m, 1))}
                    aria-label="Next month"
                    className="flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border-subtle)] text-[var(--ink-secondary)] transition hover:bg-[var(--bg-rail)]"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                ) : (
                  <span className="w-7" />
                )}
              </div>

              <div className="grid grid-cols-7 gap-y-1 text-center">
                {WEEKDAYS.map((wd) => (
                  <div
                    key={wd}
                    className="py-1 text-xs font-medium text-[var(--ink-muted)]"
                  >
                    {wd}
                  </div>
                ))}

                {cells.map((cell, cIdx) => {
                  if (!cell) {
                    return <div key={`empty-${cIdx}`} className="h-8" />
                  }
                  const { iso, day } = cell
                  const isPast = iso < todayISO
                  const isDep = iso === departureDate
                  const isRet = tripType === 'round-trip' && iso === returnDate
                  const isEndpoint = isDep || isRet

                  const inRange =
                    tripType === 'round-trip' &&
                    Boolean(departureDate) &&
                    Boolean(previewEnd) &&
                    iso > departureDate &&
                    iso < (previewEnd ?? '')

                  const isPreviewEnd =
                    tripType === 'round-trip' &&
                    activeField === 'return' &&
                    hoverDate === iso &&
                    Boolean(departureDate) &&
                    iso >= departureDate &&
                    !isRet

                  return (
                    <button
                      key={iso}
                      type="button"
                      disabled={isPast}
                      onMouseEnter={() => {
                        if (!isPast) setHoverDate(iso)
                      }}
                      onClick={() => handleDayClick(iso)}
                      aria-label={iso}
                      aria-pressed={isEndpoint}
                      className={`relative flex h-9 items-center justify-center text-xs font-medium tabular-nums transition ${
                        isPast
                          ? 'cursor-not-allowed text-slate-300'
                          : isEndpoint
                            ? 'rounded-full bg-[#FFA45C] font-semibold text-[#03195B]'
                            : isPreviewEnd
                              ? 'rounded-full border border-[#FFA45C] bg-[#FBF9F6] font-semibold text-[#03195B]'
                              : inRange
                                ? 'rounded-full bg-[#FBF9F6] text-[#03195B]'
                                : 'rounded-full text-[#03195B] hover:bg-[#FBF9F6]'
                      }`}
                    >
                      {day}
                      {iso === todayISO && !isEndpoint && (
                        <span className="absolute bottom-1 h-1 w-1 rounded-full bg-[var(--accent-primary)]" />
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>

      {/* Footer */}
      <div className="mt-3 flex items-center justify-between border-t border-[var(--border-subtle)] pt-2.5 text-xs">
        <span className="text-[var(--ink-secondary)] tabular-nums">
          {departureDate ? formatDateShort(departureDate) : 'Pick departure'}
          {tripType === 'round-trip' && ` → ${returnDate ? formatDateShort(returnDate) : 'Pick return'}`}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="rounded-full bg-[var(--ink-primary)] px-4 py-1.5 font-semibold text-white hover:opacity-90"
        >
          Done
        </button>
      </div>
    </div>
  )
}
