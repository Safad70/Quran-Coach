// Cloudflare Pages Function — POST /api/transcribe
// Forwards the recorded recitation to Groq Whisper with the server-side secret
// key (GROQ_API_KEY), then returns a compact summary: the transcript plus
// confidence signals (duration, mean avg_logprob, max no_speech_prob) that the
// app uses to hedge when a recitation is long or low-confidence.

import { allowedOrigin } from '../_lib/origin'

interface Env {
  GROQ_API_KEY: string
}

interface WhisperSegment {
  avg_logprob?: number
  no_speech_prob?: number
}

interface WhisperVerboseResponse {
  text?: string
  duration?: number
  segments?: WhisperSegment[]
}

export const onRequestPost: PagesFunction<Env> = async (ctx) => {
  try {
    // Abuse guard (speed bump): only serve requests from our own site, and cap upload size.
    // Not a hard wall — a determined client can spoof Origin; add Cloudflare Turnstile for that.
    const origin = ctx.request.headers.get('Origin') || ''
    if (!allowedOrigin(origin)) {
      console.warn('transcribe: forbidden origin', origin || '(none)')
      return json({ error: 'forbidden' }, 403)
    }

    const form = await ctx.request.formData()
    // workers-types declares FormData.get as string-only, but the runtime
    // returns a File for multipart file parts — hence the assertion.
    const file = form.get('file') as unknown as File | string | null
    if (!file || typeof file === 'string') {
      return json({ error: 'no audio file uploaded' }, 400)
    }
    if (file.size > 5 * 1024 * 1024) {
      return json({ error: 'audio too large' }, 413)
    }

    const groqForm = new FormData()
    groqForm.append('file', file, file.name || 'audio.webm')
    groqForm.append('model', 'whisper-large-v3')
    groqForm.append('language', 'ar')
    groqForm.append('temperature', '0')
    groqForm.append('response_format', 'verbose_json')

    const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctx.env.GROQ_API_KEY}` },
      body: groqForm,
    })

    const data = (await r.json().catch(() => null)) as WhisperVerboseResponse | null
    if (!r.ok || !data) {
      console.error('transcribe: groq non-ok', r.status, file.size, 'bytes')
      // Groq's error body is forwarded so the client can show a reason; it
      // contains no secrets (the key exists only in the header above).
      return json(data ?? { error: 'bad response from Groq' }, r.ok ? 502 : r.status)
    }

    const segs = Array.isArray(data.segments) ? data.segments : []
    const avg = segs.length ? segs.reduce((a, s) => a + (s.avg_logprob ?? 0), 0) / segs.length : null
    const noSpeech = segs.length ? Math.max(...segs.map((s) => s.no_speech_prob ?? 0)) : null

    return json({ text: data.text ?? '', duration: data.duration ?? null, avg_logprob: avg, no_speech_prob: noSpeech }, 200)
  } catch (e) {
    console.error('transcribe: failed', e instanceof Error ? e.message : e)
    return json({ error: e instanceof Error ? e.message : 'transcription failed' }, 500)
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}
