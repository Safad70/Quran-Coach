import { useEffect, useMemo, useRef } from 'react'
import { buildCoaching } from '../lib/coach'
import { flattenVerses, opsForAyah, statsFor, type FlatWord, type FollowState } from '../lib/follow'
import type { SessionResult } from '../lib/progress'
import type { Verse } from '../lib/quran'
import { parseTajweedWords } from '../lib/tajweed'
import { GroqProxyTranscriber } from '../lib/transcriber'
import { useLiveFollow } from '../lib/useLiveFollow'
import { useRecorder } from '../lib/useRecorder'
import MicMeter from './MicMeter'
import VerseList, { type RenderAyah, type RenderWord } from './VerseList'
import { MicIcon, StopIcon } from './Icons'

// Live follow-along: one mic tap, then the page follows the recitation — words
// colour in as they're heard, the current ayah scrolls itself into view, and
// mistakes surface while you recite rather than at the end.

const transcriber = new GroqProxyTranscriber()

interface Props {
  verses: Verse[]
  surah: number
  hideText: boolean
  showTajweed: boolean
  showTranslation: boolean
  /** Scroll to and highlight this ayah when idle (a "find my place" jump). */
  focusAyah?: number | null
  onSessionComplete: (r: SessionResult) => void
}

const ayahOf = (v: Verse) => Number(v.verse_key.split(':')[1])

/** Ayat the cursor passed completely, plus overall word tallies. */
function summarize(words: FlatWord[], st: FollowState) {
  const stats = statsFor(st.status)
  const lastIdxByAyah = new Map<number, number>()
  for (const w of words) lastIdxByAyah.set(w.ayah, w.idx)
  let ayatCompleted = 0
  for (const last of lastIdxByAyah.values()) if (last < st.cursor) ayatCompleted++
  return { ...stats, ayatCompleted }
}

export default function LiveSession({
  verses,
  surah,
  hideText,
  showTajweed,
  showTranslation,
  focusAyah,
  onSessionComplete,
}: Props) {
  const recorder = useRecorder()
  const words = useMemo(() => flattenVerses(verses), [verses])
  const live = useLiveFollow(words, transcriber, recorder)
  const st = live.state

  // Changing surah remounts this component (App keys it by surah), and
  // useLiveFollow releases the mic on unmount — no extra teardown needed here.

  // Bank the session once, when listening ends — whether the reciter stopped or
  // reached the end of the surah.
  const bankedRef = useRef(false)
  useEffect(() => {
    if (live.listening) {
      bankedRef.current = false
      return
    }
    if (bankedRef.current || !st) return
    const s = summarize(words, st)
    if (s.attempted === 0) return
    bankedRef.current = true
    onSessionComplete({ surah, ayat: s.ayatCompleted, words: s.attempted, correct: s.ok })
  }, [live.listening, st, words, surah, onSessionComplete])

  const cursor = st?.cursor ?? 0
  const currentAyah = words.length ? words[Math.min(cursor, words.length - 1)].ayah : 1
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

  const ayat: RenderAyah[] = useMemo(() => {
    const byAyah = new Map<number, RenderWord[]>()
    for (const w of words) {
      const list = byAyah.get(w.ayah) ?? []
      const gloss = meanings.get(w.ayah)?.[list.length]
      list.push({
        uthmani: w.uthmani,
        status: st?.status[w.idx],
        ungraded: st?.ungraded[w.idx],
        meaning: gloss?.meaning,
        transliteration: gloss?.transliteration,
      })
      byAyah.set(w.ayah, list)
    }
    return verses.map((v) => {
      const a = ayahOf(v)
      return {
        ayah: a,
        words: byAyah.get(a) ?? [],
        tajweed: parseTajweedWords(v.text_uthmani_tajweed),
        translation: v.translation,
      }
    })
  }, [words, verses, st, meanings])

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
      <section className="py-2">
        <VerseList
          ayat={ayat}
          currentAyah={live.listening || showResults ? currentAyah : (focusAyah ?? undefined)}
          caret={live.listening ? cursor - ayahStartIdx : undefined}
          hideText={hideText}
          showTajweed={showTajweed}
          showTranslation={showTranslation}
          reciting={live.listening}
        />
      </section>

      <section className="rounded-card border bg-surface p-5">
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
      </section>

      {showResults && (
        <section className="rounded-card border bg-surface p-5">
          <div className="mb-3 flex items-center justify-between">
            <p className="text-body font-medium">Results</p>
            <span className="rounded-full bg-sunken px-2.5 py-1 text-meta text-ink-2">
              {stats!.ok} correct · {stats!.sub} wrong · {stats!.del} missed · {stats!.pct}%
            </span>
          </div>

          {coaching.length === 0 ? (
            <p className="text-body text-ok">Mā shāʾ Allāh — every word we heard matched the verse.</p>
          ) : (
            <div className="space-y-3">
              {coaching.map(({ ayah, coaching: c }) => (
                <div key={ayah} className="rounded-field bg-sunken p-3">
                  <p className="mb-1 text-meta font-medium text-muted">Ayah {ayah}</p>
                  {c.hedge && <p className="mb-1 text-meta text-missed">{c.hedge}</p>}
                  {c.note && <p className="mb-1 text-meta text-muted">{c.note}</p>}
                  <ul className="space-y-1">
                    {c.tips.map((t, i) => (
                      <li key={i} dir="auto" className="text-body text-ink">
                        • {t}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}

          {ungradedCount > 0 && (
            <p className="mt-3 text-meta text-muted">
              {ungradedCount} word{ungradedCount === 1 ? '' : 's'} couldn’t be heard clearly (shown dotted) and were
              left out of the score rather than counted against you.
            </p>
          )}
          <p className="mt-3 text-meta text-muted">
            Green = correct, red = wrong, amber = missed. Words after where you stopped are left unmarked.
          </p>
        </section>
      )}
    </>
  )
}
