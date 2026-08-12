// Pluggable speech-to-text. The entire app talks to this interface, so the
// engine can change — on-device (transformers.js) or a Groq server fallback —
// without touching the UI or the diff logic.
//
// Engine status (from the spike + real-device testing):
//  - Phase-1 word-accuracy via ASR-then-diff is validated; correct recitation
//    comes back clean on a real phone mic.
//  - Known limits: similar wrong words slip through (needs phoneme scoring) and
//    long recordings drift (needs forced alignment) — hence the confidence
//    fields below, used to hedge.

export interface TranscriptResult {
  text: string
  durationSec?: number
  avgLogprob?: number // closer to 0 = more confident
  noSpeechProb?: number
}

export interface Transcriber {
  id: string
  label: string
  /** On-device models load lazily; UI can show progress until this is true. */
  ready: boolean
  /** `signal` lets live-follow abandon a tick that is still in flight when the
   *  session ends or a newer tick supersedes it. */
  transcribe(audio: Blob, signal?: AbortSignal): Promise<TranscriptResult>
}

/** Placeholder engine for building/testing the UI with no real ASR. */
export class MockTranscriber implements Transcriber {
  id = 'mock'
  label = 'Mock (no real ASR)'
  ready = true
  constructor(private canned = '') {}
  async transcribe(_audio: Blob): Promise<TranscriptResult> {
    await new Promise((r) => setTimeout(r, 300))
    return { text: this.canned }
  }
}

// Groq infers the audio format from the filename, so a Safari fMP4 clip sent as
// ".webm" is rejected. Derive the extension from the blob's own MIME type.
function fileNameFor(type: string): string {
  if (type.includes('mp4') || type.includes('m4a')) return 'recitation.mp4'
  if (type.includes('ogg')) return 'recitation.ogg'
  if (type.includes('wav')) return 'recitation.wav'
  if (type.includes('mpeg')) return 'recitation.mp3'
  return 'recitation.webm'
}

/** What /api/transcribe replies with, typed as consumed. */
interface TranscribeResponse {
  text?: string
  duration?: number | null
  avg_logprob?: number | null
  no_speech_prob?: number | null
  error?: unknown
}

/**
 * Real engine #1: posts the recording to our own /api/transcribe proxy (a
 * Cloudflare Pages Function) that calls Groq Whisper with the secret key.
 * Keeping the key server-side makes it safe to ship on a public URL.
 */
export class GroqProxyTranscriber implements Transcriber {
  id = 'groq'
  label = 'Groq Whisper (cloud)'
  ready = true
  constructor(private endpoint = '/api/transcribe') {}
  async transcribe(audio: Blob, signal?: AbortSignal): Promise<TranscriptResult> {
    const fd = new FormData()
    fd.append('file', audio, fileNameFor(audio.type))
    const res = await fetch(this.endpoint, { method: 'POST', body: fd, signal })
    const data = (await res.json().catch(() => ({}))) as TranscribeResponse
    if (!res.ok || data.error) {
      // The proxy passes upstream error bodies through, which are not always
      // strings — never let "[object Object]" reach the UI.
      const msg = typeof data.error === 'string' && data.error ? data.error : `transcribe: HTTP ${res.status}`
      throw new Error(msg)
    }
    return {
      text: (data.text ?? '').trim(),
      durationSec: data.duration ?? undefined,
      avgLogprob: data.avg_logprob ?? undefined,
      noSpeechProb: data.no_speech_prob ?? undefined,
    }
  }
}

/**
 * The engine the app currently uses, chosen HERE and nowhere else — components
 * import this instance rather than constructing engines, so swapping to an
 * on-device model (or adding a user-facing setting) is a one-line change.
 */
export const defaultTranscriber: Transcriber = new GroqProxyTranscriber()
