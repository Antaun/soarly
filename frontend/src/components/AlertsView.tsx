import { useState } from 'react'
import {
  Bell,
  BellRing,
  CheckCircle2,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react'
import type { FareAlert, FareAlertUpdate } from '../types'
import { formatDateShort, formatMoney, formatTimestampLocal } from '../utils/format'

interface AlertsViewProps {
  alerts: FareAlert[]
  onCheckNow: (alertId: string) => Promise<void>
  onUpdateAlert: (alertId: string, patch: FareAlertUpdate) => Promise<void>
  onDeleteAlert: (alertId: string) => Promise<void>
  onOpenSearch: (alert: FareAlert) => void
  onGoSearch: () => void
}

export function AlertsView({
  alerts,
  onCheckNow,
  onUpdateAlert,
  onDeleteAlert,
  onOpenSearch,
  onGoSearch,
}: AlertsViewProps) {
  const [checkingId, setCheckingId] = useState<string | null>(null)
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported',
  )

  const triggeredCount = alerts.filter((a) => a.status === 'triggered').length
  const activeCount = alerts.filter((a) => a.status === 'active').length
  const totalChecks = alerts.reduce((sum, a) => sum + (a.check_count || 0), 0)

  async function requestDesktopAlerts() {
    if (typeof window === 'undefined' || !('Notification' in window)) return
    const perm = await Notification.requestPermission()
    setNotifPerm(perm)
  }

  async function handleCheck(id: string) {
    setCheckingId(id)
    try {
      await onCheckNow(id)
    } finally {
      setCheckingId(null)
    }
  }

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-[20px] border border-[#03195B]/12 bg-white p-5 shadow-[0_4px_14px_rgba(15,23,42,0.04)] sm:p-6">
        <div>
          <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-[#03195B] min-[900px]:text-[32px]">
            Fare alerts
          </h1>
          <p className="mt-1 text-xs text-[#52679B]">
            Monitors live fares, 20kg bag fees, and transfers in the background
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="font-mono text-xs text-[#52679B] tabular-nums">
            {activeCount} active · {triggeredCount} triggered · {totalChecks} checks
          </span>

          {notifPerm !== 'unsupported' && (
            <button
              type="button"
              onClick={requestDesktopAlerts}
              disabled={notifPerm === 'granted'}
              className={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[12px] border px-4 text-xs font-medium transition-colors ${
                notifPerm === 'granted'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-[#03195B]/12 bg-[#EEF6FE] text-[#03195B] hover:border-[#1951FC] hover:bg-[#CBE9FD]'
              }`}
            >
              <BellRing className="h-4 w-4" strokeWidth={1.5} />
              <span>
                {notifPerm === 'granted'
                  ? 'Desktop alerts enabled'
                  : notifPerm === 'denied'
                    ? 'Desktop alerts blocked'
                    : 'Enable desktop alerts'}
              </span>
            </button>
          )}
        </div>
      </div>

      {alerts.length === 0 ? (
        <div className="rounded-[20px] border border-[#03195B]/12 bg-white p-10 text-center shadow-[0_4px_14px_rgba(15,23,42,0.04)]">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[14px] bg-[#EEF6FE] text-[#52679B]">
            <Bell className="h-5 w-5" strokeWidth={1.5} />
          </div>
          <p className="mt-3 text-sm font-semibold text-[#03195B]">
            No fare drop alerts set yet
          </p>
          <p className="mt-1 text-xs text-[#52679B]">
            Run any flight search and use Track alert in the summary panel to monitor your door-to-door total
          </p>
          <button
            type="button"
            onClick={onGoSearch}
            className="mt-4 inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[12px] bg-[#1951FC] px-5 text-xs font-medium text-white transition-colors hover:bg-[#0B2CB1]"
          >
            <Search className="h-4 w-4" strokeWidth={1.5} />
            <span>Search flights</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 min-[900px]:grid-cols-2">
          {alerts.map((alert) => {
            const isTriggered = alert.status === 'triggered'
            const isPaused = alert.status === 'paused'
            const isChecking = checkingId === alert.id
            const diffFromTarget =
              alert.last_true_total !== null
                ? Math.round(alert.last_true_total - alert.target_true_total)
                : null

            return (
              <article
                key={alert.id}
                className={`flex flex-col justify-between gap-4 rounded-[20px] border bg-white p-5 shadow-[0_4px_14px_rgba(15,23,42,0.04)] transition-colors ${
                  isTriggered ? 'border-emerald-300 ring-1 ring-emerald-200' : 'border-[#03195B]/12'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-mono text-base font-semibold text-[#03195B]">
                        {alert.route_label}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                          isTriggered
                            ? 'text-emerald-700'
                            : isPaused
                              ? 'text-[#52679B]'
                              : 'text-[#1951FC]'
                        }`}
                      >
                        <span
                          className={`h-2 w-2 rounded-full ${
                            isTriggered
                              ? 'bg-emerald-600'
                              : isPaused
                                ? 'bg-[#52679B]/50'
                                : 'bg-[#1951FC]'
                          }`}
                          aria-hidden="true"
                        />
                        <span>
                          {isTriggered ? 'Price drop hit' : isPaused ? 'Paused' : 'Monitoring'}
                        </span>
                      </span>
                    </div>
                    <div className="text-xs text-[#52679B] tabular-nums">
                      {formatDateShort(alert.request.departure_date)}
                      {alert.request.return_date
                        ? ` – ${formatDateShort(alert.request.return_date)}`
                        : ''}{' '}
                      · {alert.request.baggage_kg}kg bag · Checks every {alert.check_interval_hours}h
                    </div>
                  </div>

                  {diffFromTarget !== null && (
                    <div className="shrink-0 text-right tabular-nums">
                      <div className="text-xs text-[#52679B]">vs target</div>
                      <div
                        className={`font-mono text-sm font-bold ${
                          diffFromTarget <= 0 ? 'text-emerald-700' : 'text-[#03195B]'
                        }`}
                      >
                        {diffFromTarget <= 0
                          ? `-${formatMoney(Math.abs(diffFromTarget), alert.currency)}`
                          : `+${formatMoney(diffFromTarget, alert.currency)}`}
                      </div>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-3 rounded-[14px] border border-[#A9CDF3]/80 bg-[#EEF6FE] p-3 text-xs tabular-nums">
                  <div>
                    <div className="text-xs text-[#52679B]">Target total</div>
                    <div className="mt-1 text-sm font-bold text-[#03195B]">
                      {formatMoney(alert.target_true_total, alert.currency)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-[#52679B]">Latest live</div>
                    <div
                      className={`mt-1 text-sm font-bold ${
                        isTriggered ? 'text-emerald-700' : 'text-[#03195B]'
                      }`}
                    >
                      {alert.last_true_total !== null
                        ? formatMoney(alert.last_true_total, alert.currency)
                        : 'Pending'}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-[#52679B]">Lowest seen</div>
                    <div className="mt-1 text-sm font-bold text-[#03195B]">
                      {alert.lowest_seen_total !== null
                        ? formatMoney(alert.lowest_seen_total, alert.currency)
                        : '—'}
                    </div>
                  </div>
                </div>

                {diffFromTarget !== null && (
                  <div
                    className={`flex items-center gap-1.5 text-xs font-semibold tabular-nums ${
                      diffFromTarget <= 0 ? 'text-emerald-700' : 'text-[#52679B]'
                    }`}
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                    {diffFromTarget <= 0 ? (
                      <span>
                        Dropped {formatMoney(Math.abs(diffFromTarget), alert.currency)} below target
                        {alert.last_airline ? ` (${alert.last_airline})` : ''}
                      </span>
                    ) : (
                      <span>
                        Currently {formatMoney(diffFromTarget, alert.currency)} above target
                        {alert.last_airline ? ` (${alert.last_airline})` : ''}
                      </span>
                    )}
                  </div>
                )}

                {alert.last_error && (
                  <p className="text-xs text-[#991B1B]">{alert.last_error}</p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#A9CDF3]/60 pt-3">
                  <span className="text-xs text-[#52679B] tabular-nums">
                    {alert.last_checked_at
                      ? `Checked ${formatTimestampLocal(alert.last_checked_at)}`
                      : 'Not checked yet'}
                  </span>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isChecking}
                      onClick={() => handleCheck(alert.id)}
                      className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-full bg-[#1951FC] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#0B2CB1] disabled:opacity-60"
                    >
                      {isChecking ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
                      )}
                      <span>{isChecking ? 'Checking…' : 'Check now'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onUpdateAlert(alert.id, { status: isPaused || isTriggered ? 'active' : 'paused' })
                      }
                      className="inline-flex min-h-[44px] cursor-pointer items-center gap-1 rounded-full border border-[#A9CDF3] bg-white px-3.5 text-xs font-semibold text-[#03195B] transition-colors hover:bg-[#EEF6FE]"
                    >
                      {isPaused || isTriggered ? (
                        <>
                          <Play className="h-3.5 w-3.5 text-[#1951FC]" strokeWidth={1.75} />
                          <span>Resume</span>
                        </>
                      ) : (
                        <>
                          <Pause className="h-3.5 w-3.5 text-[#52679B]" strokeWidth={1.75} />
                          <span>Pause</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onOpenSearch(alert)}
                      className="inline-flex min-h-[44px] cursor-pointer items-center gap-1 rounded-full border border-[#A9CDF3] bg-white px-3.5 text-xs font-semibold text-[#03195B] transition-colors hover:bg-[#EEF6FE]"
                    >
                      <Search className="h-3.5 w-3.5 text-[#1951FC]" strokeWidth={1.75} />
                      <span>Run</span>
                    </button>

                    <button
                      type="button"
                      aria-label="Delete alert"
                      onClick={() => onDeleteAlert(alert.id)}
                      className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full border border-[#A9CDF3] bg-white text-[#52679B] transition-colors hover:border-[#FECACA] hover:bg-[#FEF2F2] hover:text-[#991B1B]"
                    >
                      <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                    </button>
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
