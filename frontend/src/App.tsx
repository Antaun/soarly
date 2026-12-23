import { Suspense, lazy, useEffect, useRef, useState } from 'react'
import { AlertTriangle, Bell, Edit3, Mic, X } from 'lucide-react'
import {
  checkAlertNow,
  createAlert,
  deleteAlertItem,
  deleteHistoryItem,
  fetchAlerts,
  fetchAuthStatus,
  fetchHistory,
  fetchSettings,
  streamFlightSearch,
  unlockWithPasscode,
  updateAlert,
} from './api'
import { AircraftWindow } from './components/AircraftWindow'
import { AlertsView } from './components/AlertsView'
import { BaggageView } from './components/BaggageView'
import { ComparisonTable } from './components/ComparisonTable'
import { HistoryView } from './components/HistoryView'
import { HomeFlightStory } from './components/HomeFlightStory'
import { OptimizationAngles } from './components/OptimizationAngles'
import { SearchBar } from './components/SearchBar'
import { SearchProgress } from './components/SearchProgress'
import { SettingsView } from './components/SettingsView'
import { type AppPage, MobileBottomTabBar, TopBar } from './components/TopBar'
import { MobileTripSummaryBar, TripSummaryPanel } from './components/TripSummaryPanel'

const VoiceAssistant = lazy(() =>
  import('./components/VoiceAssistant').then((m) => ({ default: m.VoiceAssistant })),
)
import type {
  AppSettings,
  FareAlert,
  ProgressStep,
  SearchHistoryEntry,
  SearchRequest,
  SearchResponse,
} from './types'
import { addDaysISO, formatMoney, todayLocalISO } from './utils/format'
import {
  loadDeviceDefaults,
  loadDeviceHistory,
  mergeHistoryLists,
  saveDeviceDefaults,
  saveDeviceHistory,
} from './utils/deviceStore'

function parsePageFromHash(): AppPage {
  if (typeof window === 'undefined') return 'search'
  const raw = window.location.hash.replace(/^#\/?/, '').trim().toLowerCase()
  if (raw === 'alerts' || raw === 'history' || raw === 'baggage' || raw === 'settings') return raw
  return 'search'
}

function buildInitialRequest(settings?: AppSettings | null): SearchRequest {
  const today = todayLocalISO()
  return {
    trip_type: 'round-trip',
    origin: settings?.defaults.origin ?? 'SHJ',
    destination: '',
    departure_date: addDaysISO(today, 21),
    return_date: addDaysISO(today, 28),
    adults: 1,
    cabin: settings?.defaults.cabin ?? 'economy',
    currency: settings?.defaults.currency ?? 'AED',
    baggage_kg: settings?.defaults.baggage_kg ?? 20,
    include_layovers: settings?.defaults.include_layovers ?? false,
    scan_date_shifts: true,
    scan_nearby_airports: true,
    nearby_origins: null,
    scan_split_oneways: true,
    airlines: [],
    use_ai_audit: null,
  }
}

export default function App() {
  const [activePage, setActivePage] = useState<AppPage>(() => parsePageFromHash())
  const [authState, setAuthState] = useState<'checking' | 'locked' | 'unlocked'>('unlocked')
  const [ephemeralManualAlerts, setEphemeralManualAlerts] = useState(false)
  const [passcodeInput, setPasscodeInput] = useState('')
  const [passcodeError, setPasscodeError] = useState<string | null>(null)
  const [unlocking, setUnlocking] = useState(false)
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [history, setHistory] = useState<SearchHistoryEntry[]>(() => loadDeviceHistory())
  const [alerts, setAlerts] = useState<FareAlert[]>([])
  const [dismissedAlertBanner, setDismissedAlertBanner] = useState(false)
  const [request, setRequest] = useState<SearchRequest>(() => {
    const initial = buildInitialRequest(null)
    const dev = loadDeviceDefaults()
    if (!dev) return initial
    return {
      ...initial,
      origin: dev.origin ?? initial.origin,
      currency: dev.currency ?? initial.currency,
      cabin: dev.cabin ?? initial.cabin,
      baggage_kg: dev.baggage_kg ?? initial.baggage_kg,
      include_layovers: dev.include_layovers ?? initial.include_layovers,
    }
  })
  const [loading, setLoading] = useState(false)
  const [progressSteps, setProgressSteps] = useState<ProgressStep[]>([])
  const [result, setResult] = useState<SearchResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [validationError, setValidationError] = useState<string | null>(null)
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null)
  const [showInlineEdit, setShowInlineEdit] = useState(false)
  const [voiceOpen, setVoiceOpen] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const knownTriggeredIdsRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    function handleHashChange() {
      setActivePage(parsePageFromHash())
    }
    window.addEventListener('hashchange', handleHashChange)
    return () => window.removeEventListener('hashchange', handleHashChange)
  }, [])

  function navigate(page: AppPage) {
    setActivePage(page)
    const targetHash = `#${page}`
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash
    }
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
  }

  function handleGoHome() {
    abortRef.current?.abort()
    setLoading(false)
    setResult(null)
    setError(null)
    setValidationError(null)
    setSelectedOptionId(null)
    setShowInlineEdit(false)
    navigate('search')
  }

  function loadInitialAppData() {
    Promise.all([fetchSettings(), fetchHistory(), fetchAlerts()])
      .then(([s, h, al]) => {
        const localDefaults = loadDeviceDefaults()
        const mergedSettings: AppSettings = localDefaults
          ? { ...s, defaults: { ...s.defaults, ...localDefaults } }
          : s
        const mergedHistory = mergeHistoryLists(loadDeviceHistory(), h)
        setSettings(mergedSettings)
        setHistory(mergedHistory)
        saveDeviceHistory(mergedHistory)
        setAlerts(al)
        al.filter((a) => a.status === 'triggered').forEach((a) =>
          knownTriggeredIdsRef.current.add(a.id),
        )
        setRequest((prev) => ({
          ...prev,
          origin: mergedSettings.defaults.origin,
          currency: mergedSettings.defaults.currency,
          cabin: mergedSettings.defaults.cabin,
          baggage_kg: mergedSettings.defaults.baggage_kg,
          include_layovers: mergedSettings.defaults.include_layovers,
        }))
      })
      .catch(() => {
        // backend unavailable warning handled on search
      })
  }

  useEffect(() => {
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((h) => {
        if (h && h.storage_backend === 'json' && h.inprocess_scheduler === false) {
          setEphemeralManualAlerts(true)
        }
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    fetchAuthStatus()
      .then((status) => {
        if (status.required && !status.unlocked) {
          setAuthState('locked')
        } else {
          setAuthState('unlocked')
          loadInitialAppData()
        }
      })
      .catch(() => {
        setAuthState('unlocked')
        loadInitialAppData()
      })
  }, [])

  async function handleUnlockSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!passcodeInput.trim()) return
    setUnlocking(true)
    setPasscodeError(null)
    try {
      await unlockWithPasscode(passcodeInput.trim())
      setPasscodeInput('')
      setAuthState('unlocked')
      loadInitialAppData()
    } catch (err) {
      setPasscodeError(err instanceof Error ? err.message : 'Incorrect passcode')
    } finally {
      setUnlocking(false)
    }
  }

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return
      fetchAlerts()
        .then((next) => {
          setAlerts(next)
          for (const a of next) {
            if (a.status === 'triggered' && !knownTriggeredIdsRef.current.has(a.id)) {
              knownTriggeredIdsRef.current.add(a.id)
              setDismissedAlertBanner(false)
              if (
                typeof window !== 'undefined' &&
                'Notification' in window &&
                Notification.permission === 'granted'
              ) {
                new Notification(`Soarly Price Drop: ${a.route_label}`, {
                  body: `Live true total reached ${formatMoney(a.last_true_total, a.currency)} (target ${formatMoney(a.target_true_total, a.currency)}).`,
                })
              }
            }
          }
        })
        .catch(() => {})
    }, 60_000)
    return () => window.clearInterval(timer)
  }, [])

  function validateBrief(req: SearchRequest): string | null {
    if (req.trip_type === 'multi-city') {
      const legs = req.legs ?? []
      if (legs.length < 2 || legs.length > 5) {
        return 'Multi-city trips need 2 to 5 flights'
      }
      for (let i = 0; i < legs.length; i += 1) {
        const leg = legs[i]
        const o = leg.origin.trim().toUpperCase()
        const d = leg.destination.trim().toUpperCase()
        if (o.length !== 3 || d.length !== 3) {
          return `Flight ${i + 1} needs 3-letter origin and destination codes`
        }
        if (o === d) {
          return `Flight ${i + 1} origin and destination cannot be the same (${o})`
        }
        if (!leg.departure_date) {
          return `Flight ${i + 1} needs a departure date`
        }
        if (i > 0 && leg.departure_date < legs[i - 1].departure_date) {
          return `Flight ${i + 1} date cannot be earlier than Flight ${i}`
        }
      }
      return null
    }

    const missing: string[] = []
    if (!req.origin || req.origin.trim().length !== 3) missing.push('departure airport (e.g. SHJ)')
    if (!req.destination || req.destination.trim().length !== 3) missing.push('destination airport (e.g. COK)')
    if (!req.departure_date) missing.push('departure date')
    if (req.trip_type === 'round-trip' && !req.return_date) missing.push('return date')
    if (missing.length > 0) {
      return `Add ${missing.join(', ')}`
    }
    if (req.origin.trim().toUpperCase() === req.destination.trim().toUpperCase()) {
      return 'Origin and destination airports must be different'
    }
    if (req.trip_type === 'round-trip' && req.return_date && req.return_date < req.departure_date) {
      return 'Return date cannot be earlier than departure date'
    }
    return null
  }

  function scrollPageToTop() {
    if (typeof window === 'undefined') return
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur()
    }
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
    document.documentElement.scrollTop = 0
    document.body.scrollTop = 0
  }

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      scrollPageToTop()
    })
    return () => window.cancelAnimationFrame(raf)
  }, [activePage, loading, result?.search_id])

  async function executeSearch(overrideReq?: SearchRequest): Promise<SearchResponse | null> {
    const activeReq = overrideReq ?? request
    const valErr = validateBrief(activeReq)
    if (valErr) {
      setValidationError(valErr)
      return null
    }
    setValidationError(null)
    setError(null)
    setLoading(true)
    setProgressSteps([])
    setSelectedOptionId(null)
    setShowInlineEdit(false)
    scrollPageToTop()

    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    try {
      const data = await streamFlightSearch(
        activeReq,
        (step) => {
          setProgressSteps((prev) => [...prev, step])
        },
        controller.signal,
      )
      setResult(data)
      fetchHistory()
        .then((serverHist) => {
          const merged = mergeHistoryLists(loadDeviceHistory(), serverHist)
          setHistory(merged)
          saveDeviceHistory(merged)
        })
        .catch(() => {})
      return data
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setError(err instanceof Error ? err.message : 'Live flight search failed')
      }
      return null
    } finally {
      setLoading(false)
    }
  }

  function handleLoadHistory(entry: SearchHistoryEntry) {
    const nextReq: SearchRequest = {
      ...request,
      trip_type: entry.trip_type,
      origin: entry.origin,
      destination: entry.destination,
      departure_date: entry.departure_date,
      return_date: entry.return_date,
      currency: entry.currency,
      adults: entry.adults,
    }
    setRequest(nextReq)
    navigate('search')
    executeSearch(nextReq)
  }

  function handleSettingsSaved(saved: AppSettings) {
    setSettings(saved)
    saveDeviceDefaults(saved.defaults)
    setRequest((prev) => ({
      ...prev,
      origin: saved.defaults.origin,
      currency: saved.defaults.currency,
      cabin: saved.defaults.cabin,
      baggage_kg: saved.defaults.baggage_kg,
      include_layovers: saved.defaults.include_layovers,
    }))
  }

  const triggeredAlerts = alerts.filter((a) => a.status === 'triggered')

  async function handleCreateAlertFromResult(targetTotal: number, intervalHours: number) {
    if (!result) return
    const created = await createAlert({
      request: result.request,
      target_true_total: targetTotal,
      check_interval_hours: intervalHours,
    })
    setAlerts((prev) => [created, ...prev])
  }

  const isHomeMode = activePage === 'search' && !result && !loading

  const routeOrigin =
    request.trip_type === 'multi-city' && request.legs?.length
      ? request.legs[0].origin
      : request.origin
  const routeDestination =
    request.trip_type === 'multi-city' && request.legs?.length
      ? request.legs[request.legs.length - 1].destination
      : request.destination

  const routeBackTitle =
    activePage === 'search'
      ? request.trip_type === 'multi-city'
        ? 'Multi-city trip'
        : `${routeOrigin || 'Origin'} → ${routeDestination || 'Destination'}`
      : activePage === 'alerts'
        ? 'Alerts'
        : activePage === 'history'
          ? 'Trips'
          : activePage === 'baggage'
            ? 'Baggage'
            : 'Settings'

  const summaryBarNode =
    activePage === 'search' && (result || loading) ? (
      <div>
        <div className="flex items-center justify-between gap-2.5 rounded-[20px] border border-[#03195B]/12 bg-white px-3.5 py-2.5 shadow-[0_4px_14px_rgba(15,23,42,0.04)] min-[900px]:px-4 min-[900px]:py-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-[#03195B]">
              <span className="hidden font-mono font-medium min-[900px]:inline">
                {request.trip_type === 'multi-city' && request.legs?.length
                  ? request.legs.map((l) => l.origin).concat(request.legs[request.legs.length - 1].destination).join(' → ')
                  : `${routeOrigin || '---'} → ${routeDestination || '---'}`}
              </span>
              <span className="hidden h-3.5 w-px bg-[#03195B]/15 min-[900px]:inline-block" aria-hidden="true" />
              <span className="truncate text-xs font-medium text-[#03195B] min-[900px]:text-[#4B5E8C]">
                {request.departure_date}
                {request.trip_type === 'round-trip' && request.return_date ? ` – ${request.return_date}` : ''}
              </span>
              <span className="hidden h-3.5 w-px bg-[#03195B]/15 min-[900px]:inline-block" aria-hidden="true" />
              <span className="truncate text-xs text-[#4B5E8C]">
                {request.adults} adult{request.adults === 1 ? '' : 's'} · {request.baggage_kg}kg · {request.currency}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowInlineEdit((prev) => !prev)}
            className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-1.5 rounded-[12px] border border-[#03195B]/12 bg-[#FBF9F6] px-3.5 py-1.5 text-xs font-medium text-[#03195B] transition-colors hover:bg-[#F3EFEA] min-[900px]:min-h-[44px] min-[900px]:px-4"
          >
            {showInlineEdit ? (
              <>
                <X className="h-4 w-4" strokeWidth={1.5} />
                Close
              </>
            ) : (
              <>
                <Edit3 className="h-4 w-4 text-[#C2570A]" strokeWidth={1.5} />
                Update
              </>
            )}
          </button>
        </div>

        <div
          className={`soarly-drawer ${showInlineEdit ? 'is-open' : 'pointer-events-none'}`}
          aria-hidden={!showInlineEdit}
        >
          <div className="soarly-drawer-inner">
            <div className="pt-3">
              <SearchBar
                request={request}
                settings={settings}
                loading={loading}
                variant="inline-edit"
                validationError={validationError}
                onChange={(next) => {
                  setValidationError(null)
                  setRequest(next)
                }}
                onSubmit={() => executeSearch()}
              />
            </div>
          </div>
        </div>
      </div>
    ) : null

  if (authState === 'locked') {
    return (
      <div className="soar-home-page-gradient flex min-h-screen items-center justify-center px-4 py-12 text-[#03195B]">
        <form
          onSubmit={handleUnlockSubmit}
          className="w-full max-w-sm space-y-5 rounded-[20px] bg-white p-7 shadow-[0_18px_50px_rgba(2,15,58,0.18)]"
        >
          <div className="space-y-2 text-center">
            <img
              src="/icons/icon-192.png"
              alt="Soarly"
              className="mx-auto h-14 w-14 rounded-[12px] shadow-sm"
            />
            <img
              src="/icons/soarly-wordmark-on-light.svg"
              alt="Soarly"
              className="mx-auto h-7 w-auto"
            />
            <p className="text-xs text-[#4B5E8C]">
              Enter your family passcode to access live flight search
            </p>
          </div>

          <div>
            <label htmlFor="family-passcode" className="mb-1.5 block text-xs font-medium text-[#4B5E8C]">
              Family passcode
            </label>
            <input
              id="family-passcode"
              type="password"
              autoFocus
              value={passcodeInput}
              onChange={(e) => {
                setPasscodeError(null)
                setPasscodeInput(e.target.value)
              }}
              placeholder="Enter passcode"
              className="min-h-[44px] w-full rounded-[12px] border border-[#03195B]/12 bg-[#FBF9F6] px-3.5 text-sm text-[#03195B] focus:border-[#03195B] focus:outline-none"
            />
          </div>

          {passcodeError && (
            <p role="alert" className="text-xs font-medium text-[#991B1B]">
              {passcodeError}
            </p>
          )}

          <button
            type="submit"
            disabled={unlocking || !passcodeInput.trim()}
            className="soar-apricot-btn inline-flex min-h-[48px] w-full cursor-pointer items-center justify-center rounded-[12px] px-5 text-sm font-semibold text-[#03195B] disabled:opacity-50"
          >
            {unlocking ? 'Unlocking' : 'Unlock Soarly'}
          </button>
        </form>
      </div>
    )
  }

  return (
    <div
      className={`min-h-screen text-[#03195B] ${
        isHomeMode ? '' : 'bg-[#FBF9F6] pb-24 min-[900px]:pb-16'
      }`}
    >
      {isHomeMode ? (
        <HomeFlightStory
          history={history}
          settings={settings}
          onApplyPreset={(origin, destination, dep, ret) => {
            const nextReq: SearchRequest = {
              ...request,
              trip_type: 'round-trip',
              origin,
              destination,
              departure_date: dep,
              return_date: ret,
            }
            setRequest(nextReq)
            setValidationError(null)
          }}
          onLoadHistory={handleLoadHistory}
          onScrollToSearch={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          hero={
            <>
              <TopBar
                mode="home"
                activePage={activePage}
                currency={request.currency}
                settings={settings}
                historyCount={history.length}
                alertsCount={alerts.length}
                triggeredAlertsCount={triggeredAlerts.length}
                onChangeCurrency={(currency) => setRequest((prev) => ({ ...prev, currency }))}
                onNavigate={(page) => {
                  setShowInlineEdit(false)
                  navigate(page)
                }}
                onGoHome={handleGoHome}
              />

              <div className="mx-auto max-w-[1312px] px-4 pt-2 sm:px-6 min-[900px]:pt-6">
                {triggeredAlerts.length > 0 && !dismissedAlertBanner && (
                  <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-[20px] border border-[#03195B]/12 bg-white/95 px-4 py-2.5 text-xs text-[#03195B] shadow-sm">
                    <div className="flex items-center gap-2 font-medium">
                      <Bell className="h-4 w-4 text-[#C2570A]" strokeWidth={1.5} />
                      <span>
                        {triggeredAlerts.length} fare alert{triggeredAlerts.length === 1 ? '' : 's'} hit target:{' '}
                        <strong className="font-mono font-semibold">{triggeredAlerts[0].route_label}</strong>{' '}
                        {triggeredAlerts[0].last_true_total !== null
                          ? `at ${formatMoney(triggeredAlerts[0].last_true_total, triggeredAlerts[0].currency)}`
                          : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => navigate('alerts')}
                        className="min-h-[36px] cursor-pointer rounded-full bg-[#FFA45C] px-3.5 py-1 font-semibold text-[#03195B] hover:bg-[#F59347]"
                      >
                        View alerts
                      </button>
                      <button
                        type="button"
                        onClick={() => setDismissedAlertBanner(true)}
                        className="min-h-[36px] cursor-pointer rounded-full px-2.5 py-1 font-medium text-[#4B5E8C] hover:bg-[#FBF9F6]"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                )}

                {error && (
                  <div
                    role="alert"
                    className="mb-5 flex items-start gap-2.5 rounded-[20px] border border-[#FECACA] bg-[#FEF2F2] p-4 text-xs text-[#991B1B] shadow-sm"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
                    <div>
                      <div className="font-semibold">Live flight search error</div>
                      <p className="mt-0.5">{error}</p>
                    </div>
                  </div>
                )}

                {/* Phone Hero (< 900px) */}
                <div className="space-y-3.5 min-[900px]:hidden">
                  <div className="px-2 pt-2 text-center">
                    <h1 className="text-[26px] font-semibold leading-[1.08] tracking-[-0.025em] text-white">
                      Up and away,
                      <br />
                      minus the hassle
                    </h1>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#CBE9FD]">
                      Live flights ranked by total cost — baggage rules &amp; transfers flagged
                    </p>
                  </div>
                  <SearchBar
                    request={request}
                    settings={settings}
                    loading={loading}
                    variant="home"
                    validationError={validationError}
                    onChange={(next) => {
                      setValidationError(null)
                      setRequest(next)
                    }}
                    onSubmit={() => executeSearch()}
                  />
                </div>

                {/* Desktop Hero (>= 900px) */}
                <div className="hidden min-[900px]:grid min-[900px]:grid-cols-12 min-[900px]:items-center min-[900px]:gap-14">
                  <div className="min-[900px]:col-span-7">
                    <h1 className="text-[clamp(44px,4.8vw,72px)] font-semibold leading-[1.03] tracking-[-0.025em] text-white">
                      Up and away,
                      <br />
                      minus the hassle
                    </h1>
                    <p className="mt-4 max-w-lg text-base leading-relaxed text-[#CBE9FD]">
                      Live flights ranked by total cost — baggage rules, airport transfers, and price insights flagged
                    </p>
                    <div className="mt-8">
                      <SearchBar
                        request={request}
                        settings={settings}
                        loading={loading}
                        variant="home"
                        validationError={validationError}
                        onChange={(next) => {
                          setValidationError(null)
                          setRequest(next)
                        }}
                        onSubmit={() => executeSearch()}
                      />
                    </div>
                  </div>

                  <div className="min-[900px]:col-span-5 flex justify-end">
                    <AircraftWindow />
                  </div>
                </div>
              </div>
            </>
          }
        />
      ) : (
        <>
          <TopBar
            mode="pale"
            activePage={activePage}
            currency={request.currency}
            settings={settings}
            historyCount={history.length}
            alertsCount={alerts.length}
            triggeredAlertsCount={triggeredAlerts.length}
            routeBackTitle={routeBackTitle}
            onBackClick={() => {
              if (activePage === 'search') {
                handleGoHome()
              } else {
                navigate('search')
              }
            }}
            onChangeCurrency={(currency) => setRequest((prev) => ({ ...prev, currency }))}
            onNavigate={(page) => {
              setShowInlineEdit(false)
              navigate(page)
            }}
            onGoHome={handleGoHome}
            summarySlot={summaryBarNode}
          />

          <main className="mx-auto max-w-[1312px] space-y-5 px-4 pt-4 pb-24 sm:px-6 min-[900px]:space-y-6 min-[900px]:pt-6 min-[900px]:pb-12">
            {triggeredAlerts.length > 0 && !dismissedAlertBanner && activePage !== 'alerts' && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[#03195B]/10 bg-white px-4 py-3 text-xs text-[#03195B] shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
                <div className="flex items-center gap-2.5 font-medium">
                  <Bell className="h-4 w-4 text-[#5C6784]" strokeWidth={1.5} />
                  <span>
                    {triggeredAlerts.length} fare alert{triggeredAlerts.length === 1 ? '' : 's'} hit target:{' '}
                    <span className="font-mono font-semibold">{triggeredAlerts[0].route_label}</span>{' '}
                    {triggeredAlerts[0].last_true_total !== null
                      ? `at ${formatMoney(triggeredAlerts[0].last_true_total, triggeredAlerts[0].currency)}`
                      : ''}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => navigate('alerts')}
                    className="min-h-[40px] cursor-pointer rounded-[12px] bg-[#FFA45C] px-3.5 text-xs font-medium text-[#03195B] transition-colors hover:bg-[#F59347]"
                  >
                    View alerts
                  </button>
                  <button
                    type="button"
                    onClick={() => setDismissedAlertBanner(true)}
                    className="min-h-[40px] cursor-pointer rounded-[12px] px-3 text-xs font-medium text-[#4B5E8C] transition-colors hover:bg-[#F3EFEA]"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-[12px] border border-red-200 bg-red-50/70 p-4 text-xs text-red-900"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" strokeWidth={1.5} />
                <div>
                  <div className="font-medium">Live flight search error</div>
                  <p className="mt-0.5 text-red-800">{error}</p>
                </div>
              </div>
            )}

            {activePage === 'search' && (
              <>
                {loading && (
                  <SearchProgress
                    steps={progressSteps}
                    origin={routeOrigin}
                    destination={routeDestination}
                  />
                )}

                {!loading && result && (
                  <div className="space-y-4 min-[900px]:space-y-6">
                    <div className="hidden flex-wrap items-baseline justify-between gap-4 min-[900px]:flex">
                      <h1 className="text-[28px] font-medium leading-[1.15] tracking-[-0.02em] text-[#03195B] min-[900px]:text-[32px]">
                        {result.request.trip_type === 'multi-city' && result.request.legs?.length
                          ? result.request.legs
                              .map((l) => l.origin)
                              .concat(result.request.legs[result.request.legs.length - 1].destination)
                              .join(' to ')
                          : `${result.request.origin} to ${result.request.destination}`}
                      </h1>

                      <div className="font-mono text-xs text-[#5C6784] tabular-nums">
                        {result.all_options.length || result.top_options.length} flights · {result.request.baggage_kg}kg bag check
                      </div>
                    </div>

                    {result.warnings.length > 0 && (
                      <div className="space-y-1.5 rounded-[12px] border border-[#03195B]/10 bg-white p-4 text-xs text-[#4B5E8C]">
                        {result.warnings.map((w, i) => (
                          <div key={i} className="flex items-start gap-2">
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#5C6784]" strokeWidth={1.5} />
                            <span>{w}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-6 pb-32 min-[900px]:grid-cols-12 min-[900px]:items-start min-[900px]:pb-0">
                      <div className="min-w-0 space-y-6 min-[900px]:col-span-8">
                        <OptimizationAngles
                          result={result}
                          onSearchDateShift={(dep, ret) => {
                            const nextReq: SearchRequest = {
                              ...request,
                              departure_date: dep,
                              return_date: request.trip_type === 'round-trip' ? ret : null,
                            }
                            setRequest(nextReq)
                            executeSearch(nextReq)
                          }}
                        />

                        <ComparisonTable
                          result={result}
                          selectedOptionId={selectedOptionId}
                          onSelectOption={setSelectedOptionId}
                          serpApiEnabled={Boolean(
                            settings?.serpapi_key_configured || settings?.serpapi_api_key,
                          )}
                        />
                      </div>

                      <div className="hidden min-w-0 min-[900px]:col-span-4 min-[900px]:sticky min-[900px]:top-4 min-[900px]:block">
                        <TripSummaryPanel
                          result={result}
                          selectedOptionId={selectedOptionId}
                          onCreateAlert={handleCreateAlertFromResult}
                        />
                      </div>
                    </div>

                    <MobileTripSummaryBar
                      result={result}
                      selectedOptionId={selectedOptionId}
                      onCreateAlert={handleCreateAlertFromResult}
                    />
                  </div>
                )}
              </>
            )}

            {activePage === 'alerts' && (
              <AlertsView
                alerts={alerts}
                ephemeralManualMode={ephemeralManualAlerts}
                onCheckNow={async (id) => {
                  const updated = await checkAlertNow(id)
                  setAlerts((prev) => prev.map((a) => (a.id === id ? updated : a)))
                  if (updated.status === 'triggered' && !knownTriggeredIdsRef.current.has(updated.id)) {
                    knownTriggeredIdsRef.current.add(updated.id)
                    if (
                      typeof window !== 'undefined' &&
                      'Notification' in window &&
                      Notification.permission === 'granted'
                    ) {
                      new Notification(`Soarly Price Drop: ${updated.route_label}`, {
                        body: `Live true total reached ${formatMoney(updated.last_true_total, updated.currency)}.`,
                      })
                    }
                  }
                }}
                onUpdateAlert={async (id, patch) => {
                  const updated = await updateAlert(id, patch)
                  setAlerts((prev) => prev.map((a) => (a.id === id ? updated : a)))
                }}
                onDeleteAlert={async (id) => {
                  const next = await deleteAlertItem(id)
                  setAlerts(next)
                }}
                onOpenSearch={(alert) => {
                  setRequest(alert.request)
                  navigate('search')
                  executeSearch(alert.request)
                }}
                onGoSearch={handleGoHome}
              />
            )}

            {activePage === 'history' && (
              <HistoryView
                history={history}
                onRerun={handleLoadHistory}
                onDelete={async (id) => {
                  const updated = await deleteHistoryItem(id)
                  setHistory(updated)
                }}
                onGoSearch={handleGoHome}
              />
            )}

            {activePage === 'baggage' && (
              <BaggageView settings={settings} onSaved={handleSettingsSaved} />
            )}

            {activePage === 'settings' && (
              <SettingsView
                settings={settings}
                onSaved={handleSettingsSaved}
                onOpenBaggagePage={() => navigate('baggage')}
              />
            )}
          </main>
        </>
      )}

      {voiceOpen && (
        <Suspense fallback={null}>
          <VoiceAssistant
            open={voiceOpen}
            onClose={() => setVoiceOpen(false)}
            request={request}
            settings={settings}
            currentResult={result}
            onRunSearch={async (nextReq) => {
              setRequest(nextReq)
              navigate('search')
              const data = await executeSearch(nextReq)
              if (!data) {
                throw new Error('Could not complete live flight search for those details.')
              }
              return data
            }}
          />
        </Suspense>
      )}

      {!voiceOpen && (
        <button
          type="button"
          onClick={() => setVoiceOpen(true)}
          aria-label="Ask Soarly with voice or text"
          className={`soar-ask-fab fixed right-4 z-40 inline-flex h-[52px] w-[52px] cursor-pointer items-center justify-center overflow-hidden rounded-full border border-[#CBE9FD]/45 text-white min-[900px]:bottom-6 min-[900px]:right-6 min-[900px]:h-12 min-[900px]:w-auto min-[900px]:gap-2.5 min-[900px]:px-5 ${
            activePage === 'search' && result && !loading
              ? 'bottom-[calc(9.5rem+env(safe-area-inset-bottom))]'
              : 'bottom-[calc(5.25rem+env(safe-area-inset-bottom))]'
          }`}
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -left-3 -top-3 h-12 w-16 rounded-full bg-[#3781FC]/55 blur-md"
          />
          <Mic className="relative z-10 h-5 w-5 text-[#FFA45C] min-[900px]:h-4 min-[900px]:w-4" strokeWidth={1.5} />
          <span className="relative z-10 hidden text-sm font-medium text-white min-[900px]:inline">
            Ask Soarly
          </span>
        </button>
      )}

      {!voiceOpen && (
        <MobileBottomTabBar
          activePage={activePage}
          alertsBadge={triggeredAlerts.length}
          onNavigate={(page) => {
            setShowInlineEdit(false)
            navigate(page)
          }}
        />
      )}
    </div>
  )
}
