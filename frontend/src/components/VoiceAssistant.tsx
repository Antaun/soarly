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
  Mic,
  MicOff,
  PhoneOff,
  Send,
  Settings,
  Volume2,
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

function buildSystemInstruction(
  request: SearchRequest,
  settings: AppSettings | null,
  currentResult: SearchResponse | null,
): string {
  const today = new Date().toISOString().slice(0, 10)
  const homeAirport = settings?.defaults?.origin || request.origin || 'SHJ'
  const currency = request.currency || settings?.defaults?.currency || 'AED'

  const base = [
    'You are Soarly, a concise, calm flight-search voice assistant.',
    `Today is ${today}. User default home airport is ${homeAirport}, preferred currency is ${currency}.`,
    'Your job is strictly limited to two things:',
    '1. Triggering live flight searches via the search_flights tool when the user asks for flights.',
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
          const origin = String(args.origin || request.origin || settings?.defaults?.origin || 'SHJ')
            .trim()
            .toUpperCase()
            .slice(0, 3)
          const destination = String(args.destination || request.destination || '')
            .trim()
            .toUpperCase()
            .slice(0, 3)
          const departureDate = String(args.departure_date || request.departure_date).trim()
          const rawReturn = args.return_date ? String(args.return_date).trim() : null
          const tripType: SearchRequest['trip_type'] =
            args.trip_type === 'one-way' || !rawReturn ? 'one-way' : 'round-trip'
          const adults =
            typeof args.adults === 'number' && args.adults >= 1 && args.adults <= 9
              ? Math.round(args.adults)
              : request.adults
          const cabinVal = String(args.cabin || request.cabin)
          const cabin: SearchRequest['cabin'] =
            cabinVal === 'premium_economy' || cabinVal === 'business' || cabinVal === 'first'
              ? cabinVal
              : 'economy'
          const bagKg =
            typeof args.required_checked_bag_kg === 'number'
              ? Math.max(0, Math.min(40, Math.round(args.required_checked_bag_kg)))
              : request.baggage_kg

          const nextReq: SearchRequest = {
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

          setStatus('searching')
          addSystemNote(`Searching ${origin} → ${destination} (${departureDate})…`)

          void onRunSearch(nextReq)
            .then((res) => {
              lastInjectedSearchIdRef.current = res.search_id
              setStatus('live')
              const summary = summarizeResultsForLiveModel(res)
              addSystemNote(
                `Found ${res.top_options.length} ranked option${res.top_options.length === 1 ? '' : 's'} for ${origin} → ${destination}`,
              )
              sessionRef.current?.sendToolResponse({
                functionResponses: [
                  {
                    id: call.id,
                    name: call.name,
                    response: { result: summary },
                  },
                ],
              })
            })
            .catch((err) => {
              setStatus('live')
              const detail = err instanceof Error ? err.message : 'Search failed'
              addSystemNote(`Search error: ${detail}`)
              sessionRef.current?.sendToolResponse({
                functionResponses: [
                  {
                    id: call.id,
                    name: call.name,
                    response: { error: detail },
                  },
                ],
              })
            })
        }
      }
    },
    [
      request,
      settings,
      onRunSearch,
      appendTranscriptDelta,
      finalizeStreamingTurns,
      addSystemNote,
    ],
  )

  const startLiveSession = useCallback(async () => {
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

      // Start mic capture — if mic is denied, keep text-only live session working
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
        addSystemNote(
          micErr instanceof Error
            ? `Microphone off (${micErr.message}). You can still type below.`
            : 'Microphone unavailable. You can still type below.',
        )
      }
    } catch (err) {
      await disconnect()
      const msg = err instanceof Error ? err.message : 'Could not start live voice session.'
      setMissingKey(msg.toLowerCase().includes('gemini api key'))
      setErrorMsg(msg)
      setStatus('error')
    }
  }, [request, settings, currentResult, handleServerMessage, disconnect, addSystemNote])

  const handleToggleMute = () => {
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

  if (!open) return null

  const isConnected = status === 'live' || status === 'searching'

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#020F3A]/45 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Ask Soarly voice and chat assistant"
    >
      <div className="flex max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-[20px] border border-[#03195B]/12 bg-[#FBF9F6] text-[#03195B] shadow-[0_24px_60px_rgba(2,15,58,0.28)] sm:rounded-[20px]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E4DFD8] bg-white px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-[12px] bg-[#03195B] text-[#FFA45C]">
              <Mic className="h-4 w-4" strokeWidth={1.5} />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-[#03195B]">Ask Soarly</h2>
              <p className="text-xs text-[#5C6784]">
                {status === 'connecting'
                  ? 'Connecting to Gemini Live…'
                  : status === 'searching'
                    ? 'Running live flight search…'
                    : status === 'live'
                      ? speaking
                        ? 'Speaking…'
                        : muted
                          ? 'Connected · Mic muted'
                          : 'Listening…'
                      : 'Live voice & text flight assistant'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              void disconnect()
              onClose()
            }}
            aria-label="Close Ask Soarly"
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-[#E4DFD8] bg-[#FBF9F6] text-[#4B5E8C] transition-colors hover:bg-[#F3EFEA] hover:text-[#03195B]"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>

        {/* Transcript / Welcome Body */}
        <div
          ref={scrollRef}
          className="flex-1 space-y-3 overflow-y-auto px-5 py-4"
        >
          {transcripts.length === 0 && !errorMsg && (
            <div className="space-y-3 rounded-[16px] border border-[#E4DFD8] bg-white p-4">
              <p className="text-xs leading-relaxed text-[#4B5E8C]">
                Talk or type naturally to search flights or ask about the results on your screen.
                Audio streams directly to Gemini Live — Soarly only reports verified fares and rules.
              </p>
              <div className="space-y-1.5 text-xs text-[#03195B]">
                <div className="rounded-[12px] bg-[#FBF9F6] px-3 py-2">
                  “Find a return flight from Sharjah to Kochi next Thursday for a week with a 20kg bag”
                </div>
                {currentResult && (
                  <div className="rounded-[12px] bg-[#FBF9F6] px-3 py-2">
                    “Which of these options actually includes a checked bag?”
                  </div>
                )}
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="space-y-2.5 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-xs text-[#991B1B]">
              <p>{errorMsg}</p>
              {missingKey && (
                <button
                  type="button"
                  onClick={() => {
                    onClose()
                    onOpenSettings()
                  }}
                  className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-[8px] bg-[#03195B] px-3 text-xs font-medium text-white transition-colors hover:bg-[#0B2CB1]"
                >
                  <Settings className="h-3.5 w-3.5" strokeWidth={1.5} />
                  Open Settings
                </button>
              )}
            </div>
          )}

          {transcripts.map((entry) => {
            if (entry.role === 'system') {
              return (
                <div key={entry.id} className="text-center text-xs text-[#5C6784]">
                  <span className="inline-block rounded-full border border-[#E4DFD8] bg-white px-3 py-1">
                    {entry.text}
                  </span>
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
                  className={`max-w-[84%] rounded-[16px] px-3.5 py-2.5 text-xs leading-relaxed ${
                    isUser
                      ? 'bg-[#03195B] text-white'
                      : 'border border-[#E4DFD8] bg-white text-[#03195B]'
                  }`}
                >
                  {entry.text}
                </div>
              </div>
            )
          })}
        </div>

        {/* Controls Footer */}
        <div className="border-t border-[#E4DFD8] bg-white px-4 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
          {!isConnected ? (
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-[#5C6784]">
                Direct browser-to-Gemini Live voice
              </span>
              <button
                type="button"
                disabled={status === 'connecting'}
                onClick={() => void startLiveSession()}
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[12px] bg-[#FFA45C] px-5 text-sm font-semibold text-[#03195B] transition-colors hover:bg-[#F59347] disabled:opacity-50"
              >
                <Mic className="h-4 w-4" strokeWidth={1.5} />
                {status === 'connecting' ? 'Connecting…' : 'Start voice'}
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              <form onSubmit={handleSendText} className="flex items-center gap-2">
                <input
                  type="text"
                  value={textInput}
                  onChange={(e) => setTextInput(e.target.value)}
                  placeholder="Type a message or just speak…"
                  className="min-h-[44px] flex-1 rounded-[12px] border border-[#03195B]/12 bg-[#FBF9F6] px-3.5 text-xs text-[#03195B] placeholder:text-[#5C6784] focus:border-[#03195B] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!textInput.trim()}
                  aria-label="Send message"
                  className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-[12px] bg-[#03195B] text-white transition-colors hover:bg-[#0B2CB1] disabled:opacity-40"
                >
                  <Send className="h-4 w-4" strokeWidth={1.5} />
                </button>
              </form>

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleToggleMute}
                    className={`inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-[12px] border px-3.5 text-xs font-medium transition-colors ${
                      muted
                        ? 'border-[#03195B]/20 bg-[#F3EFEA] text-[#03195B]'
                        : 'border-[#FFA45C] bg-[#FFF6EE] text-[#03195B]'
                    }`}
                  >
                    {muted ? (
                      <>
                        <MicOff className="h-4 w-4" strokeWidth={1.5} />
                        Unmute
                      </>
                    ) : (
                      <>
                        <Mic className="h-4 w-4" strokeWidth={1.5} />
                        Mute mic
                      </>
                    )}
                  </button>
                  {speaking && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-[#4B5E8C]">
                      <Volume2 className="h-4 w-4 text-[#C2570A]" strokeWidth={1.5} />
                      Speaking
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void disconnect()}
                  className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 text-xs font-medium text-[#991B1B] transition-colors hover:bg-[#FEE2E2]"
                >
                  <PhoneOff className="h-4 w-4" strokeWidth={1.5} />
                  End
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
