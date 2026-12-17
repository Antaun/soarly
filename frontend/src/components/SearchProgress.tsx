import { Plane } from 'lucide-react'
import type { ProgressStep } from '../types'

interface SearchProgressProps {
  steps: ProgressStep[]
  origin: string
  destination: string
}

const STEP_COPY: Record<string, { message: string; pct: number }> = {
  exact: { message: 'Checking live nonstop fares', pct: 20 },
  dates: { message: 'Scanning ±3 nearby dates for cheaper fares', pct: 38 },
  nearby: { message: 'Comparing nearby airports & transfers', pct: 56 },
  split: { message: 'Testing round-trip vs two one-way tickets', pct: 70 },
  audit: { message: 'Auditing door-to-door totals & 20kg bag rules', pct: 78 },
  duffel: { message: 'Fetching live checked-bag prices via Duffel', pct: 84 },
  platforms: { message: 'Comparing live prices across booking platforms', pct: 89 },
  forecast: { message: 'Analyzing 30-day price curve & historical snapshots', pct: 92 },
  recommend: { message: 'Ranking top picks', pct: 96 },
  ai: { message: 'Finalizing travel tip', pct: 98 },
}

export function SearchProgress({ steps, origin, destination }: SearchProgressProps) {
  const latest = steps[steps.length - 1]
  const stepMeta = latest?.step ? STEP_COPY[latest.step] : undefined
  const statusText = stepMeta?.message ?? 'Finding live fares'
  const pct = stepMeta?.pct ?? 14
  const fromCode = origin.trim().toUpperCase() || 'ORIG'
  const toCode = destination.trim().toUpperCase() || 'DEST'

  return (
    <div className="space-y-4" aria-live="polite" aria-busy="true">
      <div className="rounded-[20px] border border-[#03195B]/12 bg-white px-5 py-6 shadow-[0_6px_18px_rgba(3,25,91,0.06)]">
        <div className="mx-auto flex max-w-md items-center gap-3">
          <span className="rounded-full border border-[#03195B]/12 bg-[#FBF9F6] px-3.5 py-1.5 font-mono text-sm font-semibold text-[#03195B] tabular-nums">
            {fromCode}
          </span>

          <div className="relative flex h-6 flex-1 items-center overflow-hidden" aria-hidden="true">
            <div className="w-full border-t border-dashed border-[#03195B]/12" />
            <Plane
              className="animate-gflight-glide absolute top-1/2 h-4 w-4 text-[#C2570A]"
              strokeWidth={1.5}
            />
          </div>

          <span className="rounded-full border border-[#03195B]/12 bg-[#FBF9F6] px-3.5 py-1.5 font-mono text-sm font-semibold text-[#03195B] tabular-nums">
            {toCode}
          </span>
        </div>

        <p className="mt-4 text-center text-sm font-semibold text-[#03195B]">
          {statusText}
        </p>

        <div className="mx-auto mt-3 h-1.5 max-w-xs overflow-hidden rounded-full bg-[#FBF9F6]">
          <div
            className="h-full rounded-full bg-[#FFA45C] transition-[width] duration-300 ease-out"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      {/* Quiet 4-zone skeleton rows */}
      <div className="divide-y divide-[#03195B]/8 overflow-hidden rounded-[16px] border border-[#03195B]/10 bg-white">
        {[0, 1, 2].map((idx) => (
          <div
            key={idx}
            className="grid grid-cols-1 gap-4 px-5 py-4 sm:grid-cols-12 sm:items-center"
          >
            <div className="flex items-center gap-3 sm:col-span-4">
              <div className="h-10 w-10 shrink-0 rounded-[12px] bg-[#FBF9F6]" />
              <div className="space-y-2">
                <div className="h-3.5 w-28 rounded-full bg-[#FBF9F6]" />
                <div className="h-3 w-20 rounded-full bg-[#FBF9F6]/80" />
              </div>
            </div>

            <div className="space-y-2 sm:col-span-4">
              <div className="h-3.5 w-36 rounded-full bg-[#FBF9F6]" />
              <div className="h-3 w-24 rounded-full bg-[#FBF9F6]/80" />
            </div>

            <div className="sm:col-span-2">
              <div className="h-6 w-20 rounded-full bg-[#FBF9F6]" />
            </div>

            <div className="flex flex-col gap-2 sm:col-span-2 sm:items-end">
              <div className="h-4 w-20 rounded-full bg-[#FBF9F6]" />
              <div className="h-3 w-14 rounded-full bg-[#FBF9F6]/80" />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
