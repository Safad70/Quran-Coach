import { useEffect, useMemo, useRef } from 'react'
import { buildCoaching } from '../lib/coach'
import { flattenVerses, opsForAyah, statsFor, type FlatWord, type FollowState } from '../lib/follow'
import type { SessionResult } from '../lib/progress'
import { ayahOf, type Verse } from '../lib/quran'
import { parseTajweedWords, type TajweedWord } from '../lib/tajweed'
import { defaultTranscriber } from '../lib/transcriber'
import { useBankOnce } from '../lib/useBankOnce'
import { useLiveFollow } from '../lib/useLiveFollow'
import { useRecorder } from '../lib/useRecorder'
import MicMeter from './MicMeter'
import ResultsCard, { CoachingTips } from './ResultsCard'
import StickyControlBar from './StickyControlBar'
import VerseList, { type RenderAyah } from './VerseList'
import { MicIcon, StopIcon } from './Icons'

// Live follow-along: one mic tap, then the page follows the recitation — words
// colour in as they're heard, the current ayah scrolls itself into view, and
// mistakes surface while you recite rather than at the end.

interface Props {
  verses: Verse[]
  surah: number
  hideText: boolean
  showTajweed: boolean
  showTranslation: boolean
  /** Scroll to and highlight this ayah when idle (a "find my place" jump). */
  focusAyah?: number | null
  /** Bump to re-fire the jump scroll even for the same ayah. */
  focusNonce?: number
  /** The jump was acted on (a session started) — the owner can clear it. */
  onFocusConsumed?: () => void
  /** Element under the header that the sticky control bar portals into. */
  controlsHost: HTMLElement | null
  onSessionComplete: (r: SessionResult) => void
}

/** Ayat the cursor passed completely, plus overall word tallies. */
function summarize(words: FlatWord[], st: FollowState) {
  const stats = statsFor(st.status)
  const lastIdxByAyah = new Map<number, number>()
  for (const w of words) lastIdxByAyah.set(w.ayah, w.idx)
  let ayatCompleted = 0
  for (const last of lastIdxByAyah.values()) if (last < st.cursor) ayatCompleted++
  return { ...stats, ayatCompleted }
}

/** Everything about an ayah that does NOT change during a session. */
interface AyahSkeleton {
  ayah: number
  /** Index of this ayah's first word in the flattened word stream. */
  startIdx: number
  words: { uthmani: string; meaning?: string; transliteration?: string }[]
  tajweed: TajweedWord[]
  translation?: string
}

export default function LiveSession({
  verses,
  surah,
  hideText,
  showTajweed,
  showTranslation,
  focusAyah,
  focusNonce,
  onFocusConsumed,
  controlsHost,
  onSessionComplete,
}: Props) {
  const recorder = useRecorder()
  const words = useMemo(() => flattenVerses(verses), [verses])
  const live = useLiveFollow(words, defaultTranscriber, recorder)
  const st = live.state

  // Changing surah remounts this component (App keys it by surah), and
  // useLiveFollow releases the mic on unmount — no extra teardown needed here.

  // Once a session starts, a pending "find my place" jump has served its
  // purpose — consuming it stops it from re-scrolling stale targets later.
  useEffect(() => {
    if (live.listening) onFocusConsumed?.()
  }, [live.listening, onFocusConsumed])

  // Bank the session once, when listening ends — whether the reciter stopped or
  // reached the end of the surah.
  const result = useMemo<SessionResult | null>(() => {
    if (!st) return null
    const s = summarize(words, st)
    return s.attempted > 0 ? { surah, ayat: s.ayatCompleted, words: s.attempted, correct: s.ok } : null
  }, [st, words, surah])
  useBankOnce(!live.listening, result, onSessionComplete)

  const cursor = st?.cursor ?? 0
  // in range: index is clamped to [0, words.length - 1] and non-empty checked first
  const currentAyah = words.length ? words[Math.min(cursor, words.length - 1)]!.ayah : 1
  const ayahStartIdx = useMemo(() => {
    const first = words.find((w) => w.ayah === currentAyah)
    return first?.idx ?? 0
  }, [words, currentAyah])

  // Word meanings come from the verse payload, which keeps only real words —
  // the same filter flattenVerses applies — so the indexes line up.
  const meanings = useMemo(() => {
    const m = new Map<number, { meaning?: string; transliteration?: string }[]>()
    for (const v of verses) {
      m.set(
        ayahOf(v),
        v.words.map((w) => ({ meaning: w.translation, transliteration: w.transliteration })),
      )
    }
    return m
  }, [verses])

  // Static per-session work — tajweed parsing above all — happens exactly once
  // per surah here, NOT inside the per-tick memo below. Parsing 286 ayat of
  // markup on every 800 ms tick was the single largest recurring CPU cost.
  const skeletons = useMemo<AyahSkeleton[]>(() => {
    const byAyah = new Map<number, { startIdx: number; words: AyahSkeleton['words'] }>()
    for (const w of words) {
      let entry = byAyah.get(w.ayah)
      if (!entry) {
        entry = { startIdx: w.idx, words: [] }
        byAyah.set(w.ayah, entry)
      }
      const gloss = meanings.get(w.ayah)?.[entry.words.length]
      entry.words.push({ uthmani: w.uthmani, meaning: gloss?.meaning, transliteration: gloss?.transliteration })
    }
    return verses.map((v) => {
      const a = ayahOf(v)
      const entry = byAyah.get(a)
      return {
        ayah: a,
        startIdx: entry?.startIdx ?? 0,
        words: entry?.words ?? [],
        tajweed: parseTajweedWords(v.text_uthmani_tajweed),
        translation: v.translation,
      }
    })
  }, [words, verses, meanings])

  // Per-tick: overlay word statuses, KEEPING each unchanged ayah's previous
  // object identity so its memoized row skips re-render. Only ayat between the
  // anchor and the cursor can change on a tick, so nearly every row bails.
  const prevRef = useRef<{ skeletons: AyahSkeleton[]; ayat: RenderAyah[] } | null>(null)
  const ayat = useMemo<RenderAyah[]>(() => {
    const prev = prevRef.current?.skeletons === skeletons ? prevRef.current.ayat : null
    const next = skeletons.map((sk, k) => {
      const prevA = prev?.[k]
      if (prevA) {
        let same = true
        for (let j = 0; j < sk.words.length; j++) {
          const i = sk.startIdx + j
          // in range: prevA was built from this same skeleton (identity-checked
          // above), so prevA.words and sk.words are index-aligned
          const w = prevA.words[j]!
          if (w.status !== st?.status[i] || !!w.ungraded !== !!st?.ungraded[i]) {
            same = false
            break
          }
        }
        if (same) return prevA
      }
      return {
        ayah: sk.ayah,
        words: sk.words.map((w, j) => ({
          ...w,
          status: st?.status[sk.startIdx + j],
          ungraded: st?.ungraded[sk.startIdx + j],
        })),
        tajweed: sk.tajweed,
        translation: sk.translation,
      }
    })
    prevRef.current = { skeletons, ayat: next }
    return next
  }, [skeletons, st])

  const stats = st ? statsFor(st.status) : null
  const showResults = !live.listening && !!st && (stats?.attempted ?? 0) > 0

  const coaching = useMemo(() => {
    if (!showResults || !st) return []
    const ayatWithWork = [...new Set(words.map((w) => w.ayah))]
    return ayatWithWork
      .map((ayah) => {
        const { ops, refWords } = opsForAyah(words, st, ayah)
        if (!ops.length) return null
        const M = ops.filter((o) => o.type === 'ok').length
        const S = ops.filter((o) => o.type === 'sub').length
        const D = ops.filter((o) => o.type === 'del').length
        if (S + D === 0) return null
        return {
          ayah,
          coaching: buildCoaching(
            ops,
            refWords.map((w) => ({ uthmani: w.uthmani, ayah })),
            { M, S, D, I: 0, N: ops.length },
          ),
        }
      })
      .filter((x): x is { ayah: number; coaching: ReturnType<typeof buildCoaching> } => x !== null)
  }, [showResults, st, words])

  const ungradedCount = st ? st.ungraded.filter(Boolean).length : 0

  return (
    <>
      <StickyControlBar host={controlsHost}>
        <div className="flex items-center gap-4">
          <div className="relative h-16 w-16 shrink-0">
            {live.listening && <MicMeter levelRef={recorder.levelRef} active />}
            <button
              onClick={() => (live.listening ? void live.stop() : void live.start())}
              aria-label={live.listening ? 'Stop reciting' : 'Start reciting'}
              className={`relative flex h-16 w-16 items-center justify-center rounded-full text-2xl text-white shadow-sm transition-colors ${
                live.listening ? 'bg-wrong hover:brightness-110' : 'bg-accent hover:brightness-110'
              }`}
            >
              {live.listening ? <StopIcon className="size-7" /> : <MicIcon className="size-7" />}
            </button>
          </div>

          <div className="min-w-0 flex-1">
            {live.listening ? (
              <>
                <p className="text-body font-medium text-ink">
                  Ayah {currentAyah} of {verses.length}
                  {live.thinking && <span className="ml-2 text-meta font-normal text-muted">listening…</span>}
                </p>
                <p className="text-meta text-muted">
                  {stats && stats.attempted > 0
                    ? `${stats.ok} correct · ${stats.sub} wrong · ${stats.del} missed`
                    : 'Begin whenever you’re ready — just recite.'}
                </p>
              </>
            ) : showResults ? (
              <>
                <p className="text-body font-medium text-ink">
                  {stats!.ok} of {stats!.attempted} words correct ({stats!.pct}%)
                </p>
                <button onClick={live.reset} className="text-meta text-ok underline hover:text-ok">
                  Recite this surah again
                </button>
              </>
            ) : (
              <p className="text-meta text-muted">
                Tap the mic and recite. The words light up as you go — no need to tap between ayat.
              </p>
            )}
          </div>
        </div>

        {live.error && <p className="mt-3 text-meta text-missed">{live.error}</p>}
        {recorder.error && <p className="mt-3 text-meta text-wrong">Mic: {recorder.error}</p>}
        {live.finished && <p className="mt-3 text-body text-ok">You reached the end of the surah.</p>}
      </StickyControlBar>

      <section className="py-2">
        {/* A pending find-my-place jump outranks the finished session's cursor:
            while results are shown the jump is not yet consumed, and scrolling
            to currentAyah instead would answer the user's explicit action with
            the wrong verse. */}
        <VerseList
          ayat={ayat}
          currentAyah={live.listening ? currentAyah : (focusAyah ?? (showResults ? currentAyah : undefined))}
          caret={live.listening ? cursor - ayahStartIdx : undefined}
          focusNonce={focusNonce}
          hideText={hideText}
          showTajweed={showTajweed}
          showTranslation={showTranslation}
          reciting={live.listening}
        />
      </section>

      {showResults && (
        <ResultsCard
          title="Results"
          pill={`${stats!.ok} correct · ${stats!.sub} wrong · ${stats!.del} missed · ${stats!.pct}%`}
          footnote="Green = correct, red = wrong, amber = missed. Words after where you stopped are left unmarked."
        >
          {coaching.length === 0 ? (
            <p className="text-body text-ok">Mā shāʾ Allāh — every word we heard matched the verse.</p>
          ) : (
            <div className="space-y-3">
              {coaching.map(({ ayah, coaching: c }) => (
                <CoachingTips key={ayah} ayah={ayah} coaching={c} />
              ))}
            </div>
          )}
          {ungradedCount > 0 && (
            <p className="mt-3 text-meta text-muted">
              {ungradedCount} word{ungradedCount === 1 ? '' : 's'} couldn’t be heard clearly (shown dotted) and were
              left out of the score rather than counted against you.
            </p>
          )}
        </ResultsCard>
      )}
    </>
  )
}
