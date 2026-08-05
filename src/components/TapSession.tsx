import { useEffect, useMemo, useRef, useState } from 'react'
import { align, type AlignResult } from '../lib/align'
import { chunkRecording, sliceAt, type AudioChunk } from '../lib/chunk'
import { buildCoaching, type Coaching } from '../lib/coach'
import type { WordStatus } from '../lib/follow'
import { hypTokens, normalizeAr } from '../lib/normalize'
import type { SessionResult } from '../lib/progress'
import type { Verse } from '../lib/quran'
import { parseTajweedWords } from '../lib/tajweed'
import { GroqProxyTranscriber, type TranscriptResult } from '../lib/transcriber'
import { useRecorder } from '../lib/useRecorder'
import VerseList, { type RenderAyah } from './VerseList'

// Tap-per-ayah mode: one continuous recording, a tap to mark each ayah boundary,
// and everything graded at the end.
//
// Kept alongside live following as the offline-friendly, lower-bandwidth path —
// it makes exactly one transcription request per ayah instead of one every couple
// of seconds, and it never needs to guess where the reciter is.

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

function ayahRefWords(v: Verse) {
  return v.words
    .map((w) => ({
      uthmani: w.text_uthmani,
      norm: normalizeAr(w.text_imlaei),
      meaning: w.translation,
      transliteration: w.transliteration,
    }))
    .filter((w) => w.norm.length > 0)
}

// Split a long clip at pauses and transcribe each piece (Whisper is reliable on
// short audio); rejoin. Falls back to a single pass if splitting fails.
async function transcribeMaybeChunked(
  blob: Blob,
  onProgress: (s: string | null) => void,
): Promise<TranscriptResult> {
  let chunks: AudioChunk[] = []
  try {
    chunks = await chunkRecording(blob)
  } catch {
    chunks = []
  }
  if (chunks.length <= 1) return transcriber.transcribe(blob)
  const texts: string[] = []
  let dur = 0
  let lp = 0
  let lpn = 0
  for (let i = 0; i < chunks.length; i++) {
    onProgress(`piece ${i + 1}/${chunks.length}…`)
    try {
      const r = await transcriber.transcribe(chunks[i].blob)
      texts.push(r.text)
      if (r.durationSec) dur += r.durationSec
      if (r.avgLogprob != null) {
        lp += r.avgLogprob
        lpn++
      }
    } catch (e) {
      // One failed chunk (e.g. a transient 429) shouldn't abort the whole ayah
      console.error(`transcribe chunk ${i + 1}/${chunks.length} failed`, e)
      texts.push('')
    }
  }
  return {
    text: texts.join(' ').replace(/\s+/g, ' ').trim(),
    durationSec: dur || undefined,
    avgLogprob: lpn ? lp / lpn : undefined,
  }
}

interface AyahView {
  a: number
  render: RenderAyah
  res: AlignResult | null
  coaching: Coaching | null
  unheard: boolean
}

export default function TapSession({
  verses,
  surah,
  hideText,
  showTajweed,
  showTranslation,
  focusAyah,
  onSessionComplete,
}: Props) {
  const { recording, error: micError, start, stop } = useRecorder()
  const versesCount = verses.length

  const [current, setCurrent] = useState(1)
  const marksRef = useRef<number[]>([]) // boundary timestamps (s) from Next taps
  const recStartRef = useRef(0)
  const [ayahTr, setAyahTr] = useState<Record<number, TranscriptResult>>({})
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [showResults, setShowResults] = useState(false)

  useEffect(() => {
    setCurrent(1)
    marksRef.current = []
    setAyahTr({})
    setShowResults(false)
    setErr(null)
  }, [surah])

  const views = useMemo<AyahView[]>(
    () =>
      verses.map((v) => {
        const a = ayahOf(v)
        const ref = ayahRefWords(v)
        const tajweed = parseTajweedWords(v.text_uthmani_tajweed)
        const asWord = (w: (typeof ref)[number], status?: WordStatus) => ({
          uthmani: w.uthmani,
          status,
          meaning: w.meaning,
          transliteration: w.transliteration,
        })
        const plain: RenderAyah = {
          ayah: a,
          words: ref.map((w) => asWord(w)),
          tajweed,
          translation: v.translation,
        }

        const tr = ayahTr[a]
        if (!tr) return { a, render: plain, res: null, coaching: null, unheard: false }

        const hyp = hypTokens(tr.text)
        if (hyp.length === 0) return { a, render: plain, res: null, coaching: null, unheard: true }

        const res = align(
          ref.map((w) => w.norm),
          hyp,
        )
        const types: (WordStatus | undefined)[] = new Array(ref.length).fill(undefined)
        let ri = 0
        for (const op of res.ops) {
          if (op.type === 'ins') continue
          types[ri] = op.type as WordStatus
          ri++
        }
        const coaching = buildCoaching(
          res.ops,
          ref.map((w) => ({ uthmani: w.uthmani, ayah: a })),
          { M: res.M, S: res.S, D: res.D, I: res.I, N: res.N },
          { durationSec: tr.durationSec, avgLogprob: tr.avgLogprob },
        )
        return {
          a,
          render: { ayah: a, words: ref.map((w, i) => asWord(w, types[i])), tajweed, translation: v.translation },
          res,
          coaching,
          unheard: false,
        }
      }),
    [verses, ayahTr],
  )

  const summary = useMemo(() => {
    let M = 0
    let S = 0
    let D = 0
    let graded = 0
    for (const v of views)
      if (v.res) {
        M += v.res.M
        S += v.res.S
        D += v.res.D
        graded++
      }
    const total = M + S + D
    return { M, S, D, graded, total, pct: total ? Math.round((M / total) * 100) : 0 }
  }, [views])

  // Bank the graded session once its results settle.
  const bankedRef = useRef(false)
  useEffect(() => {
    if (!showResults || busy) return
    if (bankedRef.current || summary.total === 0) return
    bankedRef.current = true
    onSessionComplete({ surah, ayat: summary.graded, words: summary.total, correct: summary.M })
  }, [showResults, busy, summary, surah, onSessionComplete])

  async function startSession() {
    setErr(null)
    setShowResults(false)
    setAyahTr({})
    marksRef.current = []
    bankedRef.current = false
    setCurrent(1)
    await start()
    recStartRef.current = Date.now()
  }

  function nextAyah() {
    if (!recording) return
    marksRef.current = [...marksRef.current, (Date.now() - recStartRef.current) / 1000]
    setCurrent((c) => Math.min(versesCount, c + 1))
  }

  async function finishAndGrade() {
    if (!recording) {
      setErr('Tap Start and recite first.')
      return
    }
    let rec: Awaited<ReturnType<typeof stop>>
    try {
      rec = await stop()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
      return
    }
    // Read marks from the ref: the state value in this closure can be stale if
    // Next and Finish are tapped in quick succession (drops the last boundary).
    const bounds = marksRef.current
    setBusy(true)
    setShowResults(true)
    setErr(null)
    try {
      let clips: Blob[]
      try {
        clips = await sliceAt(rec.blob, bounds)
      } catch {
        clips = [rec.blob]
      }
      const trs: Record<number, TranscriptResult> = {}
      for (let i = 0; i < clips.length; i++) {
        const ayah = 1 + i
        if (ayah > versesCount) break
        setProgress(`grading ayah ${ayah} (${i + 1}/${clips.length})…`)
        trs[ayah] = await transcribeMaybeChunked(clips[i], setProgress)
      }
      setAyahTr(trs)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  function resetSession() {
    setAyahTr({})
    marksRef.current = []
    bankedRef.current = false
    setCurrent(1)
    setShowResults(false)
    setErr(null)
  }

  return (
    <>
      <section className="py-2">
        <VerseList
          ayat={views.map((v) => v.render)}
          currentAyah={showResults ? undefined : recording ? current : (focusAyah ?? current)}
          hideText={hideText}
          showTajweed={showTajweed}
          showTranslation={showTranslation}
          reciting={recording}
        />
      </section>

      <section className="rounded-card border bg-surface p-5">
        {showResults ? (
          <button onClick={resetSession} className="rounded-field bg-ink px-4 py-2 text-body font-medium text-white">
            Practice this surah again
          </button>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            {!recording ? (
              <button
                onClick={startSession}
                className="rounded-field bg-accent px-4 py-2 text-body font-medium text-white hover:brightness-110"
              >
                Start reciting
              </button>
            ) : (
              <>
                <span className="text-body font-medium">
                  Reciting ayah {current} of {versesCount}
                </span>
                {current < versesCount && (
                  <button
                    onClick={nextAyah}
                    className="rounded-field bg-accent px-4 py-2 text-body font-medium text-white hover:brightness-110"
                  >
                    Next
                  </button>
                )}
                <button onClick={finishAndGrade} className="rounded-field bg-ink px-4 py-2 text-body font-medium text-white">
                  Finish &amp; grade
                </button>
              </>
            )}
          </div>
        )}
        {busy && <p className="mt-2 text-meta text-muted">{progress ?? 'Grading…'}</p>}
        {micError && <p className="mt-2 text-meta text-wrong">Mic: {micError}</p>}
        {!showResults && !recording && (
          <p className="mt-3 text-meta text-muted">
            Tap <b>Start</b>, recite ayah 1, then <b>Next</b> for each following ayah — it keeps recording the whole
            time. Tap <b>Finish</b> to grade them all (it splits your recording at the Next taps). Pause briefly
            between ayat for the cleanest split.
          </p>
        )}
        {err && <p className="mt-2 text-meta text-wrong">{err}</p>}
      </section>

      {showResults && !busy && (
        <section className="rounded-card border bg-surface p-5">
          <div className="mb-3 flex items-center justify-between">
            <p className="text-body font-medium">Results — {summary.graded} ayat</p>
            <span className="rounded-full bg-sunken px-2.5 py-1 text-meta text-ink-2">
              {summary.M} correct · {summary.S} wrong · {summary.D} missed · {summary.pct}%
            </span>
          </div>
          {summary.S + summary.D === 0 && !views.some((v) => v.unheard) ? (
            <p className="text-body text-ok">Mā shāʾ Allāh — every word matched across all ayat.</p>
          ) : (
            <div className="space-y-3">
              {views
                .filter((v) => v.res && v.res.S + v.res.D + v.res.I > 0 && v.coaching)
                .map((v) => (
                  <div key={v.a} className="rounded-field bg-sunken p-3">
                    <p className="mb-1 text-meta font-medium text-muted">Ayah {v.a}</p>
                    {v.coaching!.hedge && <p className="mb-1 text-meta text-missed">{v.coaching!.hedge}</p>}
                    {v.coaching!.note && <p className="mb-1 text-meta text-muted">{v.coaching!.note}</p>}
                    <ul className="space-y-1">
                      {v.coaching!.tips.map((t, i) => (
                        <li key={i} dir="auto" className="text-body text-ink">
                          • {t}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              {views
                .filter((v) => v.unheard)
                .map((v) => (
                  <div key={v.a} className="rounded-field bg-missed-wash p-3 text-body text-missed">
                    Ayah {v.a}: couldn't hear your recitation clearly — re-record (a clearer split / louder mic).
                  </div>
                ))}
            </div>
          )}
          <p className="mt-3 text-meta text-muted">
            Verses above are revealed and coloured: green = correct, red = wrong, amber = missed.
          </p>
        </section>
      )}
    </>
  )
}
