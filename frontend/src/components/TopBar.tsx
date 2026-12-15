import type { ReactNode } from 'react'
import { ArrowLeft, Bell, History, Luggage, Search, Settings } from 'lucide-react'
import type { AppSettings } from '../types'

export type AppPage = 'search' | 'alerts' | 'history' | 'baggage' | 'settings'

interface TopBarProps {
  mode: 'home' | 'pale'
  activePage: AppPage
  currency: string
  settings: AppSettings | null
  historyCount: number
  alertsCount: number
  triggeredAlertsCount: number
  routeBackTitle?: string | null
  onBackClick?: () => void
  onChangeCurrency: (currency: string) => void
  onNavigate: (page: AppPage) => void
  onGoHome: () => void
  summarySlot?: ReactNode
}

const CURRENCIES = ['AED', 'INR', 'USD', 'EUR', 'GBP', 'SAR']

export function TopBar({
  mode,
  activePage,
  currency,
  settings,
  historyCount,
  alertsCount,
  triggeredAlertsCount,
  routeBackTitle,
  onBackClick,
  onChangeCurrency,
  onNavigate,
  onGoHome,
  summarySlot,
}: TopBarProps) {
  const aiActive = Boolean(settings?.enable_ai_audit && settings?.gemini_api_key)

  const navItems: Array<{
    id: AppPage
    label: string
    badge?: number
    badgeAlert?: boolean
  }> = [
    { id: 'search', label: 'Flights' },
    {
      id: 'alerts',
      label: 'Alerts',
      badge: triggeredAlertsCount > 0 ? triggeredAlertsCount : alertsCount,
      badgeAlert: triggeredAlertsCount > 0,
    },
    { id: 'history', label: 'My trips', badge: historyCount },
    { id: 'baggage', label: 'Baggage' },
    { id: 'settings', label: 'Settings' },
  ]

  if (mode === 'home') {
    return (
      <header className="relative z-20 mx-auto max-w-[1312px] px-4 sm:px-8">
        <div className="flex h-16 items-center justify-between gap-4 min-[900px]:h-24">
          <div className="flex items-center gap-10">
            <button
              type="button"
              onClick={onGoHome}
              aria-label="Soarly home"
              className="inline-flex min-h-[44px] cursor-pointer items-center"
            >
              <img
                src="/icons/soarly-wordmark-on-dark.svg"
                alt="Soarly"
                className="h-8 w-auto min-[900px]:h-9"
              />
            </button>

            <nav aria-label="Primary" className="hidden items-center gap-7 min-[900px]:flex">
              {navItems.map((item) => {
                const active = activePage === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onNavigate(item.id)}
                    aria-current={active ? 'page' : undefined}
                    className={`inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 text-[17px] transition-opacity ${
                      active ? 'font-medium text-white' : 'text-[#CBE9FD] hover:text-white'
                    }`}
                  >
                    <span>{item.label}</span>
                    {item.badge !== undefined && item.badge > 0 && (
                      <span
                        className={`rounded-full px-2 py-0.5 font-mono text-xs tabular-nums ${
                          item.badgeAlert
                            ? 'bg-emerald-400 text-[#020F3A]'
                            : 'bg-white/15 text-[#CBE9FD]'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                )
              })}
            </nav>
          </div>

          <div className="flex items-center gap-3">
            {aiActive && (
              <span className="hidden items-center gap-2 text-xs font-medium text-[#CBE9FD] min-[1100px]:inline-flex">
                <span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />
                Gemini 3.8 Flash
              </span>
            )}

            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="min-h-[44px] cursor-pointer text-sm font-medium text-[#CBE9FD] hover:text-white min-[900px]:hidden"
            >
              My trips
            </button>

            <label className="hidden min-h-[44px] cursor-pointer items-center rounded-full border border-[#CBE9FD]/55 px-4 text-sm font-medium text-white transition-colors hover:border-white min-[900px]:inline-flex">
              <span className="sr-only">Display currency</span>
              <select
                aria-label="Global currency"
                value={currency}
                onChange={(e) => onChangeCurrency(e.target.value)}
                className="cursor-pointer bg-transparent font-mono font-medium text-white tabular-nums focus:outline-none [&>option]:text-[#03195B]"
              >
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
      </header>
    )
  }

  // Pale booking/utility header (#EEF6FE, navy text, mist bottom border)
  return (
    <header className="border-b border-[#CBE9FD] bg-[#EEF6FE] text-[#03195B]">
      <div className="mx-auto max-w-[1312px] px-4 sm:px-8">
        {/* Desktop (>= 900px) Pale Header Row */}
        <div className="hidden h-20 items-center justify-between gap-4 min-[900px]:flex">
          <div className="flex items-center gap-10">
            <button
              type="button"
              onClick={onGoHome}
              aria-label="Soarly home"
              className="inline-flex min-h-[44px] cursor-pointer items-center"
            >
              <img
                src="/icons/soarly-wordmark-on-light.svg"
                alt="Soarly"
                className="h-8 w-auto min-[900px]:h-9"
              />
            </button>

            <nav aria-label="Primary" className="flex items-center gap-7">
              {navItems.map((item) => {
                const active = activePage === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onNavigate(item.id)}
                    aria-current={active ? 'page' : undefined}
                    className={`inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 text-[17px] transition-colors ${
                      active
                        ? 'font-semibold text-[#1951FC]'
                        : 'text-[#52679B] hover:text-[#03195B]'
                    }`}
                  >
                    <span>{item.label}</span>
                    {item.badge !== undefined && item.badge > 0 && (
                      <span
                        className={`rounded-full px-2 py-0.5 font-mono text-xs tabular-nums ${
                          item.badgeAlert
                            ? 'bg-emerald-600 text-white'
                            : 'bg-white text-[#52679B]'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                )
              })}
            </nav>
          </div>

          <div className="flex items-center gap-3">
            {aiActive && (
              <span className="hidden items-center gap-2 text-xs font-medium text-[#52679B] min-[1100px]:inline-flex">
                <span className="h-2 w-2 rounded-full bg-emerald-600" aria-hidden="true" />
                Gemini 3.8 Flash
              </span>
            )}

            <label className="inline-flex min-h-[44px] cursor-pointer items-center rounded-full border border-[#A9CDF3] bg-white px-4 text-sm font-medium text-[#03195B] transition-colors hover:border-[#3781FC]">
              <span className="sr-only">Display currency</span>
              <select
                aria-label="Global currency"
                value={currency}
                onChange={(e) => onChangeCurrency(e.target.value)}
                className="cursor-pointer bg-transparent font-mono font-medium text-[#03195B] tabular-nums focus:outline-none"
              >
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {/* Phone (< 900px) Pale Back-Arrow Header */}
        <div className="flex min-h-[60px] items-center justify-between gap-3 py-2 min-[900px]:hidden">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={onBackClick ?? onGoHome}
              aria-label="Back"
              className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#03195B] hover:bg-white/70"
            >
              <ArrowLeft className="h-5 w-5" strokeWidth={1.75} />
            </button>
            <div className="min-w-0">
              <div className="truncate text-lg font-bold text-[#03195B]">
                {routeBackTitle ||
                  (activePage === 'alerts'
                    ? 'Alerts'
                    : activePage === 'history'
                      ? 'My trips'
                      : activePage === 'baggage'
                        ? 'Baggage rules'
                        : activePage === 'settings'
                          ? 'Settings'
                          : 'Soarly')}
              </div>
            </div>
          </div>

          <label className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center rounded-full border border-[#A9CDF3] bg-white px-3 text-xs font-medium text-[#03195B]">
            <span className="sr-only">Mobile currency</span>
            <select
              aria-label="Mobile display currency"
              value={currency}
              onChange={(e) => onChangeCurrency(e.target.value)}
              className="cursor-pointer bg-transparent font-mono font-medium tabular-nums focus:outline-none"
            >
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
        </div>

        {summarySlot && <div className="pb-4">{summarySlot}</div>}
      </div>
    </header>
  )
}

export function MobileBottomTabBar({
  activePage,
  alertsBadge,
  onNavigate,
}: {
  activePage: AppPage
  alertsBadge: number
  onNavigate: (page: AppPage) => void
}) {
  const items: Array<{ id: AppPage; label: string; icon: typeof Search; badge?: number }> = [
    { id: 'search', label: 'Flights', icon: Search },
    { id: 'history', label: 'Trips', icon: History },
    { id: 'alerts', label: 'Alerts', icon: Bell, badge: alertsBadge },
    { id: 'baggage', label: 'Baggage', icon: Luggage },
    { id: 'settings', label: 'Settings', icon: Settings },
  ]

  return (
    <nav
      aria-label="Mobile bottom navigation"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-[#CBE9FD] bg-white pb-[env(safe-area-inset-bottom)] min-[900px]:hidden"
    >
      <div className="grid grid-cols-5">
        {items.map((item) => {
          const Icon = item.icon
          const active = activePage === item.id
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex min-h-[56px] cursor-pointer flex-col items-center justify-center gap-0.5 text-xs font-medium ${
                active ? 'text-[#1951FC]' : 'text-[#52679B]'
              }`}
            >
              <Icon className="h-4 w-4" strokeWidth={1.75} />
              <span>{item.label}</span>
              {item.badge !== undefined && item.badge > 0 && (
                <span className="absolute top-1.5 right-3 rounded-full bg-emerald-600 px-1.5 font-mono text-[10px] font-semibold text-white tabular-nums">
                  {item.badge}
                </span>
              )}
            </button>
          )
        })}
      </div>
    </nav>
  )
}
