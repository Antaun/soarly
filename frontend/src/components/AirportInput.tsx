import { useEffect, useRef, useState } from 'react'
import { MapPin } from 'lucide-react'
import { fetchAirports } from '../api'
import type { AirportItem } from '../types'

interface AirportInputProps {
  id: string
  label: string
  value: string
  placeholder: string
  variant?: 'soarly-row' | 'field'
  onChange: (code: string) => void
}

export function AirportInput({
  id,
  label,
  value,
  placeholder,
  variant = 'field',
  onChange,
}: AirportInputProps) {
  const [query, setQuery] = useState(value)
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<AirportItem[]>([])
  const [activeIdx, setActiveIdx] = useState(0)
  const wrapperRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setQuery(value)
  }, [value])

  useEffect(() => {
    function handleClickOutside(ev: MouseEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(ev.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetchAirports(query)
        setItems(res)
        setActiveIdx(0)
      } catch {
        setItems([])
      }
    }, 120)
    return () => window.clearTimeout(timer)
  }, [query, open])

  function selectItem(item: AirportItem) {
    setQuery(item.iata)
    onChange(item.iata)
    setOpen(false)
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!open || items.length === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIdx((i) => Math.min(i + 1, items.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIdx((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      selectItem(items[activeIdx])
    } else if (e.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <div ref={wrapperRef} className="relative">
      {variant === 'soarly-row' ? (
        <div className="flex min-h-[52px] items-center gap-4 pr-12">
          <label
            htmlFor={id}
            className="w-12 shrink-0 text-sm font-normal text-[#4B5E8C]"
          >
            {label}
          </label>
          <input
            ref={inputRef}
            id={id}
            type="text"
            value={query}
            placeholder={placeholder}
            autoComplete="off"
            onFocus={() => {
              setOpen(true)
              inputRef.current?.select()
            }}
            onChange={(e) => {
              const val = e.target.value.toUpperCase()
              setQuery(val)
              setOpen(true)
              if (/^[A-Z]{3}$/.test(val.trim())) {
                onChange(val.trim())
              }
            }}
            onKeyDown={handleKeyDown}
            className="min-h-[44px] w-full rounded-[10px] bg-transparent px-1 text-[24px] font-medium text-[#03195B] placeholder:text-base placeholder:font-normal placeholder:text-[#4B5E8C]/70 focus:outline-none min-[900px]:text-[28px]"
          />
        </div>
      ) : (
        <>
          <label
            htmlFor={id}
            className="mb-1 block text-xs font-medium text-[#4B5E8C]"
          >
            {label}
          </label>
          <div className="relative flex items-center">
            <MapPin
              className="pointer-events-none absolute left-3.5 h-4 w-4 text-[#4B5E8C]"
              strokeWidth={1.5}
            />
            <input
              ref={inputRef}
              id={id}
              type="text"
              value={query}
              placeholder={placeholder}
              autoComplete="off"
              onFocus={() => {
                setOpen(true)
                inputRef.current?.select()
              }}
              onChange={(e) => {
                const val = e.target.value.toUpperCase()
                setQuery(val)
                setOpen(true)
                if (/^[A-Z]{3}$/.test(val.trim())) {
                  onChange(val.trim())
                }
              }}
              onKeyDown={handleKeyDown}
              className="min-h-[44px] w-full rounded-[14px] border border-[#03195B]/12 bg-white pl-10 pr-3 font-mono text-sm font-semibold text-[#03195B] placeholder:font-sans placeholder:font-normal placeholder:text-[#4B5E8C] hover:border-[#03195B]/30 focus:border-[#03195B] focus:outline-none"
            />
          </div>
        </>
      )}

      {open && items.length > 0 && (
        <ul
          role="listbox"
          className="fixed z-50 mt-1 max-h-64 w-72 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-[20px] border border-[#03195B]/12 bg-white p-1.5 shadow-[0_12px_32px_rgba(3,25,91,0.12)]"
          style={{
            left: wrapperRef.current?.getBoundingClientRect().left ?? undefined,
            top: (wrapperRef.current?.getBoundingClientRect().bottom ?? 0) + 4,
          }}
        >
          {items.map((item, idx) => (
            <li key={item.iata}>
              <button
                type="button"
                role="option"
                aria-selected={idx === activeIdx}
                onMouseDown={(e) => {
                  e.preventDefault()
                  selectItem(item)
                }}
                className={`flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-3 rounded-[12px] px-3 py-2 text-left text-xs transition-colors ${
                  idx === activeIdx ? 'bg-[#FBF9F6]' : 'hover:bg-[#FBF9F6]'
                }`}
              >
                <div className="min-w-0">
                  <div className="truncate font-medium text-[#03195B]">
                    {item.city ? `${item.city}${item.country ? `, ${item.country}` : ''}` : item.name}
                  </div>
                  <div className="truncate text-xs text-[#4B5E8C]">{item.name}</div>
                </div>
                <span className="shrink-0 rounded-full bg-[#FBF9F6] px-2.5 py-0.5 font-mono text-xs font-semibold text-[#03195B] tabular-nums">
                  {item.iata}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
