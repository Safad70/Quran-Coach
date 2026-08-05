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
  url: string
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
      finish?.({ blob, url: URL.createObjectURL(blob), durationMs: Date.now() - startedAtRef.current })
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
    setError(null)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      streamRef.current = stream
      startedAtRef.current = Date.now()
      startSegment(stream)
      startMetering(stream)
      setRecording(true)
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not access the microphone')
      return false
    }
  }, [startSegment, startMetering])

  const stop = useCallback((): Promise<Recording> => {
    return new Promise((resolve, reject) => {
      const mr = mediaRef.current
      if (!mr || mr.state === 'inactive') {
        // Without this guard the promise never settles and the caller hangs forever
        reject(new Error('No active recording'))
        return
      }
      finishRef.current = (rec) => {
        stopMetering()
        streamRef.current?.getTracks().forEach((t) => t.stop())
        streamRef.current = null
        setRecording(false)
        resolve(rec)
      }
      mr.stop()
    })
  }, [stopMetering])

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
    startSegment(stream)
  }, [startSegment])

  const segmentAgeMs = useCallback(() => (segStartedAtRef.current ? Date.now() - segStartedAtRef.current : 0), [])

  // Leaving the page mid-session must not leave the mic light on.
  useEffect(
    () => () => {
      cancelAnimationFrame(rafRef.current)
      const ctx = audioCtxRef.current
      if (ctx && ctx.state !== 'closed') void ctx.close()
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    },
    [],
  )

  return { recording, error, start, stop, snapshot, cycle, segmentAgeMs, levelRef }
}

export type RecorderApi = ReturnType<typeof useRecorder>
