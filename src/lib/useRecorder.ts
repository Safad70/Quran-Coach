import { useCallback, useRef, useState } from 'react'

// Microphone capture via MediaRecorder. stop() resolves with the recorded clip
// so the caller can hand it straight to a Transcriber.

export interface Recording {
  blob: Blob
  url: string
  durationMs: number
}

export function useRecorder() {
  const [recording, setRecording] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const mediaRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const startedAtRef = useRef(0)
  const resolveRef = useRef<((r: Recording) => void) | null>(null)

  const start = useCallback(async () => {
    setError(null)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const mr = new MediaRecorder(stream)
      chunksRef.current = []
      mr.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data)
      }
      mr.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: mr.mimeType || 'audio/webm' })
        const rec: Recording = {
          blob,
          url: URL.createObjectURL(blob),
          durationMs: Date.now() - startedAtRef.current,
        }
        stream.getTracks().forEach((t) => t.stop())
        setRecording(false)
        resolveRef.current?.(rec)
        resolveRef.current = null
      }
      mediaRef.current = mr
      startedAtRef.current = Date.now()
      mr.start()
      setRecording(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not access the microphone')
    }
  }, [])

  const stop = useCallback((): Promise<Recording> => {
    return new Promise((resolve) => {
      resolveRef.current = resolve
      mediaRef.current?.stop()
    })
  }, [])

  return { recording, error, start, stop }
}
