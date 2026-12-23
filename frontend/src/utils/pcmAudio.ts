/**
 * Browser Web Audio helpers for Gemini Live API:
 * - Captures microphone audio as 16kHz mono PCM16 (little-endian) base64 chunks
 * - Plays incoming 24kHz mono PCM16 base64 chunks with gapless scheduling & instant interruption
 */

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize)
    binary += String.fromCharCode(...slice)
  }
  return btoa(binary)
}

export function base64ToInt16Array(base64: string): Int16Array {
  const binary = atob(base64)
  const len = binary.length
  const bytes = new Uint8Array(len)
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2))
}

function downsampleToPcm16k(input: Float32Array, inputRate: number): ArrayBuffer {
  const targetRate = 16000
  const ratio = inputRate / targetRate
  const outLen = Math.max(1, Math.floor(input.length / ratio))
  const pcm = new Int16Array(outLen)
  for (let i = 0; i < outLen; i += 1) {
    const pos = i * ratio
    const idx = Math.floor(pos)
    const frac = pos - idx
    const s0 = input[idx] ?? 0
    const s1 = input[idx + 1] ?? s0
    const sample = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac))
    pcm[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff
  }
  return pcm.buffer
}

export class PcmMicRecorder {
  private ctx: AudioContext | null = null
  private stream: MediaStream | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private workletNode: AudioWorkletNode | null = null
  private scriptNode: ScriptProcessorNode | null = null
  private muted = false

  async start(
    onChunk: (base64Pcm16k: string) => void,
    onLevel?: (level: number) => void,
  ): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone access is not supported in this browser.')
    }

    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    })

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    this.ctx = new AudioCtx()
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume()
    }

    this.source = this.ctx.createMediaStreamSource(this.stream)

    if (this.ctx.audioWorklet) {
      try {
        await this.ctx.audioWorklet.addModule('/pcm-processor.js')
        this.workletNode = new AudioWorkletNode(this.ctx, 'pcm-16k-processor')
        this.workletNode.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
          if (this.muted) {
            onLevel?.(0)
            return
          }
          if (onLevel) {
            const samples = new Int16Array(event.data)
            let sumSq = 0
            for (let i = 0; i < samples.length; i += 4) {
              const s = samples[i] / 0x8000
              sumSq += s * s
            }
            const rms = Math.sqrt(sumSq / Math.max(1, Math.ceil(samples.length / 4)))
            onLevel(Math.min(1, rms * 4.5))
          }
          onChunk(arrayBufferToBase64(event.data))
        }
        this.source.connect(this.workletNode)
        this.workletNode.connect(this.ctx.destination)
        return
      } catch {
        // Fall back to ScriptProcessorNode if AudioWorklet is unavailable
      }
    }

    this.scriptNode = this.ctx.createScriptProcessor(4096, 1, 1)
    const inputRate = this.ctx.sampleRate
    this.scriptNode.onaudioprocess = (event: AudioProcessingEvent) => {
      if (this.muted) {
        onLevel?.(0)
        return
      }
      const input = event.inputBuffer.getChannelData(0)
      if (onLevel) {
        let sumSq = 0
        for (let i = 0; i < input.length; i += 4) {
          sumSq += input[i] * input[i]
        }
        const rms = Math.sqrt(sumSq / Math.max(1, Math.ceil(input.length / 4)))
        onLevel(Math.min(1, rms * 4.5))
      }
      const pcmBuf = downsampleToPcm16k(input, inputRate)
      onChunk(arrayBufferToBase64(pcmBuf))
    }
    this.source.connect(this.scriptNode)
    this.scriptNode.connect(this.ctx.destination)
  }

  setMuted(muted: boolean): void {
    this.muted = muted
  }

  async stop(): Promise<void> {
    this.workletNode?.disconnect()
    this.workletNode = null
    this.scriptNode?.disconnect()
    this.scriptNode = null
    this.source?.disconnect()
    this.source = null
    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop())
      this.stream = null
    }
    if (this.ctx) {
      try {
        await this.ctx.close()
      } catch {
        // ignore close errors
      }
      this.ctx = null
    }
  }
}

export class PcmAudioPlayer {
  private ctx: AudioContext | null = null
  private nextStartTime = 0
  private activeSources = new Set<AudioBufferSourceNode>()
  private onSpeakingChange?: (speaking: boolean) => void

  constructor(onSpeakingChange?: (speaking: boolean) => void) {
    this.onSpeakingChange = onSpeakingChange
  }

  async ensureContext(): Promise<AudioContext> {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      this.ctx = new AudioCtx({ sampleRate: 24000 })
    }
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume()
    }
    return this.ctx
  }

  async enqueueBase64Pcm24k(base64: string): Promise<void> {
    const ctx = await this.ensureContext()
    const pcm16 = base64ToInt16Array(base64)
    if (pcm16.length === 0) return

    const float32 = new Float32Array(pcm16.length)
    for (let i = 0; i < pcm16.length; i += 1) {
      float32[i] = pcm16[i] / 0x8000
    }

    const audioBuffer = ctx.createBuffer(1, float32.length, 24000)
    audioBuffer.copyToChannel(float32, 0)

    const source = ctx.createBufferSource()
    source.buffer = audioBuffer
    source.connect(ctx.destination)

    const now = ctx.currentTime
    const startAt = Math.max(now + 0.02, this.nextStartTime)
    this.nextStartTime = startAt + audioBuffer.duration

    this.activeSources.add(source)
    if (this.activeSources.size === 1) {
      this.onSpeakingChange?.(true)
    }

    source.onended = () => {
      this.activeSources.delete(source)
      if (this.activeSources.size === 0) {
        this.onSpeakingChange?.(false)
      }
    }

    source.start(startAt)
  }

  interrupt(): void {
    for (const src of this.activeSources) {
      try {
        src.stop()
      } catch {
        // already ended
      }
    }
    this.activeSources.clear()
    this.nextStartTime = 0
    this.onSpeakingChange?.(false)
  }

  async close(): Promise<void> {
    this.interrupt()
    if (this.ctx) {
      try {
        await this.ctx.close()
      } catch {
        // ignore close errors
      }
      this.ctx = null
    }
  }
}
