import { useEffect, useRef, useState } from 'react'
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Loader2,
  XCircle,
} from 'lucide-react'
import { saveSettings, testDuffelToken, testGeminiKey, testSerpApiKey } from '../api'
import type { AppSettings, NearbyAirportConfig, StandingDefaults } from '../types'

interface SelectOption<T extends string | number> {
  value: T
  label: string
}

function SettingsSelect<T extends string | number>({
  id,
  value,
  options,
  onChange,
}: {
  id: string
  value: T
  options: Array<SelectOption<T>>
  onChange: (next: T) => void
}) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', handleOutside)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      document.removeEventListener('keydown', handleKey)
    }
  }, [open])

  const selected = options.find((o) => o.value === value) ?? options[0]

  return (
    <div ref={containerRef} className="relative">
      <button
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex h-[44px] w-full cursor-pointer items-center justify-between rounded-[12px] border border-[#03195B]/12 bg-[#FBF9F6] px-3.5 text-left text-xs font-medium text-[#03195B] transition-colors hover:border-[#03195B]/30 focus:border-[#03195B] focus:outline-none"
      >
        <span className="truncate">{selected?.label}</span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[#4B5E8C] transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
          strokeWidth={1.5}
        />
      </button>

      {open && (
        <ul
          role="listbox"
          aria-labelledby={id}
          className="absolute left-0 right-0 z-30 mt-1.5 overflow-hidden rounded-[12px] border border-[#03195B]/12 bg-white py-1 shadow-[0_12px_30px_rgba(15,23,42,0.12)]"
        >
          {options.map((opt) => {
            const active = opt.value === value
            return (
              <li key={String(opt.value)} role="option" aria-selected={active}>
                <button
                  type="button"
                  onClick={() => {
                    onChange(opt.value)
                    setOpen(false)
                  }}
                  className={`flex min-h-[40px] w-full cursor-pointer items-center justify-between px-3.5 text-left text-xs transition-colors ${
                    active
                      ? 'bg-[#FBF9F6] font-semibold text-[#C2570A]'
                      : 'font-medium text-[#03195B] hover:bg-[#FBF9F6]'
                  }`}
                >
                  <span>{opt.label}</span>
                  {active && <Check className="h-4 w-4 text-[#C2570A]" strokeWidth={1.5} />}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

interface SettingsViewProps {
  settings: AppSettings | null
  onSaved: (next: AppSettings) => void
  onOpenBaggagePage: () => void
}

export function SettingsView({
  settings,
  onSaved,
  onOpenBaggagePage,
}: SettingsViewProps) {
  const [draft, setDraft] = useState<AppSettings | null>(settings)
  const [saving, setSaving] = useState(false)
  const [testingKey, setTestingKey] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [testingDuffel, setTestingDuffel] = useState(false)
  const [duffelTestResult, setDuffelTestResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [testingSerpApi, setTestingSerpApi] = useState(false)
  const [serpApiTestResult, setSerpApiTestResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [saveNotice, setSaveNotice] = useState<string | null>(null)

  useEffect(() => {
    setDraft(settings)
  }, [settings])

  if (!draft) {
    return (
      <div className="rounded-[16px] border border-[#03195B]/10 bg-white p-6 text-xs text-[#4B5E8C]">
        Loading settings
      </div>
    )
  }

  function updateDefaults(patch: Partial<StandingDefaults>) {
    if (!draft) return
    setSaveNotice(null)
    setDraft({
      ...draft,
      defaults: { ...draft.defaults, ...patch },
    })
  }

  function updateNearby(idx: number, patch: Partial<NearbyAirportConfig>) {
    if (!draft) return
    setSaveNotice(null)
    const nextList = draft.defaults.nearby_origin_airports.map((item, i) =>
      i === idx ? { ...item, ...patch } : item,
    )
    setDraft({
      ...draft,
      defaults: { ...draft.defaults, nearby_origin_airports: nextList },
    })
  }

  async function handleTestKey() {
    if (!draft) return
    const keyToTest = (draft.gemini_api_key ?? '').trim()
    if (!keyToTest && !draft.gemini_key_configured) return
    setTestingKey(true)
    setTestResult(null)
    try {
      const res = await testGeminiKey(keyToTest)
      setTestResult(res)
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Test failed',
      })
    } finally {
      setTestingKey(false)
    }
  }

  async function handleTestDuffel() {
    if (!draft) return
    const tokenToTest = (draft.duffel_api_token ?? '').trim()
    if (!tokenToTest && !draft.duffel_token_configured) return
    setTestingDuffel(true)
    setDuffelTestResult(null)
    try {
      const res = await testDuffelToken(tokenToTest)
      setDuffelTestResult(res)
    } catch (err) {
      setDuffelTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Test failed',
      })
    } finally {
      setTestingDuffel(false)
    }
  }

  async function handleTestSerpApi() {
    if (!draft) return
    const keyToTest = (draft.serpapi_api_key ?? '').trim()
    if (!keyToTest && !draft.serpapi_key_configured) return
    setTestingSerpApi(true)
    setSerpApiTestResult(null)
    try {
      const res = await testSerpApiKey(keyToTest)
      setSerpApiTestResult(res)
    } catch (err) {
      setSerpApiTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Test failed',
      })
    } finally {
      setTestingSerpApi(false)
    }
  }

  async function handleSave() {
    if (!draft) return
    setSaving(true)
    setSaveNotice(null)
    try {
      const saved = await saveSettings(draft)
      onSaved(saved)
      setSaveNotice('Saved standing defaults')
    } catch (err) {
      setSaveNotice(err instanceof Error ? err.message : 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  const customFeeCount = Object.keys(draft.custom_bag_fees_aed).length

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-[16px] border border-[#03195B]/10 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] sm:p-6">
        <div>
          <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-[#03195B] min-[900px]:text-[32px]">
            Standing defaults &amp; guardrails
          </h1>
          <p className="mt-1 text-xs text-[#4B5E8C]">
            Saved locally in <code>data/settings.json</code> and applied automatically to every search
          </p>
        </div>

        <div className="flex items-center gap-3">
          {saveNotice && (
            <span className="text-xs font-medium text-emerald-700">{saveNotice}</span>
          )}
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[12px] bg-[#FFA45C] px-5 text-xs font-medium text-[#03195B] transition-colors hover:bg-[#F59347] disabled:opacity-60"
          >
            <span>{saving ? 'Saving' : 'Save defaults'}</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 min-[900px]:grid-cols-12">
        {/* Left Column: Trip Defaults, Layover Guardrails & Nearby Airports */}
        <div className="space-y-5 min-[900px]:col-span-7">
          {/* 1. Trip, Cabin & Baggage Defaults */}
          <div className="space-y-4 rounded-[16px] border border-[#03195B]/10 bg-white p-5 text-xs shadow-[0_1px_2px_rgba(0,0,0,0.04)] sm:p-6">
            <h2 className="text-base font-semibold text-[#03195B]">
              Trip, cabin &amp; baggage defaults
            </h2>
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div>
                <label htmlFor="default-origin" className="mb-1 block font-semibold text-[#4B5E8C]">
                  Default origin (IATA)
                </label>
                <input
                  id="default-origin"
                  type="text"
                  maxLength={3}
                  value={draft.defaults.origin}
                  onChange={(e) => updateDefaults({ origin: e.target.value.toUpperCase() })}
                  className="min-h-[44px] w-full rounded-[10px] border border-[#03195B]/12 bg-[#FBF9F6] px-3.5 font-mono font-semibold uppercase text-[#03195B] tabular-nums focus:border-[#03195B] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="default-currency" className="mb-1 block font-medium text-[#4B5E8C]">
                  Default currency
                </label>
                <SettingsSelect
                  id="default-currency"
                  value={draft.defaults.currency}
                  options={['AED', 'INR', 'USD', 'EUR', 'GBP', 'SAR'].map((c) => ({
                    value: c,
                    label: c,
                  }))}
                  onChange={(currency) => updateDefaults({ currency })}
                />
              </div>

              <div>
                <label htmlFor="default-cabin" className="mb-1 block font-medium text-[#4B5E8C]">
                  Default cabin class
                </label>
                <SettingsSelect
                  id="default-cabin"
                  value={draft.defaults.cabin}
                  options={[
                    { value: 'economy', label: 'Economy' },
                    { value: 'premium_economy', label: 'Premium Economy' },
                    { value: 'business', label: 'Business' },
                    { value: 'first', label: 'First' },
                  ]}
                  onChange={(cabin) => updateDefaults({ cabin })}
                />
              </div>

              <div>
                <label htmlFor="default-baggage" className="mb-1 block font-semibold text-[#4B5E8C]">
                  Minimum baggage allowance (kg)
                </label>
                <input
                  id="default-baggage"
                  type="number"
                  min={0}
                  max={40}
                  value={draft.defaults.baggage_kg}
                  onChange={(e) =>
                    updateDefaults({ baggage_kg: Math.max(0, Math.min(40, Number(e.target.value) || 0)) })
                  }
                  className="min-h-[44px] w-full rounded-[10px] border border-[#03195B]/12 bg-[#FBF9F6] px-3.5 font-semibold text-[#03195B] tabular-nums focus:border-[#03195B] focus:outline-none"
                />
              </div>
            </div>

            <label className="flex min-h-[44px] cursor-pointer items-start gap-2.5 rounded-[10px] border border-[#03195B]/12 bg-[#FBF9F6] p-3.5">
              <input
                type="checkbox"
                checked={draft.defaults.include_estimated_bag_fees}
                onChange={(e) =>
                  updateDefaults({ include_estimated_bag_fees: e.target.checked })
                }
                className="mt-0.5 h-4 w-4 rounded accent-[#C2570A]"
              />
              <div>
                <div className="font-semibold text-[#03195B]">
                  Add estimated 20kg bag fees to headline total
                </div>
                <p className="mt-0.5 text-xs leading-relaxed text-[#4B5E8C]">
                  Off by default so headline prices always show the exact verified live fare. Checked-bag requirements are still flagged on every card, and custom carrier overrides in the Baggage tab always apply.
                </p>
              </div>
            </label>

            <label className="flex min-h-[44px] cursor-pointer items-start gap-2.5 rounded-[10px] border border-[#03195B]/12 bg-[#FBF9F6] p-3.5">
              <input
                type="checkbox"
                checked={draft.defaults.conservative_basic_bag_buffer}
                onChange={(e) =>
                  updateDefaults({ conservative_basic_bag_buffer: e.target.checked })
                }
                className="mt-0.5 h-4 w-4 rounded accent-[#C2570A]"
              />
              <div>
                <div className="font-semibold text-[#03195B]">
                  Conservative Basic / Lite baggage flag &amp; buffer
                </div>
                <p className="mt-0.5 text-xs leading-relaxed text-[#4B5E8C]">
                  Flags carriers whose lowest live fare may be cabin-only (IX Xpress Lite, 6E Light, EY Basic, TK EcoFly) — and adds a buffer when estimated bag fees are enabled.
                </p>
              </div>
            </label>
          </div>

          {/* 2. Layover & Ranking Guardrails */}
          <div className="space-y-4 rounded-[16px] border border-[#03195B]/10 bg-white p-5 text-xs shadow-[0_1px_2px_rgba(0,0,0,0.04)] sm:p-6">
            <h2 className="text-base font-semibold text-[#03195B]">
              Layover &amp; ranking guardrails
            </h2>

            <div className="space-y-2.5">
              <label className="flex min-h-[44px] cursor-pointer items-start gap-2.5 rounded-[10px] border border-[#03195B]/8 bg-[#FBF9F6] p-3.5">
                <input
                  type="checkbox"
                  checked={draft.defaults.prioritize_nonstop}
                  onChange={(e) => updateDefaults({ prioritize_nonstop: e.target.checked })}
                  className="mt-0.5 h-4 w-4 rounded accent-[#C2570A]"
                />
                <div>
                  <div className="font-semibold text-[#03195B]">
                    Prioritize nonstop flights in ranking
                  </div>
                  <p className="mt-0.5 text-xs leading-relaxed text-[#4B5E8C]">
                    Ranks direct nonstop routes ahead of connecting itineraries when comparing overall value.
                  </p>
                </div>
              </label>

              <label className="flex min-h-[44px] cursor-pointer items-start gap-2.5 rounded-[10px] border border-[#03195B]/8 bg-[#FBF9F6] p-3.5">
                <input
                  type="checkbox"
                  checked={draft.defaults.include_layovers}
                  onChange={(e) => updateDefaults({ include_layovers: e.target.checked })}
                  className="mt-0.5 h-4 w-4 rounded accent-[#C2570A]"
                />
                <div>
                  <div className="font-semibold text-[#03195B]">
                    Include layover flights by default
                  </div>
                  <p className="mt-0.5 text-xs leading-relaxed text-[#4B5E8C]">
                    Off by default (nonstop first). Enable to automatically fetch connecting options on every new search.
                  </p>
                </div>
              </label>
            </div>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
              <div>
                <label htmlFor="default-max-stops" className="mb-1 block font-medium text-[#4B5E8C]">
                  Max stops (when layovers on)
                </label>
                <SettingsSelect
                  id="default-max-stops"
                  value={draft.defaults.max_stops}
                  options={[
                    { value: 0, label: 'Nonstop only (0)' },
                    { value: 1, label: 'Max 1 stop' },
                    { value: 2, label: 'Max 2 stops' },
                    { value: 3, label: 'Any number of stops' },
                  ]}
                  onChange={(max_stops) => updateDefaults({ max_stops })}
                />
              </div>

              <div>
                <label htmlFor="default-max-layover-hours" className="mb-1 block font-semibold text-[#4B5E8C]">
                  Max layover duration (hrs)
                </label>
                <input
                  id="default-max-layover-hours"
                  type="number"
                  min={1}
                  max={24}
                  step={0.5}
                  value={draft.defaults.max_layover_hours}
                  onChange={(e) =>
                    updateDefaults({
                      max_layover_hours: Math.max(1, Math.min(24, Number(e.target.value) || 5)),
                    })
                  }
                  className="min-h-[44px] w-full rounded-[10px] border border-[#03195B]/12 bg-[#FBF9F6] px-3.5 font-semibold text-[#03195B] tabular-nums focus:border-[#03195B] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="default-overnight" className="mb-1 block font-semibold text-[#4B5E8C]">
                  Long-layover min savings (%)
                </label>
                <input
                  id="default-overnight"
                  type="number"
                  min={0}
                  max={80}
                  value={draft.defaults.overnight_savings_threshold_pct}
                  onChange={(e) =>
                    updateDefaults({
                      overnight_savings_threshold_pct: Math.max(
                        0,
                        Math.min(80, Number(e.target.value) || 0),
                      ),
                    })
                  }
                  className="min-h-[44px] w-full rounded-[10px] border border-[#03195B]/12 bg-[#FBF9F6] px-3.5 font-semibold text-[#03195B] tabular-nums focus:border-[#03195B] focus:outline-none"
                />
              </div>
            </div>

            <p className="text-xs leading-relaxed text-[#4B5E8C]">
              Layovers longer than <strong className="font-semibold text-[#03195B]">{draft.defaults.max_layover_hours}h</strong> or overnight waits are automatically hidden unless they save at least{' '}
              <strong className="font-semibold text-[#03195B]">{draft.defaults.overnight_savings_threshold_pct}%</strong> vs the cheapest compliant fare. Unprotected mixed-carrier self-transfers are always flagged.
            </p>

            {/* Deterministic Scoring Weights */}
            <div className="space-y-2.5 border-t border-[#03195B]/8 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-[#03195B]">Ranking weights</span>
                <span className="font-mono text-xs text-[#5C6784] tabular-nums">
                  Price {Math.round((draft.defaults.scoring_weights?.price ?? 0.45) * 100)}% · Time{' '}
                  {Math.round((draft.defaults.scoring_weights?.time ?? 0.25) * 100)}% · Bag{' '}
                  {Math.round((draft.defaults.scoring_weights?.baggage ?? 0.15) * 100)}% · Risk{' '}
                  {Math.round((draft.defaults.scoring_weights?.risk ?? 0.15) * 100)}%
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {[
                  {
                    id: 'balanced',
                    label: 'Balanced',
                    weights: { price: 0.45, time: 0.25, baggage: 0.15, risk: 0.15 },
                  },
                  {
                    id: 'price',
                    label: 'Price first',
                    weights: { price: 0.65, time: 0.15, baggage: 0.1, risk: 0.1 },
                  },
                  {
                    id: 'comfort',
                    label: 'Fastest & lowest risk',
                    weights: { price: 0.25, time: 0.35, baggage: 0.15, risk: 0.25 },
                  },
                ].map((preset) => {
                  const cur = draft.defaults.scoring_weights ?? {
                    price: 0.45,
                    time: 0.25,
                    baggage: 0.15,
                    risk: 0.15,
                  }
                  const active =
                    Math.abs(cur.price - preset.weights.price) < 0.02 &&
                    Math.abs(cur.time - preset.weights.time) < 0.02
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => updateDefaults({ scoring_weights: preset.weights })}
                      className={`min-h-[36px] cursor-pointer rounded-[8px] border px-3 text-xs font-medium transition-colors ${
                        active
                          ? 'border-[#FFA45C] bg-[#FFF6EE] text-[#03195B]'
                          : 'border-[#03195B]/10 bg-[#FBF9F6] text-[#4B5E8C] hover:border-[#03195B]/30 hover:text-[#03195B]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          {/* 3. Nearby Origin Ground Transfers */}
          <div className="space-y-3 rounded-[16px] border border-[#03195B]/10 bg-white p-5 text-xs shadow-[0_1px_2px_rgba(0,0,0,0.04)] sm:p-6">
            <h2 className="text-base font-semibold text-[#03195B]">
              Nearby origin ground transfer estimates
            </h2>
            <div className="space-y-2.5">
              {draft.defaults.nearby_origin_airports.map((item, idx) => (
                <div
                  key={item.code}
                  className="grid grid-cols-12 items-center gap-2 rounded-[10px] border border-[#03195B]/8 bg-[#FBF9F6] p-3"
                >
                  <label className="col-span-4 flex min-h-[44px] cursor-pointer items-center gap-2 font-mono font-semibold text-[#03195B]">
                    <input
                      type="checkbox"
                      checked={item.enabled_by_default}
                      onChange={(e) =>
                        updateNearby(idx, { enabled_by_default: e.target.checked })
                      }
                      className="h-4 w-4 accent-[#C2570A]"
                    />
                    <span className="tabular-nums">{item.code}</span>
                  </label>
                  <div className="col-span-4">
                    <label
                      htmlFor={`nearby-cost-${item.code}`}
                      className="mb-1 block text-xs font-semibold text-[#4B5E8C]"
                    >
                      RT Cost (AED)
                    </label>
                    <input
                      id={`nearby-cost-${item.code}`}
                      type="number"
                      min={0}
                      value={item.ground_transfer_rt_aed}
                      onChange={(e) =>
                        updateNearby(idx, {
                          ground_transfer_rt_aed: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="min-h-[44px] w-full rounded-[12px] border border-[#03195B]/12 bg-white px-3 font-semibold text-[#03195B] tabular-nums focus:border-[#03195B] focus:outline-none"
                    />
                  </div>
                  <div className="col-span-4">
                    <label
                      htmlFor={`nearby-min-${item.code}`}
                      className="mb-1 block text-xs font-semibold text-[#4B5E8C]"
                    >
                      Each way (m)
                    </label>
                    <input
                      id={`nearby-min-${item.code}`}
                      type="number"
                      min={0}
                      value={item.transfer_minutes_each_way}
                      onChange={(e) =>
                        updateNearby(idx, {
                          transfer_minutes_each_way: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="min-h-[44px] w-full rounded-[12px] border border-[#03195B]/12 bg-white px-3 font-semibold text-[#03195B] tabular-nums focus:border-[#03195B] focus:outline-none"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right Column: Gemini AI + Baggage Directory Shortcut */}
        <div className="space-y-5 min-[900px]:col-span-5">
          <div className="space-y-3.5 rounded-[16px] border border-[#03195B]/10 bg-white p-5 text-xs shadow-[0_1px_2px_rgba(0,0,0,0.04)] sm:p-6">
            <h2 className="flex items-center gap-2 text-base font-semibold text-[#03195B]">
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  draft.enable_ai_audit && (draft.gemini_key_configured || draft.gemini_api_key)
                    ? 'bg-emerald-600'
                    : 'bg-[#5C6784]/40'
                }`}
                aria-hidden="true"
              />
              <span>Optional Gemini 3.8 Flash audit</span>
            </h2>
            <p className="leading-relaxed text-[#4B5E8C]">
              When enabled, Gemini 3.8 Flash synthesizes your 3 recommendation picks strictly from verified live results (never inventing prices or schedules).
            </p>

            <label className="flex min-h-[44px] cursor-pointer items-center gap-2 font-semibold text-[#03195B]">
              <input
                type="checkbox"
                checked={draft.enable_ai_audit}
                onChange={(e) => {
                  setSaveNotice(null)
                  setDraft({ ...draft, enable_ai_audit: e.target.checked })
                }}
                className="h-4 w-4 accent-[#C2570A]"
              />
              <span>Enable Gemini 3.8 Flash recommendation refinement</span>
            </label>

            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label htmlFor="gemini-api-key" className="block font-medium text-[#4B5E8C]">
                  Gemini API Key
                </label>
                {draft.gemini_key_configured && (
                  <span className="font-mono text-xs font-medium text-emerald-700">
                    {draft.gemini_key_from_env ? 'Env var' : 'Saved'} ({draft.gemini_key_hint || 'configured'})
                  </span>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  id="gemini-api-key"
                  type="password"
                  disabled={Boolean(draft.gemini_key_from_env)}
                  placeholder={
                    draft.gemini_key_from_env
                      ? 'Managed via Cloud Run env var'
                      : draft.gemini_key_configured
                        ? 'Key saved — paste to replace'
                        : 'Paste Gemini API key (AIza...)'
                  }
                  value={draft.gemini_api_key ?? ''}
                  onChange={(e) => {
                    setSaveNotice(null)
                    setDraft({ ...draft, gemini_api_key: e.target.value })
                  }}
                  className="min-h-[44px] flex-1 rounded-[12px] border border-[#03195B]/12 bg-[#FBF9F6] px-3.5 text-xs text-[#03195B] focus:border-[#03195B] focus:outline-none disabled:opacity-60"
                />
                <button
                  type="button"
                  disabled={testingKey || (!draft.gemini_api_key && !draft.gemini_key_configured)}
                  onClick={handleTestKey}
                  className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-[12px] border border-[#03195B]/12 bg-[#FBF9F6] px-4 text-xs font-medium text-[#03195B] hover:border-[#03195B]/30 hover:bg-[#F3EFEA] disabled:opacity-50"
                >
                  {testingKey && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />}
                  <span>Test Key</span>
                </button>
              </div>
            </div>

            {testResult && (
              <div
                className={`flex items-start gap-2 rounded-[10px] border p-3 text-xs ${
                  testResult.ok
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
                }`}
              >
                {testResult.ok ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                ) : (
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                )}
                <span>{testResult.message}</span>
              </div>
            )}
          </div>

          <div className="space-y-3.5 rounded-[16px] border border-[#03195B]/10 bg-white p-5 text-xs shadow-[0_1px_2px_rgba(0,0,0,0.04)] sm:p-6">
            <h2 className="flex items-center gap-2 text-base font-semibold text-[#03195B]">
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  draft.enable_duffel_baggage && (draft.duffel_token_configured || draft.duffel_api_token)
                    ? 'bg-emerald-600'
                    : 'bg-[#5C6784]/40'
                }`}
                aria-hidden="true"
              />
              <span>Duffel live baggage &amp; fare families</span>
            </h2>
            <p className="leading-relaxed text-[#4B5E8C]">
              Fetches live checked-bag add-on prices and fare-family inclusions directly from airlines via Duffel API v2. Free sandbox tokens (<code>duffel_test_</code>) or live tokens (<code>duffel_live_</code>) are available at{' '}
              <a
                href="https://duffel.com"
                target="_blank"
                rel="noreferrer"
                className="font-medium text-[#C2570A] underline-offset-2 hover:underline"
              >
                duffel.com
              </a>
              .
            </p>

            <label className="flex min-h-[44px] cursor-pointer items-center gap-2 font-medium text-[#03195B]">
              <input
                type="checkbox"
                checked={draft.enable_duffel_baggage}
                onChange={(e) => {
                  setSaveNotice(null)
                  setDraft({ ...draft, enable_duffel_baggage: e.target.checked })
                }}
                className="h-4 w-4 accent-[#C2570A]"
              />
              <span>Enable live checked-bag pricing via Duffel</span>
            </label>

            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label htmlFor="duffel-api-token" className="block font-medium text-[#4B5E8C]">
                  Duffel API Token
                </label>
                {draft.duffel_token_configured && (
                  <span className="font-mono text-xs font-medium text-emerald-700">
                    {draft.duffel_token_from_env ? 'Env var' : 'Saved'} ({draft.duffel_token_hint || 'configured'})
                  </span>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  id="duffel-api-token"
                  type="password"
                  disabled={Boolean(draft.duffel_token_from_env)}
                  placeholder={
                    draft.duffel_token_from_env
                      ? 'Managed via Cloud Run env var'
                      : draft.duffel_token_configured
                        ? 'Token saved — paste to replace'
                        : 'duffel_live_... or duffel_test_...'
                  }
                  value={draft.duffel_api_token ?? ''}
                  onChange={(e) => {
                    setSaveNotice(null)
                    setDuffelTestResult(null)
                    setDraft({ ...draft, duffel_api_token: e.target.value })
                  }}
                  className="min-h-[44px] flex-1 rounded-[12px] border border-[#03195B]/12 bg-[#FBF9F6] px-3.5 text-xs text-[#03195B] focus:border-[#03195B] focus:outline-none disabled:opacity-60"
                />
                <button
                  type="button"
                  disabled={testingDuffel || (!draft.duffel_api_token && !draft.duffel_token_configured)}
                  onClick={handleTestDuffel}
                  className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-[12px] border border-[#03195B]/12 bg-[#FBF9F6] px-4 text-xs font-medium text-[#03195B] hover:border-[#03195B]/30 hover:bg-[#F3EFEA] disabled:opacity-50"
                >
                  {testingDuffel && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />}
                  <span>Test Token</span>
                </button>
              </div>
            </div>

            {duffelTestResult && (
              <div
                className={`flex items-start gap-2 rounded-[10px] border p-3 text-xs ${
                  duffelTestResult.ok
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
                }`}
              >
                {duffelTestResult.ok ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
                ) : (
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
                )}
                <span>{duffelTestResult.message}</span>
              </div>
            )}
          </div>

          <div className="space-y-3.5 rounded-[16px] border border-[#03195B]/10 bg-white p-5 text-xs shadow-[0_1px_2px_rgba(0,0,0,0.04)] sm:p-6">
            <h2 className="flex items-center gap-2 text-base font-semibold text-[#03195B]">
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  (draft.enable_serpapi_insights || draft.serpapi_key_from_env) &&
                  (draft.serpapi_key_configured || draft.serpapi_api_key)
                    ? 'bg-emerald-600'
                    : 'bg-[#5C6784]/40'
                }`}
                aria-hidden="true"
              />
              <span>Google Flights Price Insights (SerpApi)</span>
            </h2>
            <p className="leading-relaxed text-[#4B5E8C]">
              Optionally fetches Google Flights&apos; real 60-day historical price range and low/typical/high rating (cached 6h per route; free tier includes 250 searches/month at{' '}
              <a
                href="https://serpapi.com"
                target="_blank"
                rel="noreferrer"
                className="font-medium text-[#C2570A] underline-offset-2 hover:underline"
              >
                serpapi.com
              </a>
              ). Falls back to Soarly&apos;s 30-day window and tracked snapshots when disabled.
            </p>

            <label className="flex min-h-[44px] cursor-pointer items-center gap-2 font-medium text-[#03195B]">
              <input
                type="checkbox"
                checked={Boolean(draft.enable_serpapi_insights)}
                onChange={(e) => {
                  setSaveNotice(null)
                  setDraft({ ...draft, enable_serpapi_insights: e.target.checked })
                }}
                className="h-4 w-4 accent-[#C2570A]"
              />
              <span>Enable Google Flights 60-day Price Insights</span>
            </label>

            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label htmlFor="serpapi-api-key" className="block font-medium text-[#4B5E8C]">
                  SerpApi API Key
                </label>
                {draft.serpapi_key_configured && (
                  <span className="font-mono text-xs font-medium text-emerald-700">
                    {draft.serpapi_key_from_env ? 'Env var' : 'Saved'} ({draft.serpapi_key_hint || 'configured'})
                  </span>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  id="serpapi-api-key"
                  type="password"
                  disabled={Boolean(draft.serpapi_key_from_env)}
                  placeholder={
                    draft.serpapi_key_from_env
                      ? 'Managed via Cloud Run env var'
                      : draft.serpapi_key_configured
                        ? 'Key saved — paste to replace'
                        : 'Paste SerpApi key'
                  }
                  value={draft.serpapi_api_key ?? ''}
                  onChange={(e) => {
                    setSaveNotice(null)
                    setSerpApiTestResult(null)
                    setDraft({ ...draft, serpapi_api_key: e.target.value })
                  }}
                  className="min-h-[44px] flex-1 rounded-[12px] border border-[#03195B]/12 bg-[#FBF9F6] px-3.5 text-xs text-[#03195B] focus:border-[#03195B] focus:outline-none disabled:opacity-60"
                />
                <button
                  type="button"
                  disabled={testingSerpApi || (!draft.serpapi_api_key && !draft.serpapi_key_configured)}
                  onClick={handleTestSerpApi}
                  className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-[12px] border border-[#03195B]/12 bg-[#FBF9F6] px-4 text-xs font-medium text-[#03195B] hover:border-[#03195B]/30 hover:bg-[#F3EFEA] disabled:opacity-50"
                >
                  {testingSerpApi && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />}
                  <span>Test Key</span>
                </button>
              </div>
            </div>

            {serpApiTestResult && (
              <div
                className={`flex items-start gap-2 rounded-[10px] border p-3 text-xs ${
                  serpApiTestResult.ok
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
                }`}
              >
                {serpApiTestResult.ok ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
                ) : (
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
                )}
                <span>{serpApiTestResult.message}</span>
              </div>
            )}
          </div>

          <div className="space-y-3 rounded-[16px] border border-[#03195B]/10 bg-white p-5 text-xs shadow-[0_1px_2px_rgba(0,0,0,0.04)] sm:p-6">
            <h2 className="text-base font-semibold text-[#03195B]">
              Per-airline 20kg bag fee overrides
            </h2>
            <p className="leading-relaxed text-[#4B5E8C]">
              {customFeeCount > 0
                ? `${customFeeCount} custom airline fee override${customFeeCount === 1 ? '' : 's'} active`
                : 'Using default carrier baggage rules and conservative Lite buffers'}
            </p>
            <button
              type="button"
              onClick={onOpenBaggagePage}
              className="inline-flex min-h-[40px] cursor-pointer items-center rounded-[8px] border border-[#03195B]/10 bg-[#FBF9F6] px-4 py-2 text-xs font-medium text-[#03195B] transition-colors hover:border-[#03195B]/30 hover:bg-[#F3EFEA]"
            >
              Manage per-airline 20kg bag fees
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}
