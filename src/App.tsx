import { useEffect, useMemo, useRef, useState } from 'react'
import LiveSession from './components/LiveSession'
import ProgressPanel from './components/ProgressPanel'
import TapSession from './components/TapSession'
import { RECITERS, everyAyahUrl } from './lib/audio'
import { useProgress } from './lib/progress'
import { useTheme, type ThemeChoice } from './lib/useTheme'
import {
  DEFAULT_TRANSLATION,
  TRANSLATIONS,
  getChapters,
  getChapterVerses,
  type Chapter,
  type Verse,
} from './lib/quran'
import FindMyPlace from './components/FindMyPlace'
import { PauseIcon, PlayIcon } from './components/Icons'

type Mode = 'live' | 'tap'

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
      <button onClick={() => setIdx(playing ? -1 : 0)} className="inline-flex items-center gap-1.5 rounded-field border px-3 py-1.5 text-body hover:bg-sunken">
        {playing ? <><PauseIcon className="size-4" /> Stop</> : <><PlayIcon className="size-4" /> Reference</>}
      </button>
      <audio ref={audioRef} hidden onEnded={() => setIdx((i) => (i + 1 < ayat.length ? i + 1 : -1))} />
    </div>
  )
}

export default function App() {
  const [chapters, setChapters] = useState<Chapter[]>([])
  const [surah, setSurah] = useState(1)
  const [reciter, setReciter] = useState(RECITERS[0].folder)
  const [verses, setVerses] = useState<Verse[]>([])
  const [loading, setLoading] = useState(false)
  const [hideText, setHideText] = useState(false)
  const [showTajweed, setShowTajweed] = useState(true)
  const [translationId, setTranslationId] = useState<number | 0>(DEFAULT_TRANSLATION)
  const [mode, setMode] = useState<Mode>('live')
  // Ayah to reveal after a "find my place" jump; cleared once shown.
  const [jumpTo, setJumpTo] = useState<number | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const { progress, record, streak, today } = useProgress()
  const { theme, setTheme } = useTheme()

  useEffect(() => {
    getChapters().then(setChapters).catch((e) => setErr(String(e)))
  }, [])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setVerses([])
    setErr(null)
    getChapterVerses(surah, translationId || undefined)
      .then((v) => !cancelled && setVerses(v))
      .catch((e) => !cancelled && setErr(String(e)))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [surah, translationId])

  const chapter = chapters.find((c) => c.id === surah)
  const firstAyah = useMemo(() => [1], [])

  return (
    <div className="min-h-dvh bg-page text-ink">
      <header className="sticky top-0 z-10 border-b bg-dock backdrop-blur-xl">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <h1 className="text-title font-semibold">Quran Recitation Coach</h1>
            <p className="truncate text-micro text-muted">Free &amp; open-source · follows your recitation live</p>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <div className="flex flex-col items-end gap-1 text-micro text-ink-2">
              <label className="flex cursor-pointer items-center gap-1.5">
                <input type="checkbox" checked={hideText} onChange={(e) => setHideText(e.target.checked)} />
                Memorize
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input type="checkbox" checked={showTajweed} onChange={(e) => setShowTajweed(e.target.checked)} />
                Tajweed
              </label>
            </div>
            <div className="flex items-center rounded-full border p-0.5" role="group" aria-label="Theme">
              {(
                [
                  ['system', 'Auto'],
                  ['light', 'Light'],
                  ['dark', 'Dark'],
                ] as Array<[ThemeChoice, string]>
              ).map(([t, label]) => (
                <button
                  key={t}
                  onClick={() => setTheme(t)}
                  aria-pressed={theme === t}
                  className={`rounded-full px-2 py-1 text-micro transition-colors ${
                    theme === t ? 'bg-accent text-accent-ink' : 'text-muted hover:text-ink'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-2xl space-y-5 px-4 py-6">
        <section className="grid grid-cols-2 gap-3">
          <label className="text-body">
            <span className="mb-1 block text-meta text-muted">Surah</span>
            <select
              className="w-full rounded-field border bg-surface px-2 py-2"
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
          <label className="text-body">
            <span className="mb-1 block text-meta text-muted">Reciter</span>
            <select
              className="w-full rounded-field border bg-surface px-2 py-2"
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

        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="text-body">
            <span className="mb-1 block text-meta text-muted">Translation</span>
            <select
              className="rounded-field border bg-surface px-2 py-2"
              value={translationId}
              onChange={(e) => setTranslationId(Number(e.target.value))}
            >
              <option value={0}>Off</option>
              {TRANSLATIONS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <FindMyPlace
            onJump={(s, a) => {
              setSurah(s)
              setJumpTo(a)
            }}
          />
        </div>

        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-1 rounded-field border bg-surface p-1 text-meta">
            {(
              [
                ['live', 'Live follow'],
                ['tap', 'Tap per ayah'],
              ] as Array<[Mode, string]>
            ).map(([m, label]) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={`rounded-md px-3 py-1.5 transition-colors ${
                  mode === m ? 'bg-accent text-accent-ink' : 'text-ink-2 hover:bg-sunken'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-3">
            <span className="text-body font-medium text-muted">
              {chapter ? `${chapter.name_simple} (${surah})` : `Surah ${surah}`}
            </span>
            {!loading && verses.length > 0 && <ReferencePlayer reciter={reciter} surah={surah} ayat={firstAyah} />}
          </div>
        </div>

        {loading ? (
          <section className="rounded-card border bg-surface p-5">
            <p className="text-body text-muted">Loading surah…</p>
          </section>
        ) : verses.length === 0 ? (
          <section className="rounded-card border bg-surface p-5">
            <p className="text-body text-wrong">Could not load this surah.</p>
          </section>
        ) : mode === 'live' ? (
          <LiveSession
            key={surah}
            verses={verses}
            surah={surah}
            hideText={hideText}
            showTajweed={showTajweed}
            showTranslation={translationId > 0}
            focusAyah={jumpTo}
            onSessionComplete={record}
          />
        ) : (
          <TapSession
            key={surah}
            verses={verses}
            surah={surah}
            hideText={hideText}
            showTajweed={showTajweed}
            showTranslation={translationId > 0}
            focusAyah={jumpTo}
            onSessionComplete={record}
          />
        )}

        <ProgressPanel
          progress={progress}
          streak={streak}
          today={today}
          chapters={chapters}
          onPickSurah={setSurah}
        />

        {err && <p className="text-center text-meta text-wrong">{err}</p>}
      </main>

      <footer className="mx-auto max-w-2xl px-4 pb-8 text-center text-meta text-muted">
        Free &amp; open-source (AGPL-3.0) ·{' '}
        <a
          href="https://github.com/Safad70/Quran-Coach"
          target="_blank"
          rel="noreferrer"
          className="underline hover:text-ink-2"
        >
          source code
        </a>
      </footer>
    </div>
  )
}
