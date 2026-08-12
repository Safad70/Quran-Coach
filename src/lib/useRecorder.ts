import { useCallback, useEffect, useRef, useState } from 'react'

// Microphone capture via MediaRecorder, in two modes:
//
//  - Batch (original): start() … stop() resolves with the whole clip.
//  - Live: start() … snapshot() repeatedly while still recording, to transcribe
//    the recitation so far and follow along in real time.
//
// snapshot() returns *every* chunk of the current segment, never a sliding
// window. That matters: WebM clusters (and fMP4 fragments) carry absolute
// timecodes, so header + a later chunk leaves a hole the decoder pads with
// silence — a 3 s window would arrive at Whisper as a mostly-silent 40 s file.
// Bounded growth comes from cycle() instead, which starts a fresh self-contained
// segment on the same MediaStream (no second permission prompt, no audible gap).

export interface Recording {
  blob: Blob
  durationMs: number
}

export interface Snapshot {
  blob: Blob
  /** Audio captured in the current segment so far, in ms. */
  sinceMs: number
}

// Safari records fMP4, everything else WebM/Opus.
function recorderOptions(): MediaRecorderOptions {
  const prefs = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']
  for (const mimeType of prefs) {
    if (MediaRecorder.isTypeSupported?.(mimeType)) return { mimeType }
  }
  return {}
}

// requestData() emits no event when a segment holds no data yet; without this
// bound the awaiting tick would hang forever.
const FLUSH_TIMEOUT_MS = 1500

export function useRecorder() {
  const [recording, setRecording] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const streamRef = useRef<MediaStream | null>(null)
  // Both guards are refs, not state: they must be readable synchronously inside
  // the same tick that sets them, before React has re-rendered anything.
  const startingRef = useRef(false)
  const disposedRef = useRef(false)
  const mediaRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const startedAtRef = useRef(0)
  const segStartedAtRef = useRef(0)
  const finishRef = useRef<((r: Recording) => void) | null>(null)
  const flushWaitersRef = useRef<Array<() => void>>([])

  // Input level, 0..1. Deliberately a ref, not state: the meter animates at
  // frame rate and must not re-render the verse list 60 times a second.
  const levelRef = useRef(0)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const rafRef = useRef(0)

  const startMetering = useCallback((stream: MediaStream) => {
    try {
      const Ctor: typeof AudioContext =
        (window as unknown as { AudioContext: typeof AudioContext }).AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      const ctx = new Ctor()
      audioCtxRef.current = ctx
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 512
      ctx.createMediaStreamSource(stream).connect(analyser)
      const buf = new Float32Array(analyser.fftSize)
      const tick = () => {
        analyser.getFloatTimeDomainData(buf)
        let sum = 0
        for (const v of buf) sum += v * v
        const rms = Math.sqrt(sum / buf.length)
        // Ease downward so the meter falls smoothly between syllables.
        levelRef.current = Math.max(rms * 4, levelRef.current * 0.82)
        rafRef.current = requestAnimationFrame(tick)
      }
      rafRef.current = requestAnimationFrame(tick)
    } catch {
      /* metering is decorative — never let it break recording */
    }
  }, [])

  const stopMetering = useCallback(() => {
    cancelAnimationFrame(rafRef.current)
    rafRef.current = 0
    levelRef.current = 0
    const ctx = audioCtxRef.current
    audioCtxRef.current = null
    if (ctx && ctx.state !== 'closed') void ctx.close()
  }, [])

  const releaseWaiters = () => {
    const waiters = flushWaitersRef.current
    flushWaitersRef.current = []
    for (const w of waiters) w()
  }

  // One MediaRecorder lifetime = one segment. Its chunks are captured in a
  // closure so a cycle() mid-flight can never mix two segments' data.
  const startSegment = useCallback((stream: MediaStream) => {
    const mr = new MediaRecorder(stream, recorderOptions())
    const chunks: Blob[] = []
    chunksRef.current = chunks

    mr.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data)
      releaseWaiters()
    }
    mr.onstop = () => {
      const finish = finishRef.current
      finishRef.current = null
      const blob = new Blob(chunks, { type: mr.mimeType || 'audio/webm' })
      finish?.({ blob, durationMs: Date.now() - startedAtRef.current })
      releaseWaiters() // a flush pending at stop() must not hang its caller
    }

    mediaRef.current = mr
    segStartedAtRef.current = Date.now()
    mr.start()
  }, [])

  /**
   * Returns whether recording actually began. Callers must use this rather than
   * reading `recording`/`error` right after awaiting: those are React state and
   * won't reflect this call until the next render.
   */
  const start = useCallback(async (): Promise<boolean> => {
    // Synchronous re-entrancy guard: every caller's own "am I running?" flag
    // only flips after this await, so a double-tap would otherwise acquire two
    // streams and orphan the first with its tracks still live (mic light stuck
    // on until the tab closes).
    if (startingRef.current || streamRef.current) return false
    startingRef.current = true
    setError(null)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      // The permission prompt is non-modal: the component may have unmounted
      // (surah switch, mode toggle) while it was open. A stream acquired for a
      // dead instance must be released here — nothing else ever will.
      if (disposedRef.current) {
        stream.getTracks().forEach((t) => t.stop())
        return false
      }
      streamRef.current = stream
      startedAtRef.current = Date.now()
      startSegment(stream)
      startMetering(stream)
      setRecording(true)
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not access the microphone')
      return false
    } finally {
      startingRef.current = false
    }
  }, [startSegment, startMetering])

  const releaseStream = useCallback(() => {
    stopMetering()
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    setRecording(false)
  }, [stopMetering])

  const stop = useCallback((): Promise<Recording> => {
    return new Promise((resolve, reject) => {
      const mr = mediaRef.current
      if (!mr || mr.state === 'inactive') {
        // No recorder to flush — but the mic may still be live: a cycle()
        // handover is exactly this state (mr.stop() already called, onstop not
        // yet fired). Release the stream unconditionally, or a Stop tapped in
        // that window leaves the mic hot while the UI shows idle; cycle()
        // re-checks streamRef before restarting a segment.
        releaseStream()
        // Without the rejection the promise never settles and the caller hangs
        reject(new Error('No active recording'))
        return
      }
      finishRef.current = (rec) => {
        releaseStream()
        resolve(rec)
      }
      mr.stop()
    })
  }, [releaseStream])

  /** Everything recorded in the current segment, as a self-contained clip. */
  const snapshot = useCallback(async (): Promise<Snapshot | null> => {
    const mr = mediaRef.current
    if (!mr || mr.state !== 'recording') return null

    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, FLUSH_TIMEOUT_MS)
      flushWaitersRef.current.push(() => {
        clearTimeout(timer)
        resolve()
      })
      mr.requestData()
    })

    const chunks = chunksRef.current
    if (!chunks.length) return null
    return {
      blob: new Blob(chunks, { type: mr.mimeType || 'audio/webm' }),
      sinceMs: Date.now() - segStartedAtRef.current,
    }
  }, [])

  /** Begin a fresh segment on the same mic stream, so snapshots stay short. */
  const cycle = useCallback(async () => {
    const stream = streamRef.current
    const mr = mediaRef.current
    if (!stream || !mr || mr.state !== 'recording') return
    await new Promise<void>((resolve) => {
      finishRef.current = () => resolve()
      mr.stop()
    })
    // stop() (or unmount) may have released the mic while the segment flushed —
    // restarting then would silently record on a stream the UI believes is dead.
    if (streamRef.current !== stream || disposedRef.current) return
    startSegment(stream)
  }, [startSegment])

  // Leaving the page mid-session must not leave the mic light on.
  useEffect(() => {
    // Re-arm on every setup: StrictMode (dev) runs mount effects as
    // setup → cleanup → setup, and a ref survives that simulated cycle — without
    // this line the flag stays true and every start() silently discards the
    // stream it just acquired, killing all recording in dev.
    disposedRef.current = false
    return () => {
      disposedRef.current = true
      cancelAnimationFrame(rafRef.current)
      const ctx = audioCtxRef.current
      if (ctx && ctx.state !== 'closed') void ctx.close()
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
  }, [])

  return { recording, error, start, stop, snapshot, cycle, levelRef }
}

export type RecorderApi = ReturnType<typeof useRecorder>
