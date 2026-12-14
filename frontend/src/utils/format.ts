import type { FlightOption, SearchResponse, TrueCostBreakdown } from '../types'

export interface BaggageSummary {
  shortLabel: string
  meetsRequirement: boolean
  tone: 'emerald' | 'amber' | 'crimson' | 'muted'
}

export function formatBaggageSummary(
  tc: TrueCostBreakdown,
  requiredKg: number,
): BaggageSummary {
  if (tc.is_underseat_only) {
    return {
      shortLabel: 'Under-seat only (0kg)',
      meetsRequirement: requiredKg <= 0,
      tone: 'crimson',
    }
  }

  const carry = tc.bag_included_carryon_kg
  const checked = tc.bag_included_checked_kg

  if (carry !== null && checked !== null) {
    if (tc.estimated_bag_fee > 0 && checked >= requiredKg) {
      return {
        shortLabel: `${carry}kg cabin · Lite risk`,
        meetsRequirement: false,
        tone: 'amber',
      }
    }
    if (tc.estimated_bag_fee === 0 && tc.bag_fee_note.includes('Custom')) {
      return {
        shortLabel:
          checked > 0 ? `${carry}kg cabin + ${checked}kg check` : `${carry}kg cabin · 0kg check`,
        meetsRequirement: true,
        tone: 'emerald',
      }
    }
    const shortLabel =
      checked > 0 ? `${carry}kg cabin + ${checked}kg check` : `${carry}kg cabin · 0kg check`
    const meetsRequirement = Math.max(carry, checked) >= requiredKg
    return {
      shortLabel,
      meetsRequirement,
      tone: meetsRequirement ? 'emerald' : 'amber',
    }
  }

  return {
    shortLabel: 'Verify bag allowance',
    meetsRequirement: false,
    tone: 'muted',
  }
}

export function formatMoney(amount: number | null | undefined, currency: string): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return '—'
  return `${Math.round(amount).toLocaleString('en-US')} ${currency}`
}

export function formatDuration(minutes: number): string {
  if (!minutes || minutes <= 0) return 'Verify'
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return `${h}h ${String(m).padStart(2, '0')}m`
}

export function formatTimeShort(dtStr: string): string {
  const parts = dtStr.split(' ')
  return parts[1] ?? dtStr
}

export function formatDateShort(dateStr: string | null | undefined): string {
  if (!dateStr) return '—'
  const d = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? parseLocalDate(dateStr) : new Date(dateStr)
  if (Number.isNaN(d.getTime())) return dateStr
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', weekday: 'short' })
}

export function formatTimestampLocal(isoStr: string): string {
  const d = new Date(isoStr)
  if (Number.isNaN(d.getTime())) return isoStr
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function toLocalISO(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function todayLocalISO(): string {
  return toLocalISO(new Date())
}

export function parseLocalDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}

export function addDaysISO(dateStr: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr
  const d = parseLocalDate(dateStr)
  if (Number.isNaN(d.getTime())) return dateStr
  d.setDate(d.getDate() + days)
  return toLocalISO(d)
}

export function diffDaysISO(start: string, end: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return 0
  const d1 = parseLocalDate(start)
  const d2 = parseLocalDate(end)
  if (Number.isNaN(d1.getTime()) || Number.isNaN(d2.getTime())) return 0
  return Math.round((d2.getTime() - d1.getTime()) / 86400000)
}

export function buildMarkdownReport(res: SearchResponse): string {
  const header =
    '| Option | Route & Airports | Dates & Times | Stops & Duration | Airline & Booking Source | Base Fare | Est. True Total | Trade-offs & Caveats |\n' +
    '| --- | --- | --- | --- | --- | --- | --- | --- |'

  const rows = res.top_options.map((opt: FlightOption) => {
    const outFirst = opt.outbound_legs[0]
    const outLast = opt.outbound_legs[opt.outbound_legs.length - 1]
    const outTimes = outFirst && outLast ? `${formatTimeShort(outFirst.departure_time)}–${formatTimeShort(outLast.arrival_time)}` : ''
    const retFirst = opt.return_legs[0]
    const retLast = opt.return_legs[opt.return_legs.length - 1]
    const retTimes = retFirst && retLast ? ` / Ret ${formatTimeShort(retFirst.departure_time)}–${formatTimeShort(retLast.arrival_time)}` : ''
    const datesTimes = `${opt.departure_date}${opt.return_date ? ` → ${opt.return_date}` : ''} (${outTimes}${retTimes})`
    const stopsDur = `${opt.total_stops === 0 ? 'Nonstop' : `${opt.total_stops} stop`} · ${formatDuration(opt.total_duration_minutes)}`
    const airlinesSrc = `${opt.airlines.join(' + ')} (${opt.booking_source})`
    const bagSummary = formatBaggageSummary(opt.true_cost, res.request.baggage_kg)
    const baseFare = `${formatMoney(opt.true_cost.base_fare, opt.true_cost.base_fare_currency)} (${bagSummary.shortLabel})`
    const trueTotal = formatMoney(opt.true_cost.estimated_true_total, opt.true_cost.base_fare_currency)
    const caveats = opt.caveats.length ? opt.caveats.join('; ') : 'Meets standing defaults'
    return `| **${opt.rank}. ${opt.angle_tag}** | ${opt.route_label} | ${datesTimes} | ${stopsDur} | ${airlinesSrc} | ${baseFare} | **${trueTotal}** | ${caveats} |`
  })

  return [
    `### Flight Deal Audit: ${res.request.origin} → ${res.request.destination}`,
    `Verified: ${res.fetched_at} · Source: ${res.data_source}`,
    '',
    header,
    ...rows,
    '',
    `- **Best Overall Value:** ${res.recommendations.best_overall_summary}`,
    `- **Cheapest Viable Option:** ${res.recommendations.cheapest_viable_summary}`,
    `- **What to Watch / Next Step:** ${res.recommendations.what_to_watch}`,
  ].join('\n')
}
