import { useEffect, useRef } from 'react'
import type { SessionResult } from './progress'

/**
 * Report a finished session's result exactly once.
 *
 * `settled` is "the session is over and its numbers are final". While it is
 * false the hook re-arms, so the next session banks again; while it is true the
 * first non-null result is reported and further renders do nothing. Both
 * session modes used to hand-roll this with a bankedRef each.
 */
export function useBankOnce(
  settled: boolean,
  result: SessionResult | null,
  onSessionComplete: (r: SessionResult) => void,
) {
  const bankedRef = useRef(false)
  useEffect(() => {
    if (!settled) {
      bankedRef.current = false
      return
    }
    if (bankedRef.current || !result) return
    bankedRef.current = true
    onSessionComplete(result)
  }, [settled, result, onSessionComplete])
}
