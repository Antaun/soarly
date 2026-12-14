import { useEffect, useMemo, useState } from 'react'
import { ExternalLink, RotateCcw, Save, Search } from 'lucide-react'
import { fetchBaggagePolicies, saveSettings } from '../api'
import type { AppSettings, BaggagePolicyItem } from '../types'

interface BaggageViewProps {
  settings: AppSettings | null
  onSaved: (next: AppSettings) => void
}

type CategoryFilter = 'all' | 'included' | 'lite' | 'addon' | 'underseat'

export function BaggageView({ settings, onSaved }: BaggageViewProps) {
  const [policies, setPolicies] = useState<BaggagePolicyItem[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<CategoryFilter>('all')
  const [draft, setDraft] = useState<AppSettings | null>(settings)
  const [saving, setSaving] = useState(false)
  const [saveNotice, setSaveNotice] = useState<string | null>(null)

  useEffect(() => {
    setDraft(settings)
  }, [settings])

  useEffect(() => {
    setLoading(true)
    fetchBaggagePolicies()
      .then(setPolicies)
      .catch(() => setPolicies([]))
      .finally(() => setLoading(false))
  }, [])

  const bufferOn = draft?.defaults.conservative_basic_bag_buffer ?? true
  const requiredKg = draft?.defaults.baggage_kg ?? 20

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return policies.filter((p) => {
      if (q && !p.code.toLowerCase().includes(q) && !p.name.toLowerCase().includes(q)) {
        return false
      }
      const maxIncl = Math.max(p.included_carryon_kg ?? 0, p.included_checked_kg ?? 0)
      if (category === 'underseat') return p.is_underseat_only_basic
      if (category === 'addon') return !p.is_underseat_only_basic && maxIncl < requiredKg
      if (category === 'lite') return maxIncl >= requiredKg && p.lite_20kg_buffer_oneway_aed > 0
      if (category === 'included') return maxIncl >= requiredKg && p.lite_20kg_buffer_oneway_aed === 0
      return true
    })
  }, [policies, query, category, requiredKg])

  function getDefaultFeeAed(p: BaggagePolicyItem): number {
    const maxIncl = Math.max(p.included_carryon_kg ?? 0, p.included_checked_kg ?? 0)
    if (maxIncl >= requiredKg) {
      return bufferOn && p.lite_20kg_buffer_oneway_aed > 0 ? p.lite_20kg_buffer_oneway_aed : 0
    }
    return p.est_20kg_addon_oneway_aed
  }

  function setCustomFee(code: string, value: number) {
    if (!draft) return
    setSaveNotice(null)
    setDraft({
      ...draft,
      custom_bag_fees_aed: {
        ...draft.custom_bag_fees_aed,
        [code]: Math.max(0, value),
      },
    })
  }

  function resetFee(code: string) {
    if (!draft) return
    setSaveNotice(null)
    const next = { ...draft.custom_bag_fees_aed }
    delete next[code]
    setDraft({ ...draft, custom_bag_fees_aed: next })
  }

  async function handleSave() {
    if (!draft) return
    setSaving(true)
    setSaveNotice(null)
    try {
      const saved = await saveSettings(draft)
      onSaved(saved)
      setSaveNotice('Saved bag fee overrides')
    } catch (err) {
      setSaveNotice(err instanceof Error ? err.message : 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  const isDirty =
    Boolean(draft && settings) &&
    (JSON.stringify(draft?.custom_bag_fees_aed) !== JSON.stringify(settings?.custom_bag_fees_aed) ||
      draft?.defaults.conservative_basic_bag_buffer !== settings?.defaults.conservative_basic_bag_buffer)

  const categories: Array<{ id: CategoryFilter; label: string }> = [
    { id: 'all', label: `All (${policies.length})` },
    { id: 'included', label: '20kg Included' },
    { id: 'lite', label: 'Lite / Basic Risk' },
    { id: 'addon', label: 'Add-on Required' },
    { id: 'underseat', label: 'Under-Seat Only' },
  ]

  return (
    <section className="space-y-5">
      <div className="rounded-[20px] border border-[#03195B]/12 bg-white p-5 shadow-[0_4px_14px_rgba(15,23,42,0.04)] sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-[#03195B] min-[900px]:text-[32px]">
              Baggage rules &amp; 20kg directory
            </h1>
            <p className="mt-1 text-xs text-[#52679B]">
              Standing allowance policies used in the True-Cost Audit. Customize any carrier&apos;s one-way 20kg add-on fee below
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {draft && (
              <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[12px] border border-[#03195B]/12 bg-[#EEF6FE] px-4 py-2 text-xs font-medium text-[#03195B]">
                <input
                  type="checkbox"
                  checked={bufferOn}
                  onChange={(e) => {
                    setSaveNotice(null)
                    setDraft({
                      ...draft,
                      defaults: {
                        ...draft.defaults,
                        conservative_basic_bag_buffer: e.target.checked,
                      },
                    })
                  }}
                  className="h-4 w-4 rounded accent-[#1951FC]"
                />
                <span>Conservative Basic/Lite buffer</span>
              </label>
            )}

            <button
              type="button"
              disabled={saving || !draft || !isDirty}
              onClick={handleSave}
              className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[12px] bg-[#1951FC] px-5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#0B2CB1] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Save className="h-4 w-4" strokeWidth={1.5} />
              <span>{saving ? 'Saving…' : 'Save changes'}</span>
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-end justify-between gap-3 border-t border-[#03195B]/10 pt-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategory(cat.id)}
                className={`min-h-[44px] cursor-pointer rounded-[12px] border px-4 py-2 text-xs font-medium transition-colors ${
                  category === cat.id
                    ? 'border-[#03195B] bg-[#03195B] text-white'
                    : 'border-[#03195B]/12 bg-white text-[#52679B] hover:border-[#1951FC] hover:text-[#03195B]'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="flex items-end gap-3">
            {saveNotice && (
              <span className="pb-2.5 text-xs font-medium text-emerald-700">{saveNotice}</span>
            )}
            <div>
              <label htmlFor="baggage-filter" className="mb-1 block text-xs font-medium text-[#52679B]">
                Search airlines
              </label>
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-3.5 h-4 w-4 text-[#52679B]" strokeWidth={1.5} />
                <input
                  id="baggage-filter"
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Carrier or IATA"
                  className="min-h-[44px] w-60 rounded-[12px] border border-[#03195B]/12 bg-[#EEF6FE] pl-10 pr-3.5 text-xs font-medium text-[#03195B] placeholder:text-[#52679B] focus:border-[#1951FC] focus:outline-none"
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="overflow-hidden rounded-[20px] border border-[#03195B]/12 bg-white shadow-[0_4px_14px_rgba(15,23,42,0.04)]">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#A9CDF3] bg-[#EEF6FE] text-xs font-semibold text-[#03195B]">
                <th className="px-4 py-3.5">Airline</th>
                <th className="px-4 py-3.5">Cabin bag</th>
                <th className="px-4 py-3.5">Checked bag</th>
                <th className="px-4 py-3.5">20kg fee (AED / way)</th>
                <th className="px-4 py-3.5">Policy note</th>
                <th className="px-4 py-3.5 text-right">Official rules</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#A9CDF3]/60">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-[#52679B]">
                    Loading airline baggage rules…
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-[#52679B]">
                    No airlines matched your filter.
                  </td>
                </tr>
              ) : (
                filtered.map((p) => {
                  const isCustom = Boolean(
                    draft && Object.prototype.hasOwnProperty.call(draft.custom_bag_fees_aed, p.code),
                  )
                  const activeFee = isCustom
                    ? draft!.custom_bag_fees_aed[p.code]
                    : getDefaultFeeAed(p)

                  return (
                    <tr key={p.code} className="align-middle hover:bg-[#EEF6FE]/50">
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-2.5">
                          <span className="rounded-full border border-[#A9CDF3] bg-[#EEF6FE] px-2.5 py-0.5 font-mono font-semibold text-[#03195B] tabular-nums">
                            {p.code}
                          </span>
                          <span className="font-semibold text-[#03195B]">{p.name}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 tabular-nums">
                        {p.is_underseat_only_basic ? (
                          <span className="rounded-full bg-[#FEF2F2] px-2.5 py-0.5 text-[11px] font-semibold text-[#991B1B]">
                            Under-seat only
                          </span>
                        ) : (
                          <span className="font-semibold text-[#03195B]">
                            {p.included_carryon_kg ?? 0}kg
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 tabular-nums">
                        {(p.included_checked_kg ?? 0) > 0 ? (
                          <span className="font-semibold text-emerald-700">
                            {p.included_checked_kg}kg
                            {p.lite_fare_label ? ` (${p.lite_fare_label} risk)` : ''}
                          </span>
                        ) : (
                          <span className="font-medium text-[#52679B]">None (0kg)</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min={0}
                            step={5}
                            aria-label={`${p.code} 20kg bag fee AED one-way`}
                            value={activeFee}
                            onChange={(e) => setCustomFee(p.code, Number(e.target.value) || 0)}
                            className="min-h-[44px] w-20 rounded-[12px] border border-[#A9CDF3] bg-white px-2.5 text-right font-semibold text-[#03195B] tabular-nums focus:border-[#1951FC] focus:outline-none"
                          />
                          <span className="text-[11px] font-medium text-[#52679B]">AED</span>
                          {isCustom && (
                            <button
                              type="button"
                              onClick={() => resetFee(p.code)}
                              title={`Reset ${p.code} to default`}
                              className="flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full text-[#52679B] hover:bg-[#EEF6FE] hover:text-[#03195B]"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="max-w-sm px-4 py-3.5 text-[11px] leading-relaxed text-[#52679B]">
                        {p.policy_note}
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <a
                          href={p.baggage_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-[#A9CDF3] bg-[#EEF6FE] px-4 py-1 text-xs font-semibold text-[#03195B] hover:border-[#1951FC] hover:bg-[#CBE9FD]"
                        >
                          <span>Verify</span>
                          <ExternalLink className="h-3.5 w-3.5 text-[#1951FC]" />
                        </a>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  )
}
