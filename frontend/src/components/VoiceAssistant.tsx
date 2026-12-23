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
  ChevronDown,
  ChevronUp,
  Keyboard,
  Mic,
  MicOff,
  Send,
  Settings,
  X,
} from 'lucide-react'
import { mintVoiceToken } from '../api'
import type { AppSettings, SearchRequest, SearchResponse } from '../types'
import { PcmAudioPlayer, PcmMicRecorder } from '../utils/pcmAudio'

interface TranscriptEntry {
  id: string
  role: 'user' | 'assistant' | 'system'
  text: string
  streaming?: boolean
}

interface VoiceAssistantProps {
  open: boolean
  onClose: () => void
  request: SearchRequest
  settings: AppSettings | null
  currentResult: SearchResponse | null
  onRunSearch: (nextRequest: SearchRequest) => Promise<SearchResponse>
  onOpenSettings: () => void
}

const SEARCH_FLIGHTS_TOOL: FunctionDeclaration = {
  name: 'search_flights',
  description:
    'Run a live deterministic Soarly flight search and return verified fares, baggage rules, airport transfers, and connection risks.',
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

interface PendingVoiceSearch {
  callId?: string
  callName: string
  draft: SearchRequest
  assumedFields: string[]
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
  onOpenSettings,
}: VoiceAssistantProps) {
  const [status, setStatus] = useState<'idle' | 'connecting' | 'live' | 'searching' | 'error'>('idle')
  const [muted, setMuted] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [missingKey, setMissingKey] = useState(false)
  const [textInput, setTextInput] = useState('')
  const [showKeyboard, setShowKeyboard] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [editingPending, setEditingPending] = useState(false)
  const [pendingSearch, setPendingSearch] = useState<PendingVoiceSearch | null>(null)
  const [transcripts, setTranscripts] = useState<TranscriptEntry[]>([])

  const sessionRef = useRef<Session | null>(null)
  const recorderRef = useRef<PcmMicRecorder | null>(null)
  const playerRef = useRef<PcmAudioPlayer | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const lastInjectedSearchIdRef = useRef<string | null>(null)

  const appendTranscriptDelta = useCallback((role: 'user' | 'assistant', delta: string) => {
    const clean = delta
    if (!clean) return
    setTranscripts((prev) => {
      const last = prev[prev.length - 1]
      if (last && last.role === role && last.streaming) {
        return [
          ...prev.slice(0, -1),
          { ...last, text: `${last.text}${clean}` },
        ]
      }
      return [
        ...prev,
        {
          id: `${role}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role,
          text: clean.trimStart(),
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
    setMuted(false)
    setPendingSearch(null)
    setEditingPending(false)
    setStatus('idle')
  }, [])

  // Clean up on drawer close or unmount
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
  }, [transcripts])

  // If user runs a new search while live session is open, keep context in sync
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
    [
      request,
      settings,
      appendTranscriptDelta,
      finalizeStreamingTurns,
    ],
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
      await recorder.start((base64Pcm16k) => {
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
      })
      recorderRef.current = recorder
      setMuted(false)
    } catch (micErr) {
      setMuted(true)
      setShowKeyboard(true)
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
      setMissingKey(false)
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
              setErrorMsg('Live connection interrupted. Tap Start to reconnect.')
              setStatus('error')
            },
            onclose: () => {
              setStatus((prev) => (prev === 'error' ? prev : 'idle'))
              setSpeaking(false)
            },
          },
        })

        sessionRef.current = session

        if (withMic) {
          await startMicCapture()
        } else {
          setMuted(true)
          setShowKeyboard(true)
        }
      } catch (err) {
        await disconnect()
        const msg = err instanceof Error ? err.message : 'Could not start live voice session.'
        setMissingKey(msg.toLowerCase().includes('gemini api key'))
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
    recorderRef.current?.setMuted(next)
    if (next && sessionRef.current) {
      try {
        sessionRef.current.sendRealtimeInput({ audioStreamEnd: true })
      } catch {
        // ignore
      }
    }
  }

  const handleSendText = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = textInput.trim()
    if (!clean || !sessionRef.current) return
    finalizeStreamingTurns()
    setTranscripts((prev) => [
      ...prev,
      {
        id: `user-${Date.now()}`,
        role: 'user',
        text: clean,
      },
    ])
    setTextInput('')
    try {
      sessionRef.current.sendRealtimeInput({ text: clean })
    } catch {
      setErrorMsg('Session closed. Tap Start voice to reconnect.')
    }
  }

  const handleQuickPrompt = async (promptText: string) => {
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
        text: promptText,
      },
    ])
    try {
      sessionRef.current.sendRealtimeInput({ text: promptText })
    } catch {
      // ignore if connection did not open
    }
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
            ? 'Speaking…'
            : muted
              ? 'Mic muted'
              : 'Listening…'
          : 'Tap to start voice'

  const quickPrompts = currentResult
    ? [
        'Which of these includes a checked bag?',
        'Why did the top option rank first?',
        'Any risky layovers or airport changes?',
      ]
    : [
        'Return from Sharjah to Kochi next Thursday for a week',
        'Cheapest nonstop flight from Dubai to London next month',
      ]

  const latestEntry = transcripts[transcripts.length - 1] ?? null

  return (
    <div
      className="pointer-events-none fixed inset-x-3.5 bottom-[max(0.875rem,env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-md flex-col gap-2.5"
      role="region"
      aria-label="Ask Soarly live voice assistant"
    >
      {/* Floating Frosted Caption / Prompts Card */}
      <div className="pointer-events-auto overflow-hidden rounded-[20px] border border-[#CBE9FD]/70 bg-white/94 text-[#03195B] shadow-[0_14px_36px_rgba(2,15,58,0.16)] backdrop-blur-md">
        <div className="flex items-center justify-between border-b border-[#E4DFD8]/70 px-4 py-2.5">
          <span className="text-xs font-semibold text-[#03195B]">
            {latestEntry
              ? latestEntry.role === 'user'
                ? 'You'
                : latestEntry.role === 'assistant'
                  ? 'Soarly'
                  : 'Status'
              : 'Ask Soarly'}
          </span>
          <div className="flex items-center gap-1.5">
            {transcripts.length > 1 && (
              <button
                type="button"
                onClick={() => setExpanded((prev) => !prev)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium text-[#4B5E8C] transition-colors hover:bg-[#F3EFEA] hover:text-[#03195B]"
              >
                {expanded ? (
                  <>
                    Compact
                    <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.5} />
                  </>
                ) : (
                  <>
                    History ({transcripts.length})
                    <ChevronUp className="h-3.5 w-3.5" strokeWidth={1.5} />
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        <div
          ref={scrollRef}
          className={`overflow-y-auto px-4 py-3 ${expanded ? 'max-h-[42dvh]' : 'max-h-[26dvh]'}`}
        >
          {errorMsg && (
            <div className="space-y-2 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">
              <p>{errorMsg}</p>
              {missingKey && (
                <button
                  type="button"
                  onClick={() => {
                    void disconnect()
                    onClose()
                    onOpenSettings()
                  }}
                  className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-[8px] bg-[#03195B] px-3 text-xs font-medium text-white transition-colors hover:bg-[#0B2CB1]"
                >
                  <Settings className="h-4 w-4" strokeWidth={1.5} />
                  Open Settings
                </button>
              )}
            </div>
          )}

          {!errorMsg && transcripts.length === 0 && (
            <div className="space-y-2">
              <p className="text-xs leading-relaxed text-[#4B5E8C]">
                {currentResult
                  ? 'Ask about baggage rules, transfer costs, or layover risks while browsing.'
                  : 'Speak a trip or tap a prompt to start a live search.'}
              </p>
              <div className="space-y-1.5">
                {quickPrompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={status === 'connecting'}
                    onClick={() => void handleQuickPrompt(prompt)}
                    className="block w-full cursor-pointer rounded-[12px] border border-[#E4DFD8] bg-[#FBF9F6] px-3 py-2 text-left text-xs text-[#03195B] transition-colors hover:border-[#FFA45C] hover:bg-[#FFF6EE] disabled:opacity-50"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )}

          {!errorMsg && transcripts.length > 0 && !expanded && latestEntry && (
            <p className="text-[13px] leading-relaxed text-[#03195B]">
              {latestEntry.text}
            </p>
          )}

          {!errorMsg && transcripts.length > 0 && expanded && (
            <div className="space-y-2">
              {transcripts.map((entry) => {
                if (entry.role === 'system') {
                  return (
                    <div key={entry.id} className="text-center font-mono text-[11px] text-[#5C6784]">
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
                      className={`max-w-[85%] rounded-[12px] px-3 py-2 text-xs leading-relaxed ${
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

          {pendingSearch && (
            <div className="mt-2.5 space-y-2.5 rounded-[12px] border border-[#FFA45C]/60 bg-[#FFF6EE] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[#03195B]">
                  Confirm search details
                </span>
                <button
                  type="button"
                  onClick={() => setEditingPending((prev) => !prev)}
                  className="cursor-pointer text-[11px] font-medium text-[#9A4100] underline-offset-2 hover:underline"
                >
                  {editingPending ? 'Done editing' : 'Edit'}
                </button>
              </div>

              {!editingPending ? (
                <div className="flex flex-wrap gap-1.5 text-xs font-medium text-[#03195B]">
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
                    <span className="text-[11px] text-[#5C6784]">From</span>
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
                      className="min-h-[36px] w-full rounded-[8px] border border-[#E4DFD8] bg-white px-2.5 font-mono uppercase text-[#03195B]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#5C6784]">To</span>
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
                      className="min-h-[36px] w-full rounded-[8px] border border-[#E4DFD8] bg-white px-2.5 font-mono uppercase text-[#03195B]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#5C6784]">Depart</span>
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
                      className="min-h-[36px] w-full rounded-[8px] border border-[#E4DFD8] bg-white px-2 text-[#03195B]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#5C6784]">Return</span>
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
                      className="min-h-[36px] w-full rounded-[8px] border border-[#E4DFD8] bg-white px-2 text-[#03195B]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#5C6784]">Adults</span>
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
                      className="min-h-[36px] w-full rounded-[8px] border border-[#E4DFD8] bg-white px-2.5 tabular-nums text-[#03195B]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#5C6784]">Checked bag (kg)</span>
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
                      className="min-h-[36px] w-full rounded-[8px] border border-[#E4DFD8] bg-white px-2.5 tabular-nums text-[#03195B]"
                    />
                  </label>
                </div>
              )}

              {pendingSearch.assumedFields.length > 0 && (
                <p className="text-[11px] text-[#5C6784]">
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
                  className="inline-flex min-h-[36px] flex-1 cursor-pointer items-center justify-center rounded-[8px] bg-[#FFA45C] px-3 text-xs font-semibold text-[#03195B] transition-colors hover:bg-[#F59347] disabled:opacity-40"
                >
                  Run search
                </button>
                <button
                  type="button"
                  onClick={handleCancelPendingSearch}
                  className="inline-flex min-h-[36px] cursor-pointer items-center justify-center rounded-[8px] border border-[#E4DFD8] bg-white px-3 text-xs font-medium text-[#4B5E8C] transition-colors hover:bg-[#F3EFEA]"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {showKeyboard && isConnected && (
            <form onSubmit={handleSendText} className="mt-3 flex items-center gap-2">
              <input
                type="text"
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                placeholder="Type a follow-up…"
                className="min-h-[40px] min-w-0 flex-1 rounded-[12px] border border-[#03195B]/12 bg-[#FBF9F6] px-3 text-xs text-[#03195B] placeholder:text-[#5C6784] focus:border-[#03195B] focus:outline-none"
              />
              <button
                type="submit"
                disabled={!textInput.trim()}
                aria-label="Send message"
                className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-[12px] bg-[#03195B] text-white transition-colors hover:bg-[#0B2CB1] disabled:opacity-40"
              >
                <Send className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Floating Hero-Sky Glass Live Pill with Drifting Clouds */}
      <div
        data-live-state={liveState}
        className="soar-live-pill pointer-events-auto relative flex h-[60px] items-center overflow-hidden rounded-full border border-[#CBE9FD]/35 pl-4 pr-2.5 text-white"
      >
        <span aria-hidden="true" className="soar-live-cloud soar-live-cloud-royal" />
        <span aria-hidden="true" className="soar-live-cloud soar-live-cloud-mist" />

        <div className="relative z-10 flex w-full items-center justify-between gap-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-3 text-left">
            {/* 4-bar waveform */}
            <span className="inline-flex h-5 shrink-0 items-center gap-[3px]" aria-hidden="true">
              <span
                className="soar-eq-bar h-2 w-[3px] rounded-full bg-[#FFA45C]"
                style={{ animationDelay: '0ms' }}
              />
              <span
                className="soar-eq-bar h-4 w-[3px] rounded-full bg-white"
                style={{ animationDelay: '150ms' }}
              />
              <span
                className="soar-eq-bar h-2.5 w-[3px] rounded-full bg-[#CBE9FD]"
                style={{ animationDelay: '300ms' }}
              />
              <span
                className="soar-eq-bar h-3.5 w-[3px] rounded-full bg-white"
                style={{ animationDelay: '220ms' }}
              />
            </span>

            <div className="min-w-0">
              <div className="truncate text-[13.5px] font-medium text-white">{statusLabel}</div>
              <div className="truncate text-[11px] text-[#CBE9FD]">
                {isConnected ? 'Ask about flights or bags' : 'Live voice & text'}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {isConnected ? (
              <>
                <button
                  type="button"
                  onClick={() => setShowKeyboard((prev) => !prev)}
                  aria-label="Toggle keyboard input"
                  className={`flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border backdrop-blur-xs transition-colors ${
                    showKeyboard
                      ? 'border-white bg-white text-[#03195B]'
                      : 'border-[#CBE9FD]/25 bg-[#020F3A]/35 text-white hover:bg-[#020F3A]/55'
                  }`}
                >
                  <Keyboard className="h-4 w-4" strokeWidth={1.5} />
                </button>
                <button
                  type="button"
                  onClick={() => void handleToggleMute()}
                  aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
                  className={`flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border backdrop-blur-xs transition-colors ${
                    muted
                      ? 'border-[#CBE9FD]/40 bg-white/20 text-[#CBE9FD]'
                      : 'border-[#CBE9FD]/25 bg-[#020F3A]/35 text-white hover:bg-[#020F3A]/55'
                  }`}
                >
                  {muted ? (
                    <MicOff className="h-4 w-4" strokeWidth={1.5} />
                  ) : (
                    <Mic className="h-4 w-4" strokeWidth={1.5} />
                  )}
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={status === 'connecting'}
                onClick={() => void startLiveSession({ withMic: true })}
                className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full bg-[#FFA45C] px-4 text-xs font-semibold text-[#03195B] transition-colors hover:bg-[#F59347] disabled:opacity-50"
              >
                <Mic className="h-4 w-4" strokeWidth={1.5} />
                Start
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                void disconnect()
                onClose()
              }}
              aria-label="Close voice assistant"
              className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-[#DC2626] text-white transition-colors hover:bg-[#B91C1C]"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
