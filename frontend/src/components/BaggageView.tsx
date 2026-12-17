import { useEffect, useMemo, useState } from 'react'
import { RotateCcw, Search } from 'lucide-react'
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
    { id: 'included', label: '20kg included' },
    { id: 'lite', label: 'Lite / basic risk' },
    { id: 'addon', label: 'Add-on required' },
    { id: 'underseat', label: 'Under-seat only' },
  ]

  return (
    <section className="space-y-5">
      <div className="rounded-[16px] border border-[#03195B]/10 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)] sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="hidden text-[26px] font-medium tracking-[-0.02em] text-[#03195B] min-[900px]:block min-[900px]:text-[32px]">
              Baggage rules &amp; 20kg directory
            </h1>
            <p className="text-xs text-[#4B5E8C] min-[900px]:mt-1">
              Standing allowance policies used in the true-cost audit. Customize any carrier&apos;s one-way 20kg add-on fee below
            </p>
          </div>

          <div className="flex w-full flex-wrap items-center gap-2.5 sm:w-auto">
            {draft && (
              <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[12px] border border-[#03195B]/10 bg-[#FBF9F6] px-3.5 py-2 text-xs font-medium text-[#03195B]">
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
                  className="h-4 w-4 rounded accent-[#C2570A]"
                />
                <span>Conservative basic/lite buffer</span>
              </label>
            )}

            <button
              type="button"
              disabled={saving || !draft || !isDirty}
              onClick={handleSave}
              className="inline-flex min-h-[44px] cursor-pointer items-center rounded-[12px] bg-[#FFA45C] px-4 py-2 text-xs font-semibold text-[#03195B] transition-colors hover:bg-[#F59347] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? 'Saving' : 'Save changes'}
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-end justify-between gap-3 border-t border-[#03195B]/8 pt-4">
          <div className="no-scrollbar -mx-1 flex w-full flex-nowrap items-center gap-1.5 overflow-x-auto px-1 pb-0.5 sm:mx-0 sm:w-auto sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategory(cat.id)}
                className={`min-h-[40px] shrink-0 cursor-pointer whitespace-nowrap rounded-[10px] border px-3 py-1.5 text-xs font-medium transition-colors ${
                  category === cat.id
                    ? 'border-[#FFA45C] bg-[#FFF6EE] text-[#03195B]'
                    : 'border-[#03195B]/10 bg-white text-[#4B5E8C] hover:border-[#03195B]/30 hover:text-[#03195B]'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="flex w-full items-end gap-3 sm:w-auto">
            {saveNotice && (
              <span className="pb-2 text-xs font-medium text-[#16A34A]">{saveNotice}</span>
            )}
            <div className="w-full sm:w-60">
              <label htmlFor="baggage-filter" className="mb-1 block text-xs font-medium text-[#4B5E8C]">
                Search airlines
              </label>
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-3 h-4 w-4 text-[#5C6784]" strokeWidth={1.5} />
                <input
                  id="baggage-filter"
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Carrier or IATA"
                  className="min-h-[44px] w-full rounded-[12px] border border-[#03195B]/12 bg-[#FBF9F6] pl-9 pr-3 text-xs font-medium text-[#03195B] placeholder:text-[#5C6784] focus:border-[#03195B] focus:outline-none"
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="overflow-hidden rounded-[16px] border border-[#03195B]/10 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#03195B]/12 bg-[#FBF9F6] text-xs font-semibold text-[#03195B]">
                <th className="px-4 py-3.5">Airline</th>
                <th className="px-4 py-3.5">Cabin bag</th>
                <th className="px-4 py-3.5">Checked bag</th>
                <th className="px-4 py-3.5">20kg fee (AED / way)</th>
                <th className="px-4 py-3.5">Policy note</th>
                <th className="px-4 py-3.5 text-right">Official rules</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#03195B]/8">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-[#4B5E8C]">
                    Loading baggage rules
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-[#4B5E8C]">
                    No matching airlines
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
                    <tr key={p.code} className="align-middle hover:bg-[#FBF9F6]/50">
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-2.5">
                          <span className="rounded-[6px] border border-[#03195B]/10 bg-[#F3EFEA] px-2 py-0.5 font-mono font-medium text-[#03195B] tabular-nums">
                            {p.code}
                          </span>
                          <span className="font-medium text-[#03195B]">{p.name}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 tabular-nums">
                        {p.is_underseat_only_basic ? (
                          <span className="rounded-[6px] bg-[#FEF2F2] px-2 py-0.5 text-xs font-medium text-[#991B1B]">
                            Under-seat only
                          </span>
                        ) : (
                          <span className="font-medium text-[#03195B]">
                            {p.included_carryon_kg ?? 0}kg
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 tabular-nums">
                        {(p.included_checked_kg ?? 0) > 0 ? (
                          <span className="font-medium text-[#16A34A]">
                            {p.included_checked_kg}kg
                            {p.lite_fare_label ? ` (${p.lite_fare_label} risk)` : ''}
                          </span>
                        ) : (
                          <span className="font-medium text-[#5C6784]">None (0kg)</span>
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
                            className="min-h-[36px] w-20 rounded-[8px] border border-[#03195B]/12 bg-white px-2.5 text-right font-mono font-medium text-[#03195B] tabular-nums focus:border-[#03195B] focus:outline-none"
                          />
                          <span className="font-mono text-xs text-[#5C6784]">AED</span>
                          {isCustom && (
                            <button
                              type="button"
                              onClick={() => resetFee(p.code)}
                              title={`Reset ${p.code} to default`}
                              className="flex min-h-[36px] min-w-[36px] cursor-pointer items-center justify-center rounded-[8px] text-[#5C6784] hover:bg-[#F3EFEA] hover:text-[#03195B]"
                            >
                              <RotateCcw className="h-4 w-4" strokeWidth={1.5} />
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="max-w-xs px-4 py-3.5 text-xs leading-relaxed text-[#4B5E8C]">
                        {p.policy_note}
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <a
                          href={p.baggage_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex min-h-[36px] items-center rounded-[8px] border border-[#03195B]/10 bg-[#FBF9F6] px-3 text-xs font-medium text-[#03195B] transition-colors hover:border-[#03195B]/30 hover:bg-[#F3EFEA]"
                        >
                          Verify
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
