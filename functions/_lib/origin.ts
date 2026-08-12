// Origin allowlist for the transcription proxy, extracted as a pure function
// because it is exactly the kind of string matching that regresses silently —
// `includes` instead of `endsWith`, a missing dot — and turns the endpoint into
// an open Groq proxy. It has a table test in tests/origin.test.ts, and the
// leading-dot suffix check means an attacker-registered project like
// `evil-quran-coach.pages.dev` can never pass.
//
// Directory starts with `_`, so Cloudflare Pages does not route it.

/** True when `origin` (an Origin header value) may use /api/transcribe. */
export function allowedOrigin(origin: string): boolean {
  let host: string
  try {
    host = new URL(origin).hostname
  } catch {
    return false
  }
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === 'quran-coach.pages.dev' ||
    host.endsWith('.quran-coach.pages.dev')
  )
}
