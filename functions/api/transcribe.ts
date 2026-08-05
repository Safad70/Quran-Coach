// Cloudflare Pages Function — POST /api/transcribe
// Forwards the recorded recitation to Groq Whisper with the server-side secret
// key (GROQ_API_KEY), then returns a compact summary: the transcript plus
// confidence signals (duration, mean avg_logprob, max no_speech_prob) that the
// app uses to hedge when a recitation is long or low-confidence.
//
// Typed loosely on purpose — built by Cloudflare/wrangler, not the app's tsc.

export const onRequestPost = async (ctx: any): Promise<Response> => {
  try {
    // Abuse guard (speed bump): only serve requests from our own site, and cap upload size.
    // Not a hard wall — a determined client can spoof Origin; add Cloudflare Turnstile for that.
    const origin = ctx.request.headers.get('Origin') || ''
    let okOrigin = false
    try {
      const h = new URL(origin).hostname
      okOrigin =
        h === 'localhost' ||
        h === '127.0.0.1' ||
        h === 'quran-coach.pages.dev' ||
        h.endsWith('.quran-coach.pages.dev')
    } catch {
      okOrigin = false
    }
    if (!okOrigin) {
      console.warn('transcribe: forbidden origin', origin || '(none)')
      return json({ error: 'forbidden' }, 403)
    }

    const form = await ctx.request.formData()
    const file = form.get('file')
    if (!file || typeof file === 'string') {
      return json({ error: 'no audio file uploaded' }, 400)
    }
    if ((file as File).size > 5 * 1024 * 1024) {
      return json({ error: 'audio too large' }, 413)
    }

    const groqForm = new FormData()
    groqForm.append('file', file, (file as File).name || 'audio.webm')
    groqForm.append('model', 'whisper-large-v3')
    groqForm.append('language', 'ar')
    groqForm.append('temperature', '0')
    groqForm.append('response_format', 'verbose_json')

    const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctx.env.GROQ_API_KEY}` },
      body: groqForm,
    })

    const data = await r.json().catch(() => null)
    if (!r.ok || !data) {
      console.error('transcribe: groq non-ok', r.status, (file as File).size, 'bytes')
      return json(data || { error: 'bad response from Groq' }, r.ok ? 502 : r.status)
    }

    const segs: any[] = Array.isArray(data.segments) ? data.segments : []
    const avg = segs.length ? segs.reduce((a, s) => a + (s.avg_logprob || 0), 0) / segs.length : null
    const noSpeech = segs.length ? Math.max(...segs.map((s) => s.no_speech_prob || 0)) : null

    return json({ text: data.text ?? '', duration: data.duration ?? null, avg_logprob: avg, no_speech_prob: noSpeech }, 200)
  } catch (e: any) {
    console.error('transcribe: failed', e?.message || e)
    return json({ error: e?.message || 'transcription failed' }, 500)
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}
