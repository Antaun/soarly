import type { SearchHistoryEntry, StandingDefaults } from '../types'

const DEFAULTS_KEY = 'soarly:defaults:v1'
const HISTORY_KEY = 'soarly:history:v1'
const MAX_LOCAL_HISTORY = 30

export function loadDeviceDefaults(): Partial<StandingDefaults> | null {
  try {
    const raw = window.localStorage.getItem(DEFAULTS_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Partial<StandingDefaults>) : null
  } catch {
    return null
  }
}

export function saveDeviceDefaults(defaults: StandingDefaults): void {
  try {
    window.localStorage.setItem(DEFAULTS_KEY, JSON.stringify(defaults))
  } catch {
    // ignore storage quota/privacy mode errors
  }
}

export function loadDeviceHistory(): SearchHistoryEntry[] {
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as SearchHistoryEntry[]) : []
  } catch {
    return []
  }
}

export function saveDeviceHistory(entries: SearchHistoryEntry[]): void {
  try {
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(entries.slice(0, MAX_LOCAL_HISTORY)))
  } catch {
    // ignore storage quota/privacy mode errors
  }
}

export function mergeHistoryLists(
  localItems: SearchHistoryEntry[],
  serverItems: SearchHistoryEntry[],
): SearchHistoryEntry[] {
  const byId = new Map<string, SearchHistoryEntry>()
  for (const item of [...localItems, ...serverItems]) {
    if (item?.search_id && !byId.has(item.search_id)) {
      byId.set(item.search_id, item)
    }
  }
  return Array.from(byId.values())
    .sort((a, b) => (b.fetched_at || '').localeCompare(a.fetched_at || ''))
    .slice(0, MAX_LOCAL_HISTORY)
}
