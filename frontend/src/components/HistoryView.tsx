import { useMemo, useState } from 'react'
import { Search, Trash2 } from 'lucide-react'
import type { SearchHistoryEntry } from '../types'
import { formatMoney, formatTimestampLocal } from '../utils/format'

interface HistoryViewProps {
  history: SearchHistoryEntry[]
  onRerun: (entry: SearchHistoryEntry) => void
  onDelete: (searchId: string) => void
  onGoSearch: () => void
}

export function HistoryView({
  history,
  onRerun,
  onDelete,
  onGoSearch,
}: HistoryViewProps) {
  const [query, setQuery] = useState('')

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return history
    return history.filter(
      (h) =>
        h.origin.toLowerCase().includes(q) ||
        h.destination.toLowerCase().includes(q) ||
        (h.best_airline ?? '').toLowerCase().includes(q),
    )
  }, [history, query])

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4 rounded-[16px] border border-[#03195B]/10 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)] sm:p-6">
        <div>
          <h1 className="hidden text-[26px] font-medium tracking-[-0.02em] text-[#03195B] min-[900px]:block min-[900px]:text-[32px]">
            My trips <span className="font-mono text-lg font-normal text-[#5C6784]">({history.length})</span>
          </h1>
          <p className="text-xs text-[#4B5E8C] min-[900px]:mt-1">
            Saved live searches with verified base fares and door-to-door totals
          </p>
        </div>

        <div className="w-full sm:w-72">
          <label htmlFor="history-filter" className="mb-1 block text-xs font-medium text-[#4B5E8C]">
            Filter saved routes
          </label>
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-3 h-4 w-4 text-[#5C6784]" strokeWidth={1.5} />
            <input
              id="history-filter"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Airport or airline"
              className="min-h-[44px] w-full rounded-[12px] border border-[#03195B]/12 bg-[#FBF9F6] pl-9 pr-3 text-xs font-medium text-[#03195B] placeholder:text-[#5C6784] focus:border-[#03195B] focus:outline-none"
            />
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-[16px] border border-[#03195B]/10 bg-white p-8 text-center shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
          <p className="text-sm font-medium text-[#03195B]">
            {history.length === 0 ? 'No saved searches yet' : 'No matching searches'}
          </p>
          <p className="mt-1 text-xs text-[#4B5E8C]">
            {history.length === 0
              ? 'Run your first live flight search to start tracking fares across routes'
              : 'Try clearing the filter text above'}
          </p>
          {history.length === 0 && (
            <button
              type="button"
              onClick={onGoSearch}
              className="mt-4 inline-flex min-h-[44px] cursor-pointer items-center rounded-[12px] bg-[#FFA45C] px-5 text-xs font-semibold text-[#03195B] transition-colors hover:bg-[#F59347]"
            >
              Go to flight search
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-hidden rounded-[16px] border border-[#03195B]/10 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
          <div className="divide-y divide-[#03195B]/8">
            {filtered.map((item) => (
              <div
                key={item.search_id}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 text-xs transition-colors hover:bg-[#FBF9F6]/60"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-semibold text-[#03195B] tabular-nums">
                      {item.origin} → {item.destination}
                    </span>
                    <span className="rounded-[6px] border border-[#03195B]/10 bg-[#F3EFEA] px-2 py-0.5 text-xs font-medium capitalize text-[#03195B]">
                      {item.trip_type}
                    </span>
                    {item.best_airline && (
                      <span className="truncate font-medium text-[#4B5E8C]">
                        · {item.best_airline}
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#5C6784] tabular-nums">
                    <span>
                      {item.departure_date}
                      {item.return_date ? ` – ${item.return_date}` : ''}
                    </span>
                    <span>·</span>
                    <span>
                      {item.adults} {item.adults === 1 ? 'adult' : 'adults'}
                    </span>
                    <span>·</span>
                    <span>
                      Checked {formatTimestampLocal(item.fetched_at)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-4">
                  <div className="text-right tabular-nums">
                    <div className="font-mono text-sm font-semibold text-[#03195B]">
                      {formatMoney(item.best_true_total, item.currency)}
                    </div>
                    <div className="text-xs text-[#5C6784]">
                      Base {formatMoney(item.best_base_fare, item.currency)}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onRerun(item)}
                      className="inline-flex min-h-[36px] cursor-pointer items-center rounded-[8px] bg-[#FFA45C] px-3.5 text-xs font-semibold text-[#03195B] transition-colors hover:bg-[#F59347]"
                    >
                      Re-run
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${item.origin} to ${item.destination} search`}
                      onClick={() => onDelete(item.search_id)}
                      className="flex min-h-[36px] min-w-[36px] cursor-pointer items-center justify-center rounded-[8px] border border-[#03195B]/10 bg-white text-[#5C6784] transition-colors hover:border-[#FECACA] hover:bg-[#FEF2F2] hover:text-[#991B1B]"
                    >
                      <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
