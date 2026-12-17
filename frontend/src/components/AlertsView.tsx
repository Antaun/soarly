import { useState } from 'react'
import {
  Bell,
  CheckCircle2,
  Loader2,
  Trash2,
  TrendingUp,
} from 'lucide-react'
import type { FareAlert, FareAlertUpdate } from '../types'
import { formatDateShort, formatMoney, formatTimestampLocal } from '../utils/format'

interface AlertsViewProps {
  alerts: FareAlert[]
  ephemeralManualMode?: boolean
  onCheckNow: (alertId: string) => Promise<void>
  onUpdateAlert: (alertId: string, patch: FareAlertUpdate) => Promise<void>
  onDeleteAlert: (alertId: string) => Promise<void>
  onOpenSearch: (alert: FareAlert) => void
  onGoSearch: () => void
}

export function AlertsView({
  alerts,
  ephemeralManualMode = false,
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
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-[16px] border border-[#03195B]/10 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)] sm:p-6">
        <div>
          <h1 className="hidden text-[26px] font-medium tracking-[-0.02em] text-[#03195B] min-[900px]:block min-[900px]:text-[32px]">
            Fare alerts
          </h1>
          <p className="text-xs text-[#4B5E8C] min-[900px]:mt-1">
            {ephemeralManualMode
              ? 'Manual check mode — connect PostgreSQL and Cloud Scheduler to save alerts and check automatically'
              : 'Checks prices, baggage, and transfers automatically and alerts you when they drop'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="font-mono text-xs text-[#5C6784] tabular-nums">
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
                  : 'border-[#03195B]/10 bg-[#FBF9F6] text-[#03195B] hover:border-[#03195B]/30 hover:bg-[#F3EFEA]'
              }`}
            >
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
        <div className="rounded-[16px] border border-[#03195B]/10 bg-white p-10 text-center shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[12px] bg-[#FBF9F6] text-[#5C6784]">
            <Bell className="h-5 w-5" strokeWidth={1.5} />
          </div>
          <p className="mt-3 text-sm font-medium text-[#03195B]">
            No fare drop alerts set yet
          </p>
          <p className="mt-1 text-xs text-[#4B5E8C]">
            Search for a flight and tap Track alert to watch its total price
          </p>
          <button
            type="button"
            onClick={onGoSearch}
            className="mt-4 inline-flex min-h-[44px] cursor-pointer items-center rounded-[12px] bg-[#FFA45C] px-5 text-xs font-semibold text-[#03195B] transition-colors hover:bg-[#F59347]"
          >
            Search flights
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
                className={`flex flex-col justify-between gap-4 rounded-[16px] border bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-colors ${
                  isTriggered ? 'border-emerald-300 ring-1 ring-emerald-200' : 'border-[#03195B]/10'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="break-words font-mono text-base font-semibold text-[#03195B]">
                        {alert.route_label}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                          isTriggered
                            ? 'text-emerald-700'
                            : isPaused
                              ? 'text-[#4B5E8C]'
                              : 'text-[#C2570A]'
                        }`}
                      >
                        <span
                          className={`h-2 w-2 rounded-full ${
                            isTriggered
                              ? 'bg-emerald-600'
                              : isPaused
                                ? 'bg-[#5C6784]/40'
                                : 'bg-[#FFA45C]'
                          }`}
                          aria-hidden="true"
                        />
                        <span>
                          {isTriggered ? 'Price drop hit' : isPaused ? 'Paused' : 'Monitoring'}
                        </span>
                      </span>
                    </div>
                    <div className="text-xs text-[#4B5E8C] tabular-nums">
                      {formatDateShort(alert.request.departure_date)}
                      {alert.request.return_date
                        ? ` – ${formatDateShort(alert.request.return_date)}`
                        : ''}{' '}
                      · {alert.request.baggage_kg}kg bag · Checks every {alert.check_interval_hours}h
                    </div>
                  </div>

                  {diffFromTarget !== null && (
                    <div className="shrink-0 text-right tabular-nums">
                      <div className="text-xs text-[#5C6784]">vs target</div>
                      <div
                        className={`font-mono text-sm font-semibold ${
                          diffFromTarget <= 0 ? 'text-[#16A34A]' : 'text-[#03195B]'
                        }`}
                      >
                        {diffFromTarget <= 0
                          ? `-${formatMoney(Math.abs(diffFromTarget), alert.currency)}`
                          : `+${formatMoney(diffFromTarget, alert.currency)}`}
                      </div>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-3 rounded-[12px] border border-[#03195B]/8 bg-[#FBF9F6] p-3 text-xs tabular-nums">
                  <div className="min-w-0">
                    <div className="text-xs text-[#5C6784]">Target total</div>
                    <div className="mt-1 truncate font-mono text-sm font-semibold text-[#03195B]">
                      {formatMoney(alert.target_true_total, alert.currency)}
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs text-[#5C6784]">Latest live</div>
                    <div
                      className={`mt-1 truncate font-mono text-sm font-semibold ${
                        isTriggered ? 'text-[#16A34A]' : 'text-[#03195B]'
                      }`}
                    >
                      {alert.last_true_total !== null
                        ? formatMoney(alert.last_true_total, alert.currency)
                        : 'Pending'}
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs text-[#5C6784]">Lowest seen</div>
                    <div className="mt-1 truncate font-mono text-sm font-semibold text-[#03195B]">
                      {alert.lowest_seen_total !== null
                        ? formatMoney(alert.lowest_seen_total, alert.currency)
                        : '—'}
                    </div>
                  </div>
                </div>

                {diffFromTarget !== null && (
                  <div
                    className={`flex items-center gap-2 text-xs font-medium tabular-nums ${
                      diffFromTarget <= 0 ? 'text-[#16A34A]' : 'text-[#4B5E8C]'
                    }`}
                  >
                    {diffFromTarget <= 0 ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-[#16A34A]" strokeWidth={1.5} />
                    ) : (
                      <TrendingUp className="h-4 w-4 shrink-0 text-[#5C6784]" strokeWidth={1.5} />
                    )}
                    {diffFromTarget <= 0 ? (
                      <span className="min-w-0 truncate">
                        Dropped {formatMoney(Math.abs(diffFromTarget), alert.currency)} below target
                        {alert.last_airline ? ` (${alert.last_airline})` : ''}
                      </span>
                    ) : (
                      <span className="min-w-0 truncate">
                        Currently {formatMoney(diffFromTarget, alert.currency)} above target
                        {alert.last_airline ? ` (${alert.last_airline})` : ''}
                      </span>
                    )}
                  </div>
                )}

                {alert.last_error && (
                  <p className="line-clamp-2 break-words text-xs text-[#991B1B]">{alert.last_error}</p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#03195B]/8 pt-3">
                  <span className="text-xs text-[#5C6784] tabular-nums">
                    {alert.last_checked_at
                      ? `Checked ${formatTimestampLocal(alert.last_checked_at)}`
                      : 'Not checked yet'}
                  </span>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isChecking}
                      onClick={() => handleCheck(alert.id)}
                      className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-[8px] bg-[#FFA45C] px-3.5 text-xs font-semibold text-[#03195B] transition-colors hover:bg-[#F59347] disabled:opacity-60"
                    >
                      {isChecking && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />}
                      <span>{isChecking ? 'Checking' : 'Check now'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onUpdateAlert(alert.id, { status: isPaused || isTriggered ? 'active' : 'paused' })
                      }
                      className="inline-flex min-h-[36px] cursor-pointer items-center rounded-[8px] border border-[#03195B]/10 bg-white px-3 text-xs font-medium text-[#03195B] transition-colors hover:border-[#03195B]/30 hover:bg-[#FBF9F6]"
                    >
                      {isPaused || isTriggered ? 'Resume' : 'Pause'}
                    </button>

                    <button
                      type="button"
                      onClick={() => onOpenSearch(alert)}
                      className="inline-flex min-h-[36px] cursor-pointer items-center rounded-[8px] border border-[#03195B]/10 bg-white px-3 text-xs font-medium text-[#03195B] transition-colors hover:border-[#03195B]/30 hover:bg-[#FBF9F6]"
                    >
                      Run
                    </button>

                    <button
                      type="button"
                      aria-label="Delete alert"
                      onClick={() => onDeleteAlert(alert.id)}
                      className="inline-flex min-h-[36px] min-w-[36px] cursor-pointer items-center justify-center rounded-[8px] border border-[#03195B]/10 bg-white text-[#5C6784] transition-colors hover:border-[#FECACA] hover:bg-[#FEF2F2] hover:text-[#991B1B]"
                    >
                      <Trash2 className="h-4 w-4" strokeWidth={1.5} />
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
