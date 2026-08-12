import { useEffect, useRef, useState } from 'react'
import { locate, type LocateHit } from '../lib/locate'
import { defaultTranscriber } from '../lib/transcriber'
import { useQuranIndex } from '../lib/useQuranIndex'
import { useRecorder } from '../lib/useRecorder'
import { MicIcon } from './Icons'

// "Recite anywhere": listen for a few seconds, then work out where in the
// Qur'an the reciter is and offer to jump there.
//
// It offers rather than jumps, and it says "not sure" out loud. A confident
// wrong jump in a study tool is worse than no answer, and formulaic openings
// (the basmala opens 113 surahs) are genuinely ambiguous — see locate().

/** Long enough for the trigram index to have several windows to vote with. */
const LISTEN_MS = 6000

interface Props {
  onJump: (surah: number, ayah: number) => void
}

type Phase = 'idle' | 'listening' | 'thinking'

export default function FindMyPlace({ onJump }: Props) {
  const recorder = useRecorder()
  const index = useQuranIndex()
  const [phase, setPhase] = useState<Phase>('idle')
  const [hits, setHits] = useState<LocateHit[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  // Navigating away mid-transcription should cancel the request, not let it
  // finish against a component that no longer exists.
  useEffect(() => () => abortRef.current?.abort(), [])

  async function run() {
    setError(null)
    setHits(null)

    // Kick the index load off in parallel with recording — it's ~1.6 MB on the
    // first use, and there's no reason to make the reciter wait for it first.
    const indexPromise = index.ensure()

    const began = await recorder.start()
    if (!began) return
    setPhase('listening')
    await new Promise((r) => setTimeout(r, LISTEN_MS))

    let clip: Blob
    try {
      clip = (await recorder.stop()).blob
    } catch (e) {
      setPhase('idle')
      setError(e instanceof Error ? e.message : String(e))
      return
    }

    setPhase('thinking')
    try {
      abortRef.current = new AbortController()
      const [{ text }, idx] = await Promise.all([
        defaultTranscriber.transcribe(clip, abortRef.current.signal),
        indexPromise,
      ])
      if (!idx) {
        setError(index.error ?? 'Could not load the Qur’an index.')
        return
      }
      setHits(locate(idx, text))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setPhase('idle')
      abortRef.current = null
    }
  }

  const top = hits?.[0]
  const busy = phase !== 'idle'

  return (
    <div>
      <button
        onClick={run}
        disabled={busy}
        className="inline-flex items-center gap-1.5 rounded-field border px-3 py-1.5 text-body text-ink-2 hover:bg-sunken disabled:opacity-60"
      >
        <MicIcon className="size-4" />
        {phase === 'listening' ? 'Listening…' : phase === 'thinking' ? 'Finding…' : 'Find my place'}
      </button>

      {phase === 'listening' && (
        <p className="mt-2 text-meta text-muted">Recite for a few seconds — anywhere in the Qur’an.</p>
      )}
      {index.loading && phase === 'thinking' && (
        <p className="mt-2 text-meta text-muted">Loading the Qur’an index (first time only)…</p>
      )}
      {error && <p className="mt-2 text-meta text-wrong">{error}</p>}
      {recorder.error && <p className="mt-2 text-meta text-wrong">Mic: {recorder.error}</p>}

      {hits && hits.length === 0 && (
        <p className="mt-2 text-meta text-muted">
          Couldn’t place that — try reciting a few more words, a little more clearly.
        </p>
      )}

      {top && (
        <div className="mt-2 space-y-1">
          {top.confidence === 'low' && (
            <p className="text-meta text-missed">
              Not sure about this one — that passage is short or occurs in several places. Pick from the closest
              matches:
            </p>
          )}
          {(top.confidence === 'low' ? hits! : [top]).slice(0, 3).map((h) => (
            <button
              key={`${h.surah}:${h.ayah}:${h.wordOffset}`}
              onClick={() => onJump(h.surah, h.ayah)}
              className="block w-full rounded-field bg-sunken px-3 py-2 text-left text-body hover:bg-accent-quiet"
            >
              <span className="text-ink">
                Surah {h.surah}, ayah {h.ayah}
              </span>
              <span className="ml-2 text-meta text-muted">
                {Math.round(h.score * 100)}% match
                {h.wordOffset > 0 ? ` · from word ${h.wordOffset + 1}` : ''}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
