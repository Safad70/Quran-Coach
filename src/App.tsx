import { useEffect, useMemo, useRef, useState } from 'react'
import { getChapters, getChapterVerses, type Chapter, type Verse } from './lib/quran'
import { RECITERS, everyAyahUrl } from './lib/audio'
import { normalizeAr, hypTokens } from './lib/normalize'
import { align, type AlignResult } from './lib/align'
import { GroqProxyTranscriber, type TranscriptResult } from './lib/transcriber'
import { buildCoaching, type Coaching } from './lib/coach'
import { useRecorder } from './lib/useRecorder'
import { chunkRecording, sliceAt, type AudioChunk } from './lib/chunk'
import { parseTajweed, tajweedColor, TAJWEED_RULES, type TajweedRun } from './lib/tajweed'

const transcriber = new GroqProxyTranscriber()
type SegType = 'ok' | 'sub' | 'del'

interface RefWord {
  uthmani: string
  norm: string
}

const ayahOf = (v: Verse) => Number(v.verse_key.split(':')[1])

function ayahRefWords(v: Verse): RefWord[] {
  return v.words
    .map((w) => ({ uthmani: w.text_uthmani, norm: normalizeAr(w.text_imlaei) }))
    .filter((w) => w.norm.length > 0)
}

const segClass = (t?: SegType) =>
  t === 'ok'
    ? 'text-emerald-600'
    : t === 'sub'
      ? 'text-rose-600 underline decoration-wavy decoration-2 underline-offset-4'
      : t === 'del'
        ? 'text-amber-500 line-through opacity-70'
        : 'text-slate-800'

// Split a long clip at pauses and transcribe each piece (Whisper is reliable on
// short audio); rejoin. Falls back to a single pass if splitting fails.
async function transcribeMaybeChunked(blob: Blob, onProgress: (s: string | null) => void): Promise<TranscriptResult> {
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
    const r = await transcriber.transcribe(chunks[i].blob)
    texts.push(r.text)
    if (r.durationSec) dur += r.durationSec
    if (r.avgLogprob != null) {
      lp += r.avgLogprob
      lpn++
    }
  }
  return {
    text: texts.join(' ').replace(/\s+/g, ' ').trim(),
    durationSec: dur || undefined,
    avgLogprob: lpn ? lp / lpn : undefined,
  }
}

function ReferencePlayer({ reciter, surah, ayat }: { reciter: string; surah: number; ayat: number[] }) {
  const [idx, setIdx] = useState(-1)
  const audioRef = useRef<HTMLAudioElement>(null)

  useEffect(() => setIdx(-1), [reciter, surah, ayat])
  useEffect(() => {
    const a = audioRef.current
    if (!a || idx < 0 || idx >= ayat.length) return
    a.src = everyAyahUrl(reciter, surah, ayat[idx])
    a.play().catch(() => {})
  }, [idx, ayat, reciter, surah])

  const playing = idx >= 0 && idx < ayat.length
  return (
    <div className="flex items-center gap-2">
      <button
        onClick={() => setIdx(playing ? -1 : 0)}
        className="rounded-lg border px-3 py-1.5 text-sm hover:bg-slate-50"
      >
        {playing ? '⏸ Stop' : '▶ Reference'}
      </button>
      <audio ref={audioRef} hidden onEnded={() => setIdx((i) => (i + 1 < ayat.length ? i + 1 : -1))} />
    </div>
  )
}

interface AyahView {
  a: number
  words: { uthmani: string; type?: SegType }[]
  res: AlignResult | null
  coaching: Coaching | null
  unheard: boolean
  tajweed: TajweedRun[]
}

export default function App() {
  const [chapters, setChapters] = useState<Chapter[]>([])
  const [surah, setSurah] = useState(1)
  const [reciter, setReciter] = useState(RECITERS[0].folder)
  const [verses, setVerses] = useState<Verse[]>([])
  const [loading, setLoading] = useState(false)
  const [hideText, setHideText] = useState(false)
  const [showTajweed, setShowTajweed] = useState(true)

  const { recording, error: micError, start, stop } = useRecorder()
  const [current, setCurrent] = useState(1) // ayah being recited
  const [marks, setMarks] = useState<number[]>([]) // boundary timestamps (s) from Next taps
  const recStartRef = useRef(0)
  const [ayahTr, setAyahTr] = useState<Record<number, TranscriptResult>>({})
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [showResults, setShowResults] = useState(false)

  useEffect(() => {
    getChapters().then(setChapters).catch((e) => setErr(String(e)))
  }, [])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setVerses([])
    setCurrent(1)
    setMarks([])
    setAyahTr({})
    setShowResults(false)
    setErr(null)
    getChapterVerses(surah)
      .then((v) => !cancelled && setVerses(v))
      .catch((e) => !cancelled && setErr(String(e)))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [surah])

  const chapter = chapters.find((c) => c.id === surah)
  const versesCount = chapter?.verses_count ?? verses.length
  const playAyat = useMemo(() => [current], [current])

  const views = useMemo<AyahView[]>(
    () =>
      verses.map((v) => {
        const a = ayahOf(v)
        const ref = ayahRefWords(v)
        const tajweed = parseTajweed(v.text_uthmani_tajweed)
        const tr = ayahTr[a]
        if (!tr) {
          return { a, words: ref.map((w) => ({ uthmani: w.uthmani })), res: null, coaching: null, unheard: false, tajweed }
        }
        const hyp = hypTokens(tr.text)
        if (hyp.length === 0) {
          return { a, words: ref.map((w) => ({ uthmani: w.uthmani })), res: null, coaching: null, unheard: true, tajweed }
        }
        const res = align(
          ref.map((w) => w.norm),
          hyp,
        )
        const types: (SegType | undefined)[] = new Array(ref.length).fill(undefined)
        let ri = 0
        for (const op of res.ops) {
          if (op.type === 'ins') continue
          types[ri] = op.type as SegType
          ri++
        }
        const words = ref.map((w, i) => ({ uthmani: w.uthmani, type: types[i] }))
        const coaching = buildCoaching(
          res.ops,
          ref.map((w) => ({ uthmani: w.uthmani, ayah: a })),
          { M: res.M, S: res.S, D: res.D, I: res.I, N: res.N },
          { durationSec: tr.durationSec, avgLogprob: tr.avgLogprob },
        )
        return { a, words, res, coaching, unheard: false, tajweed }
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

  // ---- one continuous recording; Next marks an ayah boundary ----
  async function startSession() {
    setErr(null)
    setShowResults(false)
    setAyahTr({})
    setMarks([])
    setCurrent(1)
    await start()
    recStartRef.current = Date.now()
  }

  function nextAyah() {
    if (!recording) return
    setMarks((m) => [...m, (Date.now() - recStartRef.current) / 1000])
    setCurrent((c) => Math.min(versesCount, c + 1))
  }

  async function finishAndGrade() {
    if (!recording) {
      setErr('Tap Start and recite first.')
      return
    }
    const rec = await stop()
    const bounds = marks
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
    setMarks([])
    setCurrent(1)
    setShowResults(false)
    setErr(null)
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800">
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-2xl items-center justify-between px-4 py-4">
          <div>
            <h1 className="text-lg font-semibold">Quran Recitation Coach</h1>
            <p className="text-xs text-slate-500">Free &amp; open-source · Phase 1: word accuracy</p>
          </div>
          <div className="flex flex-col items-end gap-1 text-xs text-slate-600">
            <label className="flex cursor-pointer items-center gap-2">
              <input type="checkbox" checked={hideText} onChange={(e) => setHideText(e.target.checked)} />
              Memorize (hide text)
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input type="checkbox" checked={showTajweed} onChange={(e) => setShowTajweed(e.target.checked)} />
              Tajweed colours
            </label>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-2xl space-y-5 px-4 py-6">
        {/* selectors */}
        <section className="grid grid-cols-2 gap-3">
          <label className="text-sm">
            <span className="mb-1 block text-xs text-slate-500">Surah</span>
            <select
              className="w-full rounded-lg border bg-white px-2 py-2"
              value={surah}
              onChange={(e) => setSurah(Number(e.target.value))}
            >
              {chapters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.id}. {c.name_simple}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs text-slate-500">Reciter</span>
            <select
              className="w-full rounded-lg border bg-white px-2 py-2"
              value={reciter}
              onChange={(e) => setReciter(e.target.value)}
            >
              {RECITERS.map((r) => (
                <option key={r.folder} value={r.folder}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
        </section>

        {/* verses */}
        <section className="rounded-xl border bg-white p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-medium text-slate-500">
              {chapter ? `Surah ${chapter.name_simple} (${surah})` : `Surah ${surah}`}
            </h2>
            {!loading && versesCount > 0 && <ReferencePlayer reciter={reciter} surah={surah} ayat={playAyat} />}
          </div>

          {loading ? (
            <p className="text-sm text-slate-400">Loading surah…</p>
          ) : views.length > 0 ? (
            <>
              <div dir="rtl" className="space-y-2">
                {views.map((v) => {
                  const isCurrent = !showResults && v.a === current
                  const hidden = hideText && !v.res
                  return (
                    <p
                      key={v.a}
                      className={`rounded-lg px-2 text-2xl leading-loose ${isCurrent ? 'bg-emerald-50 ring-1 ring-emerald-200' : ''}`}
                    >
                      {hidden ? (
                        v.words.map((w, i) => (
                          <span key={i} className="mx-0.5 rounded bg-slate-200 px-3 text-transparent select-none">
                            {w.uthmani}
                          </span>
                        ))
                      ) : v.res ? (
                        v.words.map((w, i) => (
                          <span key={i} className={segClass(w.type)}>
                            {' '}
                            {w.uthmani}{' '}
                          </span>
                        ))
                      ) : showTajweed ? (
                        v.tajweed.map((r, i) => (
                          <span key={i} style={r.rule ? { color: tajweedColor(r.rule) } : undefined}>
                            {r.text}
                          </span>
                        ))
                      ) : (
                        v.words.map((w, i) => (
                          <span key={i}>
                            {' '}
                            {w.uthmani}{' '}
                          </span>
                        ))
                      )}
                      <span className="align-middle text-xs text-slate-400">
                        {'﴿'}
                        {v.a}
                        {'﴾'}
                      </span>
                    </p>
                  )
                })}
              </div>
              {showTajweed && !views.every((v) => v.res) && (
                <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-500">
                  {[...new Set(views.flatMap((v) => v.tajweed.map((r) => r.rule).filter((x): x is string => !!x)))].map(
                    (rule) => (
                      <span key={rule} className="flex items-center gap-1">
                        <span
                          className="inline-block h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: tajweedColor(rule) }}
                        />
                        {TAJWEED_RULES[rule]?.label ?? rule}
                      </span>
                    ),
                  )}
                </div>
              )}
            </>
          ) : (
            <p className="text-sm text-rose-500">Could not load this surah.</p>
          )}
        </section>

        {/* controls */}
        <section className="rounded-xl border bg-white p-5">
          {showResults ? (
            <button onClick={resetSession} className="rounded-lg bg-slate-800 px-4 py-2 text-sm font-medium text-white">
              ↺ Practice this surah again
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              {!recording ? (
                <button
                  onClick={startSession}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700"
                >
                  ● Start reciting
                </button>
              ) : (
                <>
                  <span className="text-sm font-medium">
                    Reciting ayah {current} of {versesCount}
                  </span>
                  {current < versesCount && (
                    <button
                      onClick={nextAyah}
                      className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700"
                    >
                      Next ▶
                    </button>
                  )}
                  <button
                    onClick={finishAndGrade}
                    className="rounded-lg bg-slate-800 px-4 py-2 text-sm font-medium text-white"
                  >
                    ✓ Finish &amp; grade
                  </button>
                </>
              )}
            </div>
          )}
          {busy && <p className="mt-2 text-xs text-slate-500">{progress ?? 'Grading…'}</p>}
          {micError && <p className="mt-2 text-xs text-rose-500">Mic: {micError}</p>}
          {!showResults && !recording && (
            <p className="mt-3 text-xs text-slate-400">
              Tap <b>Start</b>, recite ayah 1, then <b>Next</b> for each following ayah — it keeps recording the
              whole time. Tap <b>Finish</b> to grade them all (it splits your recording at the Next taps). Pause
              briefly between ayat for the cleanest split.
            </p>
          )}
        </section>

        {/* results */}
        {showResults && !busy && (
          <section className="rounded-xl border bg-white p-5">
            <div className="mb-3 flex items-center justify-between">
              <p className="text-sm font-medium">Results — {summary.graded} ayat</p>
              <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">
                {summary.M} correct · {summary.S} wrong · {summary.D} missed · {summary.pct}%
              </span>
            </div>
            {summary.S + summary.D === 0 && !views.some((v) => v.unheard) ? (
              <p className="text-sm text-emerald-700">Mā shāʾ Allāh — every word matched across all ayat. ✅</p>
            ) : (
              <div className="space-y-3">
                {views
                  .filter((v) => v.res && v.res.S + v.res.D + v.res.I > 0 && v.coaching)
                  .map((v) => (
                    <div key={v.a} className="rounded-lg bg-slate-50 p-3">
                      <p className="mb-1 text-xs font-medium text-slate-500">Ayah {v.a}</p>
                      {v.coaching!.hedge && <p className="mb-1 text-xs text-amber-700">{v.coaching!.hedge}</p>}
                      {v.coaching!.note && <p className="mb-1 text-xs text-slate-500">{v.coaching!.note}</p>}
                      <ul className="space-y-1">
                        {v.coaching!.tips.map((t, i) => (
                          <li key={i} dir="auto" className="text-sm text-slate-700">
                            • {t}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                {views
                  .filter((v) => v.unheard)
                  .map((v) => (
                    <div key={v.a} className="rounded-lg bg-amber-50 p-3 text-sm text-amber-700">
                      Ayah {v.a}: couldn't hear your recitation clearly — re-record (a clearer split / louder mic).
                    </div>
                  ))}
              </div>
            )}
            <p className="mt-3 text-xs text-slate-400">
              Verses above are revealed and coloured: green = correct, red = wrong, amber = missed.
            </p>
          </section>
        )}

        {err && <p className="text-center text-xs text-rose-500">{err}</p>}
      </main>
      <footer className="mx-auto max-w-2xl px-4 pb-8 text-center text-xs text-slate-400">
        Free &amp; open-source (AGPL-3.0) ·{' '}
        <a
          href="https://github.com/Safad70/Quran-Coach"
          target="_blank"
          rel="noreferrer"
          className="underline hover:text-slate-600"
        >
          source code
        </a>
      </footer>
    </div>
  )
}
