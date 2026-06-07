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
  transcribe(audio: Blob): Promise<TranscriptResult>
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
  async transcribe(audio: Blob): Promise<TranscriptResult> {
    const fd = new FormData()
    fd.append('file', audio, 'recitation.webm')
    const res = await fetch(this.endpoint, { method: 'POST', body: fd })
    const data = (await res.json().catch(() => ({}))) as Record<string, any>
    if (!res.ok || data.error) throw new Error(data.error || `transcribe: HTTP ${res.status}`)
    return {
      text: (data.text ?? '').trim(),
      durationSec: data.duration ?? undefined,
      avgLogprob: data.avg_logprob ?? undefined,
      noSpeechProb: data.no_speech_prob ?? undefined,
    }
  }
}
