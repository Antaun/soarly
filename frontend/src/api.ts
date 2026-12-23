import type {
  AirlineItem,
  AirportItem,
  AppSettings,
  BaggagePolicyItem,
  BookingPlatformPrice,
  FareAlert,
  FareAlertCreate,
  FareAlertUpdate,
  FlightOption,
  ProgressStep,
  SearchHistoryEntry,
  SearchRequest,
  SearchResponse,
} from './types'

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  })
  if (!res.ok) {
    let detail = `HTTP ${res.status}`
    try {
      const body = await res.json()
      if (body?.detail) detail = body.detail
    } catch {
      // ignore
    }
    throw new Error(detail)
  }
  return res.json() as Promise<T>
}

export async function fetchAuthStatus(): Promise<{ required: boolean; unlocked: boolean }> {
  return jsonFetch<{ required: boolean; unlocked: boolean }>('/api/auth/status')
}

export async function unlockWithPasscode(
  code: string,
): Promise<{ ok: boolean; unlocked: boolean }> {
  return jsonFetch<{ ok: boolean; unlocked: boolean }>('/api/auth/unlock', {
    method: 'POST',
    body: JSON.stringify({ code }),
  })
}

export async function fetchAirports(q: string): Promise<AirportItem[]> {
  const data = await jsonFetch<{ items: AirportItem[] }>(
    `/api/airports?q=${encodeURIComponent(q)}&limit=12`,
  )
  return data.items
}

export async function fetchAirlines(q: string): Promise<AirlineItem[]> {
  const data = await jsonFetch<{ items: AirlineItem[] }>(
    `/api/airlines?q=${encodeURIComponent(q)}&limit=16`,
  )
  return data.items
}

export async function fetchBaggagePolicies(): Promise<BaggagePolicyItem[]> {
  const data = await jsonFetch<{ policies: BaggagePolicyItem[] }>('/api/baggage-policies')
  return data.policies
}

export async function fetchSettings(): Promise<AppSettings> {
  return jsonFetch<AppSettings>('/api/settings')
}

export async function saveSettings(settings: AppSettings): Promise<AppSettings> {
  return jsonFetch<AppSettings>('/api/settings', {
    method: 'PUT',
    body: JSON.stringify(settings),
  })
}

export async function testGeminiKey(apiKey: string): Promise<{ ok: boolean; message: string }> {
  return jsonFetch<{ ok: boolean; message: string }>('/api/settings/test-gemini', {
    method: 'POST',
    body: JSON.stringify({ api_key: apiKey }),
  })
}

export async function testDuffelToken(apiToken: string): Promise<{ ok: boolean; message: string }> {
  return jsonFetch<{ ok: boolean; message: string }>('/api/settings/test-duffel', {
    method: 'POST',
    body: JSON.stringify({ api_token: apiToken }),
  })
}

export async function testSerpApiKey(apiKey: string): Promise<{ ok: boolean; message: string }> {
  return jsonFetch<{ ok: boolean; message: string }>('/api/settings/test-serpapi', {
    method: 'POST',
    body: JSON.stringify({ api_key: apiKey }),
  })
}

export async function fetchHistory(): Promise<SearchHistoryEntry[]> {
  const data = await jsonFetch<{ items: SearchHistoryEntry[] }>('/api/history')
  return data.items
}

export async function deleteHistoryItem(searchId: string): Promise<SearchHistoryEntry[]> {
  const data = await jsonFetch<{ items: SearchHistoryEntry[] }>(
    `/api/history/${encodeURIComponent(searchId)}`,
    { method: 'DELETE' },
  )
  return data.items
}

export async function fetchAlerts(): Promise<FareAlert[]> {
  const data = await jsonFetch<{ items: FareAlert[] }>('/api/alerts')
  return data.items
}

export async function createAlert(payload: FareAlertCreate): Promise<FareAlert> {
  const data = await jsonFetch<{ item: FareAlert }>('/api/alerts', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return data.item
}

export async function updateAlert(alertId: string, patch: FareAlertUpdate): Promise<FareAlert> {
  const data = await jsonFetch<{ item: FareAlert }>(`/api/alerts/${encodeURIComponent(alertId)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  })
  return data.item
}

export async function checkAlertNow(alertId: string): Promise<FareAlert> {
  const data = await jsonFetch<{ item: FareAlert }>(
    `/api/alerts/${encodeURIComponent(alertId)}/check`,
    { method: 'POST' },
  )
  return data.item
}

export async function deleteAlertItem(alertId: string): Promise<FareAlert[]> {
  const data = await jsonFetch<{ items: FareAlert[] }>(
    `/api/alerts/${encodeURIComponent(alertId)}`,
    { method: 'DELETE' },
  )
  return data.items
}

export async function fetchFlightBookingOptions(
  opt: FlightOption,
  req: SearchRequest,
): Promise<{ options: BookingPlatformPrice[]; fetched_at: string }> {
  return jsonFetch<{ options: BookingPlatformPrice[]; fetched_at: string }>(
    '/api/flight/booking-options',
    {
      method: 'POST',
      body: JSON.stringify({
        origin_airport: opt.origin_airport,
        destination_airport: opt.destination_airport,
        departure_date: opt.departure_date,
        return_date: opt.return_date,
        adults: req.adults,
        cabin: req.cabin,
        currency: opt.true_cost.base_fare_currency || req.currency,
        outbound_legs: opt.outbound_legs,
        return_legs: opt.return_legs,
      }),
    },
  )
}

export async function streamFlightSearch(
  req: SearchRequest,
  onProgress: (step: ProgressStep) => void,
  signal?: AbortSignal,
): Promise<SearchResponse> {
  const res = await fetch('/api/search/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
    signal,
  })

  if (!res.ok || !res.body) {
    let detail = `Search failed (HTTP ${res.status})`
    try {
      const body = await res.json()
      if (body?.detail) detail = body.detail
    } catch {
      // ignore
    }
    throw new Error(detail)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let finalResult: SearchResponse | null = null

  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })

    const chunks = buffer.split('\n\n')
    buffer = chunks.pop() ?? ''

    for (const chunk of chunks) {
      if (!chunk.trim()) continue
      let eventType = 'message'
      let dataLine = ''
      for (const line of chunk.split('\n')) {
        if (line.startsWith('event:')) {
          eventType = line.slice(6).trim()
        } else if (line.startsWith('data:')) {
          dataLine += line.slice(5).trim()
        }
      }
      if (!dataLine) continue
      const parsed = JSON.parse(dataLine)
      if (eventType === 'step') {
        onProgress(parsed as ProgressStep)
      } else if (eventType === 'result') {
        finalResult = parsed as SearchResponse
      } else if (eventType === 'error') {
        throw new Error(parsed.detail || 'Search failed')
      }
    }
  }

  if (!finalResult) {
    throw new Error('Search stream ended without a final response.')
  }
  return finalResult
}

export interface VoiceTokenResponse {
  token: string
  model: string
  expires_at: string
  new_session_expires_at: string
}

export async function mintVoiceToken(): Promise<VoiceTokenResponse> {
  const res = await fetch('/api/voice/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  })
  if (!res.ok) {
    let detail = `Voice session unavailable (HTTP ${res.status})`
    try {
      const body = await res.json()
      if (body?.detail) detail = body.detail
    } catch {
      // ignore
    }
    throw new Error(detail)
  }
  return (await res.json()) as VoiceTokenResponse
}
