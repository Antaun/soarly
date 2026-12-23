import type { ReactNode } from 'react'
import { ArrowLeft, Bell, History, Luggage, Mic, Search, Settings } from 'lucide-react'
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
  onOpenVoice?: () => void
  summarySlot?: ReactNode
}

const CURRENCIES = ['AED', 'INR', 'USD', 'EUR', 'GBP', 'SAR']

export function TopBar({
  mode,
  activePage,
  currency,
  settings,
  alertsCount,
  triggeredAlertsCount,
  routeBackTitle,
  onBackClick,
  onChangeCurrency,
  onNavigate,
  onGoHome,
  onOpenVoice,
  summarySlot,
}: TopBarProps) {
  const aiActive = Boolean(
    settings?.enable_ai_audit && (settings?.gemini_key_configured || settings?.gemini_api_key),
  )

  const navItems: Array<{
    id: AppPage
    label: string
    badge?: number
    badgeAlert?: boolean
  }> = [
    { id: 'search', label: 'Flights' },
    { id: 'history', label: 'My trips' },
    {
      id: 'alerts',
      label: 'Alerts',
      badge: triggeredAlertsCount > 0 ? triggeredAlertsCount : alertsCount,
      badgeAlert: triggeredAlertsCount > 0,
    },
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

          <div className="flex items-center gap-2.5 sm:gap-3">
            {aiActive && (
              <span className="hidden items-center gap-2 text-xs font-medium text-[#CBE9FD] min-[1100px]:inline-flex">
                <span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />
                AI summaries
              </span>
            )}

            {onOpenVoice && (
              <button
                type="button"
                onClick={onOpenVoice}
                aria-label="Ask Soarly with voice or chat"
                className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-full border border-[#CBE9FD]/45 bg-white/10 px-3.5 text-xs font-medium text-white transition-colors hover:border-white hover:bg-white/15 min-[900px]:min-h-[44px] min-[900px]:px-4 min-[900px]:text-sm"
              >
                <Mic className="h-4 w-4 text-[#FFA45C]" strokeWidth={1.5} />
                <span>Ask</span>
              </button>
            )}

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

  // Clean neutral app header (white surface, quiet navy hairline, #03195B ink, #FFA45C active indicator)
  return (
    <header className="border-b border-[#03195B]/10 bg-white text-[#03195B]">
      <div className="mx-auto max-w-[1312px] px-4 sm:px-8">
        {/* Desktop (>= 900px) App Header Row */}
        <div className="hidden h-16 items-center justify-between gap-4 min-[900px]:flex">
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
                className="h-8 w-auto"
              />
            </button>

            <nav aria-label="Primary" className="flex items-center gap-6">
              {navItems.map((item) => {
                const active = activePage === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onNavigate(item.id)}
                    aria-current={active ? 'page' : undefined}
                    className={`relative inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 text-sm transition-colors ${
                      active
                        ? 'font-medium text-[#03195B]'
                        : 'text-[#5C6784] hover:text-[#03195B]'
                    }`}
                  >
                    <span>{item.label}</span>
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-0 -bottom-[14px] h-[2px] rounded-full bg-[#FFA45C]"
                      />
                    )}
                    {item.badge !== undefined && item.badge > 0 && (
                      <span
                        className={`rounded-[8px] px-1.5 py-0.5 font-mono text-xs tabular-nums ${
                          item.badgeAlert
                            ? 'bg-[#16A34A] text-white'
                            : 'bg-[#F3EFEA] text-[#4B5E8C]'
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

          <div className="flex items-center gap-2.5">
            {aiActive && (
              <span className="hidden items-center gap-2 text-xs font-medium text-[#5C6784] min-[1100px]:inline-flex">
                <span className="h-2 w-2 rounded-full bg-[#16A34A]" aria-hidden="true" />
                AI summaries
              </span>
            )}

            {onOpenVoice && (
              <button
                type="button"
                onClick={onOpenVoice}
                aria-label="Ask Soarly with voice or chat"
                className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-[8px] border border-[#03195B]/12 bg-[#FBF9F6] px-3 text-xs font-medium text-[#03195B] transition-colors hover:border-[#FFA45C] hover:bg-[#FFF6EE]"
              >
                <Mic className="h-4 w-4 text-[#C2570A]" strokeWidth={1.5} />
                <span>Ask</span>
              </button>
            )}

            <label className="inline-flex min-h-[36px] cursor-pointer items-center rounded-[8px] border border-[#03195B]/10 bg-[#FBF9F6] px-3 text-xs font-medium text-[#03195B] transition-colors hover:border-[#03195B]/30">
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

        {/* Phone (< 900px) Back-Arrow Header */}
        <div className="flex min-h-[56px] items-center justify-between gap-3 py-2 min-[900px]:hidden">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={onBackClick ?? onGoHome}
              aria-label="Back"
              className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-[8px] text-[#03195B] hover:bg-[#F3EFEA]"
            >
              <ArrowLeft className="h-5 w-5" strokeWidth={1.5} />
            </button>
            <div className="min-w-0">
              <div className="truncate text-base font-medium text-[#03195B]">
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

          <div className="flex shrink-0 items-center gap-2">
            {onOpenVoice && (
              <button
                type="button"
                onClick={onOpenVoice}
                aria-label="Ask Soarly with voice or chat"
                className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[8px] border border-[#03195B]/10 bg-[#FBF9F6] text-[#03195B] transition-colors hover:border-[#FFA45C] hover:bg-[#FFF6EE]"
              >
                <Mic className="h-4 w-4 text-[#C2570A]" strokeWidth={1.5} />
              </button>
            )}

            <button
              type="button"
              aria-label={`Currency ${currency} — tap to switch`}
              onClick={() => {
                const idx = CURRENCIES.indexOf(currency as (typeof CURRENCIES)[number])
                const next = CURRENCIES[(idx + 1) % CURRENCIES.length]
                onChangeCurrency(next)
              }}
              className="inline-flex h-9 shrink-0 cursor-pointer items-center justify-center rounded-[8px] border border-[#03195B]/10 bg-[#FBF9F6] px-3 font-mono text-xs font-medium text-[#03195B] tabular-nums transition-colors hover:border-[#03195B]/30"
            >
              {currency}
            </button>
          </div>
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
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 px-3 pb-[max(12px,env(safe-area-inset-bottom))] min-[900px]:hidden">
      <nav
        aria-label="Mobile bottom navigation"
        className="pointer-events-auto mx-auto flex h-14 max-w-[440px] items-center justify-between gap-1 rounded-full bg-white/90 p-1 shadow-[0_10px_28px_rgba(3,25,91,0.11),0_2px_6px_rgba(3,25,91,0.05)] ring-1 ring-[#03195B]/8 backdrop-blur-xl"
      >
        {items.map((item) => {
          const Icon = item.icon
          const active = activePage === item.id
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              aria-label={item.label}
              aria-current={active ? 'page' : undefined}
              className={`relative inline-flex h-12 min-w-[44px] cursor-pointer items-center justify-center rounded-full transition-[background-color,color,padding,gap,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.94] motion-reduce:transition-none ${
                active
                  ? 'gap-2 bg-[#03195B] px-4 text-white'
                  : 'gap-0 px-3 text-[#5C6784] hover:text-[#03195B]'
              }`}
            >
              <span className="relative inline-flex shrink-0 items-center justify-center">
                <Icon
                  className={`h-5 w-5 ${active ? 'text-[#FFA45C]' : 'text-current'}`}
                  strokeWidth={1.75}
                />
                {item.badge !== undefined && item.badge > 0 && (
                  <>
                    <span
                      aria-hidden="true"
                      className={`absolute -top-0.5 -right-1 h-2 w-2 rounded-full bg-[#16A34A] ring-2 ${
                        active ? 'ring-[#03195B]' : 'ring-white'
                      }`}
                    />
                    <span className="sr-only">{item.badge} triggered alerts</span>
                  </>
                )}
              </span>
              <span
                className={`overflow-hidden whitespace-nowrap text-xs font-semibold leading-none transition-[max-width,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                  active ? 'max-w-[76px] opacity-100' : 'max-w-0 opacity-0'
                }`}
              >
                {item.label}
              </span>
            </button>
          )
        })}
      </nav>
    </div>
  )
}
