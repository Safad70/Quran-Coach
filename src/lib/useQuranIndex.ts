import { useCallback, useRef, useState } from 'react'
import { buildIndex, fetchCorpus, type QuranIndex } from './locate'

// Lazily loads the full-Qur'an index used by "recite anywhere".
//
// The corpus is ~1.6 MB, so it is fetched only when the feature is first used —
// never on page load. No local persistence is needed: the endpoint serves
// `Cache-Control: public, max-age=691200` (8 days), so a repeat visit is a browser
// cache hit, and building the index from it takes ~100 ms.

export interface QuranIndexApi {
  /** Fetch + build if needed. Concurrent callers share one in-flight load. */
  ensure: () => Promise<QuranIndex | null>
  ready: boolean
  loading: boolean
  error: string | null
}

export function useQuranIndex(): QuranIndexApi {
  const [ready, setReady] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const indexRef = useRef<QuranIndex | null>(null)
  const inflightRef = useRef<Promise<QuranIndex | null> | null>(null)

  const ensure = useCallback(async (): Promise<QuranIndex | null> => {
    if (indexRef.current) return indexRef.current
    if (inflightRef.current) return inflightRef.current

    setLoading(true)
    setError(null)
    const load = (async () => {
      try {
        const index = buildIndex(await fetchCorpus())
        indexRef.current = index
        setReady(true)
        return index
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not load the Qur’an index')
        return null
      } finally {
        setLoading(false)
        inflightRef.current = null
      }
    })()
    inflightRef.current = load
    return load
  }, [])

  return { ensure, ready, loading, error }
}
