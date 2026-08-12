// Drives the live follow-along loop: snapshot the mic → transcribe → advance the
// cursor, forever, while the reciter recites.
//
// The loop is strictly sequential. One request is in flight at a time, so the
// effective cadence is max(TICK_MS, round-trip latency) and requests can never
// pile up behind a slow network — the follower falls behind gracefully instead
// of stampeding the transcription endpoint.

import { useCallback, useEffect, useRef, useState } from 'react'
import { Follower, type FlatWord, type FollowState } from './follow'
import type { Transcriber } from './transcriber'
import type { RecorderApi } from './useRecorder'

// LATENCY BUDGET — time from saying a word to seeing it marked:
//
//   wait for the next tick        0 … TICK_MS      (avg TICK_MS / 2)
// + round trip                    upload + Groq + response
// = what the reciter actually feels
//
// Both terms are driven by the constants below, and the second one is the
// non-obvious half: each tick re-uploads the WHOLE current segment (it has to —
// WebM cluster timecodes are absolute, so a sliding window would decode as a
// mostly-silent file), which means a long segment makes every request slower and
// heavier right when the reciter is deepest into it.
//
// So the two levers work together: tick more often AND keep segments short, or
// the extra ticks just re-upload more audio. Audio-seconds sent per second of
// recitation is (mean segment length / TICK_MS), which is why halving both
// roughly halves the latency for only ~15% more transcription volume:
//
//   before  mean ~6 s / 1.8 s  = 3.3x realtime, ~2.0 s felt delay
//   now     mean ~3 s / 0.8 s  = 3.8x realtime, ~0.9 s felt delay

/** Floor on the gap between passes, not a fixed cadence: the loop is sequential,
 *  so on a slow link it simply paces itself to the round trip. */
const TICK_MS = 800

/** Prefer to start a fresh audio segment once one gets this long… */
const SEGMENT_TARGET_MS = 6_000
/** …and force it at this point, wherever the reciter happens to be. */
const SEGMENT_MAX_MS = 12_000

/** Transient failures are normal (429s, flaky mobile data); only surface a run. */
const ERRORS_BEFORE_SURFACING = 3

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const isAbort = (e: unknown) => e instanceof Error && e.name === 'AbortError'

export interface LiveFollow {
  state: FollowState | null
  listening: boolean
  /** A transcription pass is in flight. */
  thinking: boolean
  error: string | null
  /** Set when the reciter reached the end of the surah. */
  finished: boolean
  start: () => Promise<void>
  stop: () => Promise<void>
  reset: () => void
}

export function useLiveFollow(words: FlatWord[], transcriber: Transcriber, recorder: RecorderApi): LiveFollow {
  const [state, setState] = useState<FollowState | null>(null)
  const [listening, setListening] = useState(false)
  const [thinking, setThinking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [finished, setFinished] = useState(false)

  const followerRef = useRef<Follower | null>(null)
  const runningRef = useRef(false)
  // Guards the async gap inside start(): runningRef only flips after the mic is
  // acquired, so without this a second tap during the permission prompt would
  // build a second Follower and race the first loop.
  const startingRef = useRef(false)
  const abortRef = useRef<AbortController | null>(null)
  const failuresRef = useRef(0)

  // Latest values for the loop, which outlives any single render.
  const wordsRef = useRef(words)
  wordsRef.current = words
  const recorderRef = useRef(recorder)
  recorderRef.current = recorder

  const halt = useCallback(async () => {
    if (!runningRef.current) return
    runningRef.current = false
    abortRef.current?.abort()
    abortRef.current = null
    try {
      await recorderRef.current.stop()
    } catch {
      /* already stopped */
    }
    setListening(false)
    setThinking(false)
  }, [])

  const start = useCallback(async () => {
    if (runningRef.current || startingRef.current) return
    startingRef.current = true
    const follower = new Follower(wordsRef.current)
    followerRef.current = follower
    failuresRef.current = 0
    setState(follower.state())
    setError(null)
    setFinished(false)

    // Must use the return value: the recorder's `recording`/`error` state is not
    // visible on this ref until React re-renders, so a denied mic would look
    // like a successful start and leave the session stuck "listening". A false
    // also covers unmount-during-prompt: the recorder detects its own disposal
    // and refuses to begin, so the loop below never starts on a dead instance.
    const began = await recorderRef.current.start()
    startingRef.current = false
    if (!began) return

    runningRef.current = true
    abortRef.current = new AbortController()
    setListening(true)

    void (async () => {
      while (runningRef.current) {
        const began = Date.now()
        try {
          const snap = await recorderRef.current.snapshot()
          if (snap && runningRef.current) {
            setThinking(true)
            const r = await transcriber.transcribe(snap.blob, abortRef.current?.signal)
            if (!runningRef.current) break

            failuresRef.current = 0
            setError(null)
            setState(follower.ingest(r.text))

            // Roll to a fresh segment so snapshots stay short. Preferably at an
            // ayah start, where reciters pause and the handover costs nothing.
            const overdue = snap.sinceMs > SEGMENT_MAX_MS
            const tidy = follower.atAyahStart() && snap.sinceMs > SEGMENT_TARGET_MS
            if (overdue || tidy) {
              await recorderRef.current.cycle()
              setState(follower.reanchor())
            }

            if (follower.done()) {
              setFinished(true)
              await halt()
              break
            }
          }
        } catch (e) {
          if (isAbort(e) || !runningRef.current) break
          failuresRef.current++
          if (failuresRef.current >= ERRORS_BEFORE_SURFACING) {
            setError("Having trouble reaching the transcription service — still listening, but the highlighting may lag.")
          }
        } finally {
          setThinking(false)
        }
        const wait = TICK_MS - (Date.now() - began)
        if (wait > 0) await sleep(wait)
      }
    })()
  }, [transcriber, halt])

  const reset = useCallback(() => {
    followerRef.current = null
    setState(null)
    setError(null)
    setFinished(false)
  }, [])

  // Switching surah (or unmounting) mid-session must release the mic.
  useEffect(() => {
    return () => {
      void halt()
    }
  }, [halt])

  return { state, listening, thinking, error, finished, start, stop: halt, reset }
}
