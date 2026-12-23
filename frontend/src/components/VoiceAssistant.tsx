import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Behavior,
  GoogleGenAI,
  Modality,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
  type Session,
} from '@google/genai'
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Mic,
  MicOff,
  Send,
  Square,
  X,
} from 'lucide-react'
import { mintVoiceToken } from '../api'
import type { AppSettings, FlightOption, SearchRequest, SearchResponse } from '../types'
import { formatMoney } from '../utils/format'
import { PcmAudioPlayer, PcmMicRecorder } from '../utils/pcmAudio'

interface TranscriptEntry {
  id: string
  role: 'user' | 'assistant' | 'system'
  text: string
  streaming?: boolean
}

interface PendingVoiceSearch {
  callId?: string
  callName: string
  draft: SearchRequest
  assumedFields: string[]
}

interface VoiceAssistantProps {
  open: boolean
  onClose: () => void
  request: SearchRequest
  settings: AppSettings | null
  currentResult: SearchResponse | null
  onRunSearch: (nextRequest: SearchRequest) => Promise<SearchResponse>
}

const SEARCH_FLIGHTS_TOOL: FunctionDeclaration = {
  name: 'search_flights',
  description:
    'Propose a live deterministic Soarly flight search. The user will confirm the route, dates, passengers, and checked bag weight before it runs.',
  behavior: Behavior.NON_BLOCKING,
  parameters: {
    type: Type.OBJECT,
    properties: {
      origin: {
        type: Type.STRING,
        description: '3-letter IATA departure airport code, e.g. SHJ, DXB, LHR.',
      },
      destination: {
        type: Type.STRING,
        description: '3-letter IATA destination airport code, e.g. COK, BOM, IST.',
      },
      departure_date: {
        type: Type.STRING,
        description: 'Departure date in YYYY-MM-DD format.',
      },
      return_date: {
        type: Type.STRING,
        description: 'Return date in YYYY-MM-DD format. Omit for one-way trips.',
      },
      trip_type: {
        type: Type.STRING,
        description: 'Either "round-trip" or "one-way".',
      },
      adults: {
        type: Type.INTEGER,
        description: 'Number of adult passengers (1-9).',
      },
      cabin: {
        type: Type.STRING,
        description: 'Cabin class: economy, premium_economy, business, or first.',
      },
      required_checked_bag_kg: {
        type: Type.INTEGER,
        description: 'Checked baggage weight needed in kg (0, 15, 20, 25, or 30).',
      },
    },
    required: ['origin', 'destination', 'departure_date'],
  },
}

function getLocalDateContext(): { localIso: string; weekday: string; timeZone: string } {
  const now = new Date()
  const yyyy = now.getFullYear()
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const dd = String(now.getDate()).padStart(2, '0')
  const localIso = `${yyyy}-${mm}-${dd}`
  const weekday = now.toLocaleDateString('en-US', { weekday: 'long' })
  let timeZone = 'local time'
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || timeZone
  } catch {
    // ignore
  }
  return { localIso, weekday, timeZone }
}

function formatShortChipDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  const parts = iso.split('-').map(Number)
  if (parts.length !== 3 || parts.some(Number.isNaN)) return iso
  const dt = new Date(parts[0], parts[1] - 1, parts[2])
  return dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

function formatBagStatus(opt: FlightOption): string {
  const tc = opt.true_cost
  if (tc.bag_included_checked_kg && tc.bag_included_checked_kg > 0) {
    return `${tc.bag_included_checked_kg} kg included`
  }
  if (tc.bag_fee_verified_live && tc.estimated_bag_fee > 0) {
    return `Bag +${formatMoney(tc.estimated_bag_fee, tc.base_fare_currency)}`
  }
  return 'Bag price unknown'
}

function summarizeResultsForLiveModel(res: SearchResponse): Record<string, unknown> {
  return {
    route: `${res.request.origin} to ${res.request.destination}`,
    trip_type: res.request.trip_type,
    departure_date: res.request.departure_date,
    return_date: res.request.return_date,
    adults: res.request.adults,
    currency: res.request.currency,
    best_overall_summary: res.recommendations.best_overall_summary,
    what_to_watch: res.recommendations.what_to_watch,
    top_options: res.top_options.slice(0, 5).map((opt) => ({
      rank: opt.rank,
      airlines: opt.airlines.join(' + '),
      route: opt.route_label,
      base_fare: opt.true_cost.base_fare,
      estimated_true_total: opt.true_cost.estimated_true_total,
      verified_subtotal: opt.true_cost.verified_subtotal,
      currency: opt.true_cost.base_fare_currency,
      bag_included_checked_kg: opt.true_cost.bag_included_checked_kg,
      bag_fee_verified_live: opt.true_cost.bag_fee_verified_live,
      bag_fee_note: opt.true_cost.bag_fee_note,
      ground_transfer_cost: opt.true_cost.ground_transfer_cost,
      stops: opt.total_stops,
      duration_minutes: opt.total_duration_minutes,
      transfer_risk_level: opt.transfer_risk?.level ?? 'low',
      transfer_risk_summary: opt.transfer_risk?.summary ?? 'Protected single-ticket itinerary.',
      not_included: opt.true_cost.not_included,
    })),
  }
}

function buildSystemInstruction(
  request: SearchRequest,
  settings: AppSettings | null,
  currentResult: SearchResponse | null,
): string {
  const { localIso, weekday, timeZone } = getLocalDateContext()
  const homeAirport = settings?.defaults?.origin || request.origin || 'SHJ'
  const currency = request.currency || settings?.defaults?.currency || 'AED'

  const base = [
    'You are Soarly, a concise, calm flight-search voice assistant.',
    `Today is ${weekday}, ${localIso} (${timeZone}). Resolve relative dates like "tomorrow" or "next Thursday" strictly from this local date and time zone.`,
    `User default home airport is ${homeAirport}, preferred currency is ${currency}.`,
    'Your job is strictly limited to two things:',
    '1. Proposing live flight searches via the search_flights tool when the user asks for flights (the user will review and confirm the route, dates, passengers, and bag weight before it runs).',
    '2. Explaining already-retrieved Soarly flight results clearly in plain English (fares, checked bag rules, airport transfer costs, and connection risks).',
    'Hard rules:',
    '- Never invent flight prices, schedules, or baggage fees. Only state numbers present in tool results or the current search context.',
    '- When baggage price is unknown or missing, say so plainly.',
    '- Keep spoken replies brief and natural (2 to 4 short sentences) unless the user asks for full details.',
  ].join('\n')

  if (!currentResult) {
    return base
  }

  return `${base}\n\nCurrent flight search results on screen (verified JSON):\n${JSON.stringify(
    summarizeResultsForLiveModel(currentResult),
  )}`
}

export function VoiceAssistant({
  open,
  onClose,
  request,
  settings,
  currentResult,
  onRunSearch,
}: VoiceAssistantProps) {
  const [status, setStatus] = useState<'idle' | 'connecting' | 'live' | 'searching' | 'error'>('idle')
  const [muted, setMuted] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [micLevel, setMicLevel] = useState(0)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [textInput, setTextInput] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [editingPending, setEditingPending] = useState(false)
  const [pendingSearch, setPendingSearch] = useState<PendingVoiceSearch | null>(null)
  const [transcripts, setTranscripts] = useState<TranscriptEntry[]>([])

  const sessionRef = useRef<Session | null>(null)
  const recorderRef = useRef<PcmMicRecorder | null>(null)
  const playerRef = useRef<PcmAudioPlayer | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const lastInjectedSearchIdRef = useRef<string | null>(null)

  const appendTranscriptDelta = useCallback((role: 'user' | 'assistant', delta: string) => {
    if (!delta) return
    setTranscripts((prev) => {
      const last = prev[prev.length - 1]
      if (last && last.role === role && last.streaming) {
        return [...prev.slice(0, -1), { ...last, text: `${last.text}${delta}` }]
      }
      return [
        ...prev,
        {
          id: `${role}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role,
          text: delta.trimStart(),
          streaming: true,
        },
      ]
    })
  }, [])

  const finalizeStreamingTurns = useCallback(() => {
    setTranscripts((prev) =>
      prev.map((item) => (item.streaming ? { ...item, streaming: false } : item)),
    )
  }, [])

  const addSystemNote = useCallback((text: string) => {
    setTranscripts((prev) => [
      ...prev,
      {
        id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'system',
        text,
      },
    ])
  }, [])

  const disconnect = useCallback(async () => {
    const session = sessionRef.current
    sessionRef.current = null
    if (session) {
      try {
        session.sendRealtimeInput({ audioStreamEnd: true })
      } catch {
        // ignore if already closing
      }
      try {
        session.close()
      } catch {
        // ignore close errors
      }
    }
    if (recorderRef.current) {
      await recorderRef.current.stop()
      recorderRef.current = null
    }
    if (playerRef.current) {
      await playerRef.current.close()
      playerRef.current = null
    }
    setSpeaking(false)
    setMicLevel(0)
    setMuted(false)
    setPendingSearch(null)
    setEditingPending(false)
    setStatus('idle')
  }, [])

  const handleClosePanel = useCallback(() => {
    void disconnect()
    onClose()
    window.requestAnimationFrame(() => {
      returnFocusRef.current?.focus()
    })
  }, [disconnect, onClose])

  // Focus management + Escape to close
  useEffect(() => {
    if (!open) return
    returnFocusRef.current = document.activeElement as HTMLElement | null
    window.requestAnimationFrame(() => {
      panelRef.current?.focus()
    })

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        handleClosePanel()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, handleClosePanel])

  useEffect(() => {
    if (!open && status !== 'idle') {
      void disconnect()
    }
  }, [open, status, disconnect])

  useEffect(() => {
    return () => {
      void disconnect()
    }
  }, [disconnect])

  // Auto-scroll transcript list
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [transcripts, pendingSearch])

  // Keep live session synced if user runs a search outside the panel
  useEffect(() => {
    const session = sessionRef.current
    if (!session || status !== 'live' || !currentResult) return
    if (lastInjectedSearchIdRef.current === currentResult.search_id) return
    lastInjectedSearchIdRef.current = currentResult.search_id
    try {
      session.sendClientContent({
        turns: [
          {
            role: 'user',
            parts: [
              {
                text: `Updated flight results now on screen: ${JSON.stringify(
                  summarizeResultsForLiveModel(currentResult),
                )}`,
              },
            ],
          },
        ],
        turnComplete: false,
      })
    } catch {
      // ignore if session closed
    }
  }, [currentResult, status])

  const handleServerMessage = useCallback(
    (msg: LiveServerMessage) => {
      const content = msg.serverContent
      if (content) {
        if (content.interrupted) {
          playerRef.current?.interrupt()
          finalizeStreamingTurns()
        }

        if (content.modelTurn?.parts) {
          for (const part of content.modelTurn.parts) {
            if (part.inlineData?.data) {
              void playerRef.current?.enqueueBase64Pcm24k(part.inlineData.data)
            }
          }
        }

        if (content.inputTranscription?.text) {
          appendTranscriptDelta('user', content.inputTranscription.text)
        }
        if (content.outputTranscription?.text) {
          appendTranscriptDelta('assistant', content.outputTranscription.text)
        }
        if (content.turnComplete) {
          finalizeStreamingTurns()
        }
      }

      const calls = msg.toolCall?.functionCalls
      if (calls && calls.length > 0) {
        for (const call of calls) {
          if (call.name !== 'search_flights') continue
          const args = (call.args ?? {}) as Record<string, unknown>
          const assumedFields: string[] = []

          const rawOrigin = typeof args.origin === 'string' && args.origin.trim() ? args.origin : null
          if (!rawOrigin) assumedFields.push('origin')
          const origin = String(rawOrigin || request.origin || settings?.defaults?.origin || 'SHJ')
            .trim()
            .toUpperCase()
            .slice(0, 3)

          const rawDest =
            typeof args.destination === 'string' && args.destination.trim() ? args.destination : null
          if (!rawDest) assumedFields.push('destination')
          const destination = String(rawDest || request.destination || '')
            .trim()
            .toUpperCase()
            .slice(0, 3)

          const rawDep =
            typeof args.departure_date === 'string' && args.departure_date.trim()
              ? args.departure_date.trim()
              : null
          if (!rawDep) assumedFields.push('departure date')
          const departureDate = rawDep || request.departure_date

          const rawReturn =
            typeof args.return_date === 'string' && args.return_date.trim()
              ? args.return_date.trim()
              : null
          const tripType: SearchRequest['trip_type'] =
            args.trip_type === 'one-way' || !rawReturn ? 'one-way' : 'round-trip'

          const hasAdults = typeof args.adults === 'number' && args.adults >= 1 && args.adults <= 9
          if (!hasAdults) assumedFields.push('passengers')
          const adults = hasAdults ? Math.round(args.adults as number) : request.adults

          const cabinVal = typeof args.cabin === 'string' ? args.cabin : request.cabin
          const cabin: SearchRequest['cabin'] =
            cabinVal === 'premium_economy' || cabinVal === 'business' || cabinVal === 'first'
              ? cabinVal
              : 'economy'

          const hasBag = typeof args.required_checked_bag_kg === 'number'
          if (!hasBag) assumedFields.push('baggage')
          const bagKg = hasBag
            ? Math.max(0, Math.min(40, Math.round(args.required_checked_bag_kg as number)))
            : request.baggage_kg

          const draft: SearchRequest = {
            ...request,
            origin,
            destination,
            trip_type: tripType,
            departure_date: departureDate,
            return_date: tripType === 'round-trip' ? rawReturn : null,
            adults,
            cabin,
            baggage_kg: bagKg,
          }

          setEditingPending(false)
          setPendingSearch({
            callId: call.id,
            callName: call.name,
            draft,
            assumedFields,
          })
        }
      }
    },
    [request, settings, appendTranscriptDelta, finalizeStreamingTurns],
  )

  const handleConfirmPendingSearch = useCallback(async () => {
    if (!pendingSearch) return
    const { callId, callName, draft } = pendingSearch
    setPendingSearch(null)
    setEditingPending(false)
    setStatus('searching')
    addSystemNote(`Searching ${draft.origin} → ${draft.destination} (${draft.departure_date})…`)

    try {
      const res = await onRunSearch(draft)
      lastInjectedSearchIdRef.current = res.search_id
      setStatus('live')
      const summary = summarizeResultsForLiveModel(res)
      addSystemNote(
        `Found ${res.top_options.length} ranked option${res.top_options.length === 1 ? '' : 's'} for ${draft.origin} → ${draft.destination}`,
      )
      sessionRef.current?.sendToolResponse({
        functionResponses: [
          {
            id: callId,
            name: callName,
            response: { result: summary },
          },
        ],
      })
    } catch (err) {
      setStatus('live')
      const detail = err instanceof Error ? err.message : 'Search failed'
      addSystemNote(`Search error: ${detail}`)
      sessionRef.current?.sendToolResponse({
        functionResponses: [
          {
            id: callId,
            name: callName,
            response: { error: detail },
          },
        ],
      })
    }
  }, [pendingSearch, onRunSearch, addSystemNote])

  const handleCancelPendingSearch = useCallback(() => {
    if (!pendingSearch) return
    const { callId, callName } = pendingSearch
    setPendingSearch(null)
    setEditingPending(false)
    sessionRef.current?.sendToolResponse({
      functionResponses: [
        {
          id: callId,
          name: callName,
          response: { cancelled: true, message: 'User cancelled the proposed search.' },
        },
      ],
    })
  }, [pendingSearch])

  const startMicCapture = useCallback(async () => {
    try {
      const recorder = new PcmMicRecorder()
      await recorder.start(
        (base64Pcm16k) => {
          if (!sessionRef.current) return
          try {
            sessionRef.current.sendRealtimeInput({
              audio: {
                data: base64Pcm16k,
                mimeType: 'audio/pcm;rate=16000',
              },
            })
          } catch {
            // ignore transient send errors while closing
          }
        },
        (level) => {
          setMicLevel(level)
        },
      )
      recorderRef.current = recorder
      setMuted(false)
    } catch (micErr) {
      setMuted(true)
      setMicLevel(0)
      addSystemNote(
        micErr instanceof Error
          ? `Microphone off (${micErr.message}). You can type below.`
          : 'Microphone unavailable. You can type below.',
      )
    }
  }, [addSystemNote])

  const startLiveSession = useCallback(
    async (opts: { withMic?: boolean } = {}) => {
      const withMic = opts.withMic ?? true
      setErrorMsg(null)
      setStatus('connecting')

      try {
        // Unlock audio playback directly inside the user's tap gesture (required on iOS Safari PWA)
        const player = new PcmAudioPlayer((isSpeaking) => setSpeaking(isSpeaking))
        await player.ensureContext()
        playerRef.current = player

        const { token, model } = await mintVoiceToken()

        const ai = new GoogleGenAI({
          apiKey: token,
          httpOptions: { apiVersion: 'v1alpha' },
        })

        lastInjectedSearchIdRef.current = currentResult?.search_id ?? null

        const session = await ai.live.connect({
          model,
          config: {
            responseModalities: [Modality.AUDIO],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            systemInstruction: {
              parts: [
                {
                  text: buildSystemInstruction(request, settings, currentResult),
                },
              ],
            },
            tools: [{ functionDeclarations: [SEARCH_FLIGHTS_TOOL] }],
          },
          callbacks: {
            onopen: () => {
              setStatus('live')
            },
            onmessage: (msg) => {
              handleServerMessage(msg)
            },
            onerror: () => {
              setErrorMsg('Live connection interrupted. Try again in a moment.')
              setStatus('error')
            },
            onclose: () => {
              setStatus((prev) => (prev === 'error' ? prev : 'idle'))
              setSpeaking(false)
              setMicLevel(0)
            },
          },
        })

        sessionRef.current = session

        if (withMic) {
          await startMicCapture()
        } else {
          setMuted(true)
          setMicLevel(0)
        }
      } catch (err) {
        await disconnect()
        const msg = err instanceof Error ? err.message : 'Live voice chat is unavailable right now.'
        setErrorMsg(msg)
        setStatus('error')
      }
    },
    [request, settings, currentResult, handleServerMessage, disconnect, startMicCapture],
  )

  const handleToggleMute = async () => {
    if (muted && !recorderRef.current) {
      await startMicCapture()
      return
    }
    const next = !muted
    setMuted(next)
    if (next) setMicLevel(0)
    recorderRef.current?.setMuted(next)
    if (next && sessionRef.current) {
      try {
        sessionRef.current.sendRealtimeInput({ audioStreamEnd: true })
      } catch {
        // ignore
      }
    }
  }

  const handleStopSpeaking = () => {
    playerRef.current?.interrupt()
    finalizeStreamingTurns()
  }

  const sendTextMessage = async (cleanText: string) => {
    if (!cleanText) return
    if (!sessionRef.current) {
      await startLiveSession({ withMic: false })
    }
    if (!sessionRef.current) return
    finalizeStreamingTurns()
    setTranscripts((prev) => [
      ...prev,
      {
        id: `user-${Date.now()}`,
        role: 'user',
        text: cleanText,
      },
    ])
    try {
      sessionRef.current.sendRealtimeInput({ text: cleanText })
    } catch {
      setErrorMsg('Session closed. Send again or tap Start to reconnect.')
    }
  }

  const handleSendText = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = textInput.trim()
    if (!clean || status === 'connecting') return
    setTextInput('')
    void sendTextMessage(clean)
  }

  if (!open) return null

  const isConnected = status === 'live' || status === 'searching'
  const liveState =
    status === 'connecting'
      ? 'connecting'
      : status === 'searching'
        ? 'searching'
        : status === 'live'
          ? speaking
            ? 'speaking'
            : 'listening'
          : 'idle'

  const statusLabel =
    status === 'connecting'
      ? 'Connecting…'
      : status === 'searching'
        ? 'Searching flights…'
        : status === 'live'
          ? speaking
            ? 'Speaking'
            : muted
              ? 'Mic muted'
              : 'Listening'
          : 'Ask Soarly'

  const statusSubtitle = isConnected
    ? speaking
      ? 'Tap Stop to interrupt'
      : muted
        ? 'Type above or unmute'
        : 'Speak or type above'
    : 'Voice or text flight search'

  const quickPrompts = currentResult
    ? [
        'Which option actually includes a checked bag?',
        'Why did the top flight rank first?',
      ]
    : [
        'Cheapest to Kochi including a 20 kg bag',
        'Avoid risky layovers to London next month',
      ]

  const latestEntry = transcripts[transcripts.length - 1] ?? null
  const topPick = currentResult?.top_options?.[0] ?? null

  // Dynamic bar heights driven by live mic volume when listening & unmuted
  const barScales =
    liveState === 'listening' && !muted
      ? [
          Math.max(0.25, Math.min(1, 0.25 + micLevel * 0.85)),
          Math.max(0.3, Math.min(1, 0.3 + micLevel * 1.15)),
          Math.max(0.25, Math.min(1, 0.25 + micLevel * 0.95)),
          Math.max(0.25, Math.min(1, 0.25 + micLevel * 0.75)),
        ]
      : null

  return (
    <div
      ref={panelRef}
      tabIndex={-1}
      role="dialog"
      aria-label="Ask Soarly voice and text assistant"
      className="pointer-events-none fixed inset-x-3.5 bottom-[max(0.875rem,env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-md flex-col justify-end gap-2.5 outline-none min-[900px]:inset-x-auto min-[900px]:bottom-6 min-[900px]:right-6 min-[900px]:top-20 min-[900px]:mx-0 min-[900px]:w-[388px] min-[900px]:max-w-none"
    >
      {/* Floating Card (Bottom sheet on mobile, right side panel on desktop) */}
      <div className="pointer-events-auto flex max-h-[64dvh] flex-col overflow-hidden rounded-[20px] border border-[#CBE9FD]/75 bg-white/96 text-[#03195B] shadow-[0_16px_42px_rgba(2,15,58,0.18)] backdrop-blur-md min-[900px]:max-h-full min-[900px]:flex-1">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E4DFD8]/80 px-4 py-2">
          <span className="text-sm font-semibold text-[#03195B]">
            {latestEntry
              ? latestEntry.role === 'user'
                ? 'You'
                : latestEntry.role === 'assistant'
                  ? 'Soarly'
                  : 'Update'
              : 'Ask Soarly'}
          </span>

          <div className="flex items-center gap-1">
            {transcripts.length > 1 && (
              <button
                type="button"
                onClick={() => setExpanded((prev) => !prev)}
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-1 rounded-[8px] px-3 text-xs font-medium text-[#4B5E8C] transition-colors hover:bg-[#F3EFEA] hover:text-[#03195B]"
              >
                {expanded ? (
                  <>
                    Compact
                    <ChevronDown className="h-4 w-4" strokeWidth={1.5} />
                  </>
                ) : (
                  <>
                    History ({transcripts.length})
                    <ChevronUp className="h-4 w-4" strokeWidth={1.5} />
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Content */}
        <div
          ref={scrollRef}
          aria-live="polite"
          className="flex-1 space-y-3 overflow-y-auto px-4 py-3.5"
        >
          {errorMsg && (
            <div
              role="alert"
              className="rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-sm leading-relaxed text-[#991B1B]"
            >
              {errorMsg}
            </div>
          )}

          {/* Compact Result Card when live results exist */}
          {topPick && currentResult && (
            <div className="space-y-2.5 rounded-[16px] border border-[#E4DFD8] bg-[#FBF9F6] p-3.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-[#03195B]">
                    {topPick.airlines.join(' + ')}
                  </div>
                  <div className="font-mono text-xs text-[#5C6784] tabular-nums">
                    {topPick.route_label}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="font-mono text-base font-semibold text-[#03195B] tabular-nums">
                    {formatMoney(
                      topPick.true_cost.estimated_true_total,
                      topPick.true_cost.base_fare_currency,
                    )}
                  </div>
                  <div className="text-xs text-[#5C6784]">True total</div>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5 text-xs">
                <span className="rounded-[8px] border border-[#E4DFD8] bg-white px-2.5 py-1 font-medium text-[#03195B]">
                  {formatBagStatus(topPick)}
                </span>
                <span className="rounded-[8px] border border-[#E4DFD8] bg-white px-2.5 py-1 text-[#4B5E8C] tabular-nums">
                  {topPick.true_cost.ground_transfer_cost > 0
                    ? `Transfer ${formatMoney(topPick.true_cost.ground_transfer_cost, topPick.true_cost.base_fare_currency)}`
                    : 'No transfer'}
                </span>
                <span
                  className={`rounded-[8px] px-2.5 py-1 font-medium ${
                    topPick.transfer_risk?.level === 'high'
                      ? 'bg-[#FEF2F2] text-[#991B1B]'
                      : topPick.transfer_risk?.level === 'moderate'
                        ? 'bg-[#FFF6EE] text-[#9A4100]'
                        : 'bg-[#ECFDF3] text-[#0F6B43]'
                  }`}
                >
                  {topPick.transfer_risk?.level === 'high'
                    ? 'High risk'
                    : topPick.transfer_risk?.level === 'moderate'
                      ? 'Moderate risk'
                      : 'Protected'}
                </span>
              </div>

              <button
                type="button"
                onClick={handleClosePanel}
                className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-[12px] border border-[#03195B]/12 bg-white px-3 text-sm font-medium text-[#03195B] transition-colors hover:border-[#FFA45C] hover:bg-[#FFF6EE]"
              >
                <span>View all {currentResult.top_options.length} options</span>
                <ArrowRight className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>
          )}

          {/* Empty state prompts */}
          {!errorMsg && transcripts.length === 0 && !pendingSearch && (
            <div className="space-y-2.5">
              <p className="text-sm leading-relaxed text-[#4B5E8C]">
                {currentResult
                  ? 'Ask about baggage rules, transfer costs, or layover risk.'
                  : 'Type a trip below, tap a prompt, or press Start to talk.'}
              </p>
              <div className="space-y-2">
                {quickPrompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={status === 'connecting'}
                    onClick={() => void sendTextMessage(prompt)}
                    className="block min-h-[44px] w-full cursor-pointer rounded-[12px] border border-[#E4DFD8] bg-[#FBF9F6] px-3.5 py-2.5 text-left text-sm text-[#03195B] transition-colors hover:border-[#FFA45C] hover:bg-[#FFF6EE] disabled:opacity-50"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Latest reply (compact) */}
          {!errorMsg && transcripts.length > 0 && !expanded && latestEntry && (
            <p className="text-sm leading-relaxed text-[#03195B]">{latestEntry.text}</p>
          )}

          {/* Full history (expanded) */}
          {!errorMsg && transcripts.length > 0 && expanded && (
            <div className="space-y-2.5">
              {transcripts.map((entry) => {
                if (entry.role === 'system') {
                  return (
                    <div key={entry.id} className="text-center font-mono text-xs text-[#5C6784]">
                      {entry.text}
                    </div>
                  )
                }
                const isUser = entry.role === 'user'
                return (
                  <div
                    key={entry.id}
                    className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[88%] rounded-[12px] px-3.5 py-2.5 text-sm leading-relaxed ${
                        isUser
                          ? 'bg-[#03195B] text-white'
                          : 'border border-[#E4DFD8] bg-[#FBF9F6] text-[#03195B]'
                      }`}
                    >
                      {entry.text}
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {/* Confirmable / Editable Pending Search Chips */}
          {pendingSearch && (
            <div className="space-y-3 rounded-[16px] border border-[#FFA45C]/65 bg-[#FFF6EE] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#03195B]">
                  Confirm search details
                </span>
                <button
                  type="button"
                  onClick={() => setEditingPending((prev) => !prev)}
                  className="inline-flex min-h-[36px] cursor-pointer items-center px-2 text-xs font-medium text-[#9A4100] underline-offset-2 hover:underline"
                >
                  {editingPending ? 'Done editing' : 'Edit'}
                </button>
              </div>

              {!editingPending ? (
                <div className="flex flex-wrap gap-1.5 text-sm font-medium text-[#03195B]">
                  <span className="rounded-[8px] border border-[#E4DFD8] bg-white px-2.5 py-1 font-mono tabular-nums">
                    {pendingSearch.draft.origin} → {pendingSearch.draft.destination || '???'}
                  </span>
                  <span className="rounded-[8px] border border-[#E4DFD8] bg-white px-2.5 py-1 tabular-nums">
                    {formatShortChipDate(pendingSearch.draft.departure_date)}
                    {pendingSearch.draft.trip_type === 'round-trip' && pendingSearch.draft.return_date
                      ? ` – ${formatShortChipDate(pendingSearch.draft.return_date)}`
                      : ' (One way)'}
                  </span>
                  <span className="rounded-[8px] border border-[#E4DFD8] bg-white px-2.5 py-1 tabular-nums">
                    {pendingSearch.draft.adults} adult{pendingSearch.draft.adults === 1 ? '' : 's'}
                  </span>
                  <span className="rounded-[8px] border border-[#E4DFD8] bg-white px-2.5 py-1 tabular-nums">
                    {pendingSearch.draft.baggage_kg} kg bag
                  </span>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <label className="space-y-1">
                    <span className="text-xs text-[#5C6784]">From</span>
                    <input
                      type="text"
                      maxLength={3}
                      value={pendingSearch.draft.origin}
                      onChange={(e) =>
                        setPendingSearch((prev) =>
                          prev
                            ? {
                                ...prev,
                                draft: { ...prev.draft, origin: e.target.value.toUpperCase() },
                              }
                            : null,
                        )
                      }
                      className="min-h-[44px] w-full rounded-[8px] border border-[#E4DFD8] bg-white px-2.5 font-mono text-sm uppercase text-[#03195B]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs text-[#5C6784]">To</span>
                    <input
                      type="text"
                      maxLength={3}
                      value={pendingSearch.draft.destination}
                      onChange={(e) =>
                        setPendingSearch((prev) =>
                          prev
                            ? {
                                ...prev,
                                draft: { ...prev.draft, destination: e.target.value.toUpperCase() },
                              }
                            : null,
                        )
                      }
                      className="min-h-[44px] w-full rounded-[8px] border border-[#E4DFD8] bg-white px-2.5 font-mono text-sm uppercase text-[#03195B]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs text-[#5C6784]">Depart</span>
                    <input
                      type="date"
                      value={pendingSearch.draft.departure_date}
                      onChange={(e) =>
                        setPendingSearch((prev) =>
                          prev
                            ? { ...prev, draft: { ...prev.draft, departure_date: e.target.value } }
                            : null,
                        )
                      }
                      className="min-h-[44px] w-full rounded-[8px] border border-[#E4DFD8] bg-white px-2 text-sm text-[#03195B]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs text-[#5C6784]">Return</span>
                    <input
                      type="date"
                      value={pendingSearch.draft.return_date ?? ''}
                      onChange={(e) =>
                        setPendingSearch((prev) =>
                          prev
                            ? {
                                ...prev,
                                draft: {
                                  ...prev.draft,
                                  return_date: e.target.value || null,
                                  trip_type: e.target.value ? 'round-trip' : 'one-way',
                                },
                              }
                            : null,
                        )
                      }
                      className="min-h-[44px] w-full rounded-[8px] border border-[#E4DFD8] bg-white px-2 text-sm text-[#03195B]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs text-[#5C6784]">Adults</span>
                    <input
                      type="number"
                      min={1}
                      max={9}
                      value={pendingSearch.draft.adults}
                      onChange={(e) =>
                        setPendingSearch((prev) =>
                          prev
                            ? {
                                ...prev,
                                draft: {
                                  ...prev.draft,
                                  adults: Math.max(1, Math.min(9, Number(e.target.value) || 1)),
                                },
                              }
                            : null,
                        )
                      }
                      className="min-h-[44px] w-full rounded-[8px] border border-[#E4DFD8] bg-white px-2.5 text-sm tabular-nums text-[#03195B]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs text-[#5C6784]">Checked bag (kg)</span>
                    <input
                      type="number"
                      min={0}
                      max={40}
                      step={5}
                      value={pendingSearch.draft.baggage_kg}
                      onChange={(e) =>
                        setPendingSearch((prev) =>
                          prev
                            ? {
                                ...prev,
                                draft: {
                                  ...prev.draft,
                                  baggage_kg: Math.max(0, Math.min(40, Number(e.target.value) || 0)),
                                },
                              }
                            : null,
                        )
                      }
                      className="min-h-[44px] w-full rounded-[8px] border border-[#E4DFD8] bg-white px-2.5 text-sm tabular-nums text-[#03195B]"
                    />
                  </label>
                </div>
              )}

              {pendingSearch.assumedFields.length > 0 && (
                <p className="text-xs text-[#5C6784]">
                  Filled from defaults: {pendingSearch.assumedFields.join(', ')}.
                </p>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={
                    pendingSearch.draft.origin.length !== 3 ||
                    pendingSearch.draft.destination.length !== 3 ||
                    !pendingSearch.draft.departure_date
                  }
                  onClick={() => void handleConfirmPendingSearch()}
                  className="inline-flex min-h-[44px] flex-1 cursor-pointer items-center justify-center rounded-[12px] bg-[#FFA45C] px-4 text-sm font-semibold text-[#03195B] transition-colors hover:bg-[#F59347] disabled:opacity-40"
                >
                  Run search
                </button>
                <button
                  type="button"
                  onClick={handleCancelPendingSearch}
                  className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-[12px] border border-[#E4DFD8] bg-white px-4 text-sm font-medium text-[#4B5E8C] transition-colors hover:bg-[#F3EFEA]"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Always-available text input (type without starting mic!) */}
        <form
          onSubmit={handleSendText}
          className="flex items-center gap-2 border-t border-[#E4DFD8]/80 bg-[#FBF9F6] px-3.5 py-2.5"
        >
          <input
            type="text"
            value={textInput}
            onChange={(e) => setTextInput(e.target.value)}
            placeholder={isConnected ? 'Type a follow-up…' : 'Ask or type a route…'}
            aria-label="Message Ask Soarly"
            className="min-h-[44px] min-w-0 flex-1 rounded-[12px] border border-[#03195B]/12 bg-white px-3.5 text-sm text-[#03195B] placeholder:text-[#5C6784] focus:border-[#03195B] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!textInput.trim() || status === 'connecting'}
            aria-label="Send message"
            className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-[12px] bg-[#03195B] text-white transition-colors hover:bg-[#0B2CB1] disabled:opacity-40"
          >
            <Send className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </form>
      </div>

      {/* Floating Hero-Sky Glass Live Pill with Drifting Clouds */}
      <div
        data-live-state={liveState}
        className="soar-live-pill pointer-events-auto relative flex min-h-[64px] shrink-0 items-center overflow-hidden rounded-full border border-[#CBE9FD]/35 py-2 pl-4 pr-2.5 text-white"
      >
        <span aria-hidden="true" className="soar-live-cloud soar-live-cloud-royal" />
        <span aria-hidden="true" className="soar-live-cloud soar-live-cloud-mist" />

        <div className="relative z-10 flex w-full items-center justify-between gap-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-3 text-left">
            {/* 4-bar waveform: driven by live mic volume when listening, animated when speaking */}
            <span className="inline-flex h-5 shrink-0 items-center gap-[3px]" aria-hidden="true">
              {[
                { h: 'h-2.5', color: 'bg-[#FFA45C]', delay: '0ms' },
                { h: 'h-4', color: 'bg-white', delay: '150ms' },
                { h: 'h-3', color: 'bg-[#CBE9FD]', delay: '300ms' },
                { h: 'h-3.5', color: 'bg-white', delay: '220ms' },
              ].map((bar, idx) => (
                <span
                  key={idx}
                  className={`${bar.h} w-[3px] rounded-full ${bar.color} ${
                    barScales ? 'transition-transform duration-75' : 'soar-eq-bar'
                  }`}
                  style={
                    barScales
                      ? { transform: `scaleY(${barScales[idx].toFixed(2)})` }
                      : { animationDelay: bar.delay }
                  }
                />
              ))}
            </span>

            <div className="min-w-0" role="status" aria-live="polite">
              <div className="truncate text-sm font-medium text-white drop-shadow-[0_1px_2px_rgba(2,15,58,0.6)]">
                {statusLabel}
              </div>
              <div className="truncate text-xs text-white/90 drop-shadow-[0_1px_2px_rgba(2,15,58,0.6)]">
                {statusSubtitle}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {isConnected ? (
              <>
                {speaking && (
                  <button
                    type="button"
                    onClick={handleStopSpeaking}
                    aria-label="Stop speaking"
                    className="inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-full border border-white/30 bg-[#020F3A]/55 px-3.5 text-xs font-medium text-white backdrop-blur-xs transition-colors hover:bg-[#020F3A]/75"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" strokeWidth={1.5} />
                    <span>Stop</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleToggleMute()}
                  aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
                  className={`flex h-11 w-11 cursor-pointer items-center justify-center rounded-full border backdrop-blur-xs transition-colors ${
                    muted
                      ? 'border-[#CBE9FD]/45 bg-white/20 text-white'
                      : 'border-[#CBE9FD]/25 bg-[#020F3A]/40 text-white hover:bg-[#020F3A]/60'
                  }`}
                >
                  {muted ? (
                    <MicOff className="h-4 w-4" strokeWidth={1.5} />
                  ) : (
                    <Mic className="h-4 w-4" strokeWidth={1.5} />
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleClosePanel}
                  aria-label="End live session"
                  className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full bg-[#DC2626] text-white transition-colors hover:bg-[#B91C1C]"
                >
                  <X className="h-4 w-4" strokeWidth={1.5} />
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  disabled={status === 'connecting'}
                  onClick={() => void startLiveSession({ withMic: true })}
                  className="inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-full bg-[#FFA45C] px-4 text-sm font-semibold text-[#03195B] transition-colors hover:bg-[#F59347] disabled:opacity-50"
                >
                  <Mic className="h-4 w-4" strokeWidth={1.5} />
                  Start
                </button>

                <button
                  type="button"
                  onClick={handleClosePanel}
                  aria-label="Close Ask Soarly"
                  className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full border border-[#CBE9FD]/25 bg-[#020F3A]/45 text-white transition-colors hover:bg-[#020F3A]/70"
                >
                  <X className="h-4 w-4" strokeWidth={1.5} />
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
