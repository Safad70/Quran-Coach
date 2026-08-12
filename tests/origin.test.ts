// Table test for the transcription proxy's origin allowlist
// (functions/_lib/origin.ts). This function is the only thing standing between
// /api/transcribe and being an open Groq proxy, and suffix checks regress
// silently — `includes` instead of `endsWith`, a missing leading dot — so every
// spoof shape gets its own row.

import { describe, expect, it } from 'vitest'
import { allowedOrigin } from '../functions/_lib/origin'

describe('allowedOrigin', () => {
  const allowed = [
    'https://quran-coach.pages.dev', // production
    'https://x.quran-coach.pages.dev', // preview deployment
    'https://deep.x.quran-coach.pages.dev', // nested subdomain
    'http://localhost:5173', // vite dev
    'http://127.0.0.1:8788', // wrangler pages dev
  ]

  const refused = [
    'https://evil-quran-coach.pages.dev', // the suffix-spoof this function exists to block
    'https://quran-coach.pages.dev.evil.com', // our name as someone else's subdomain
    'https://evilquran-coach.pages.dev', // no separator at all
    '', // no Origin header
    'null', // opaque origin (sandboxed iframe, file://)
    'not a url', // garbage
    'https://pages.dev', // the bare platform apex
    'https://quran-coach.pages.devx', // trailing-garbage TLD
  ]

  it.each(allowed)('allows %s', (origin) => {
    expect(allowedOrigin(origin)).toBe(true)
  })

  it.each(refused)('refuses %j', (origin) => {
    expect(allowedOrigin(origin)).toBe(false)
  })
})
