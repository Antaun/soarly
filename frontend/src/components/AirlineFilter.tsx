import { useEffect, useRef, useState } from 'react'
import { Check, Plane, Search, X } from 'lucide-react'
import { fetchAirlines } from '../api'
import type { AirlineItem } from '../types'

interface AirlineFilterProps {
  selected: string[]
  onChange: (next: string[]) => void
}

export function AirlineFilter({ selected, onChange }: AirlineFilterProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<AirlineItem[]>([])
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetchAirlines(query)
        setItems(res)
      } catch {
        setItems([])
      }
    }, 100)
    return () => window.clearTimeout(timer)
  }, [query, open])

  useEffect(() => {
    if (!open) return
    window.setTimeout(() => inputRef.current?.focus(), 20)

    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    function handleOutside(e: MouseEvent) {
      const target = e.target as HTMLElement | null
      if (!target) return
      if (buttonRef.current?.contains(target)) return
      if (popoverRef.current && !popoverRef.current.contains(target)) {
        setOpen(false)
      }
    }
    document.addEventListener('keydown', handleKey)
    document.addEventListener('mousedown', handleOutside)
    return () => {
      document.removeEventListener('keydown', handleKey)
      document.removeEventListener('mousedown', handleOutside)
    }
  }, [open])

  function toggleOpen() {
    if (!open && buttonRef.current) {
      setAnchorRect(buttonRef.current.getBoundingClientRect())
    }
    setOpen((s) => !s)
  }

  function toggleCode(code: string) {
    const upper = code.toUpperCase()
    if (selected.includes(upper)) {
      onChange(selected.filter((c) => c !== upper))
    } else {
      onChange([...selected, upper])
    }
  }

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1200
  const vh = typeof window !== 'undefined' ? window.innerHeight : 900
  const popW = Math.min(320, vw - 24)
  let left = anchorRect ? anchorRect.right - popW : 16
  if (left + popW > vw - 12) left = Math.max(12, vw - popW - 12)
  if (left < 12) left = 12
  const top = anchorRect ? Math.min(anchorRect.bottom + 6, vh - 380) : 120
  const safeTop = Math.max(12, top)

  const label =
    selected.length === 0
      ? 'Airlines (All)'
      : selected.length <= 2
        ? `Airlines (${selected.join(', ')})`
        : `Airlines (${selected.length})`

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={toggleOpen}
        aria-expanded={open}
        className={`inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium tabular-nums transition-colors ${
          open || selected.length > 0
            ? 'border-[#1951FC] bg-[#EEF6FE] text-[#03195B]'
            : 'border-[#A9CDF3] bg-white text-[#52679B] hover:border-[#3781FC] hover:text-[#03195B]'
        }`}
      >
        <Plane className="h-4 w-4" strokeWidth={1.5} />
        <span>{label}</span>
      </button>

      {open && (
        <div
          ref={popoverRef}
          role="dialog"
          aria-label="Filter airlines"
          style={{
            position: 'fixed',
            top: `${safeTop}px`,
            left: `${left}px`,
            width: `${popW}px`,
          }}
          className="z-50 flex max-h-[380px] flex-col rounded-[20px] border border-[#A9CDF3] bg-white p-4 shadow-xl"
        >
          <div className="flex items-center justify-between gap-2 pb-2">
            <span className="text-xs font-medium text-[var(--ink-primary)]">
              Airline filter
            </span>
            <div className="flex items-center gap-2">
              {selected.length > 0 && (
                <button
                  type="button"
                  onClick={() => onChange([])}
                  className="text-[11px] font-medium text-[var(--accent-primary)] hover:underline"
                >
                  Clear all
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close airline filter"
                className="rounded-full p-1 text-[var(--ink-secondary)] hover:bg-[var(--bg-rail)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[var(--ink-muted)]" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search airline or IATA code (e.g. G9, Emirates)"
              className="min-h-[44px] w-full rounded-[14px] border border-[#A9CDF3] bg-[#F8FBFF] pl-9 pr-3 text-xs text-[#03195B] placeholder:text-[#52679B] focus:border-[#1951FC] focus:outline-none"
            />
          </div>

          {selected.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {selected.map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => toggleCode(code)}
                  className="inline-flex items-center gap-1 rounded-full border border-[var(--accent-primary)] bg-[var(--accent-tint)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-primary)] tabular-nums"
                >
                  <span>{code}</span>
                  <X className="h-3 w-3" />
                </button>
              ))}
            </div>
          )}

          <div className="mt-2 flex-1 space-y-0.5 overflow-y-auto pr-0.5">
            {items.length === 0 ? (
              <p className="py-4 text-center text-xs text-[var(--ink-muted)]">
                No matching airlines found.
              </p>
            ) : (
              items.map((item) => {
                const checked = selected.includes(item.code)
                return (
                  <button
                    key={item.code}
                    type="button"
                    onClick={() => toggleCode(item.code)}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition ${
                      checked
                        ? 'bg-[var(--accent-tint)] text-[var(--accent-primary)]'
                        : 'text-[var(--ink-primary)] hover:bg-[var(--bg-rail)]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-md border ${
                          checked
                            ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                            : 'border-[var(--border-strong)] bg-[var(--bg-surface)]'
                        }`}
                      >
                        {checked && <Check className="h-3 w-3" strokeWidth={2.5} />}
                      </span>
                      <span className="truncate font-medium">{item.name}</span>
                    </div>
                    <span className="shrink-0 rounded-full bg-[var(--bg-rail)] px-2 py-0.5 font-mono text-xs font-medium text-[var(--ink-secondary)] tabular-nums">
                      {item.code}
                    </span>
                  </button>
                )
              })
            )}
          </div>

          <div className="mt-2 flex items-center justify-between border-t border-[var(--border-subtle)] pt-2 text-[11px] text-[var(--ink-secondary)]">
            <span>{selected.length === 0 ? 'All carriers included' : `${selected.length} selected`}</span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="min-h-[44px] cursor-pointer rounded-[14px] bg-[#03195B] px-4 text-xs font-semibold text-white hover:opacity-90"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </>
  )
}
