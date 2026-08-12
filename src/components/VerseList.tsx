import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { WordStatus } from '../lib/follow'
import { TAJWEED_RULES, tajweedColor, type TajweedWord } from '../lib/tajweed'

// Shared verse display for both session modes.
//
// The Qur'anic ink is NEVER recoloured to carry correctness. Two reasons:
//   - recolouring a word to "wrong" would drop it from 18:1 to ~6:1, degrading
//     the legibility of scripture exactly where it wants attention;
//   - it leaves text colour belonging to tajweed alone, permanently, so the two
//     colour systems can coexist instead of one having to hide the other.
// Status rides on a background wash plus a bar on the inline-box floor, and BAR
// STYLE — not hue — is the primary channel, so it survives colour blindness.
// See the `.w` block in index.css.
//
// Rendering is O(changed ayat), not O(surah): each ayah is a memoized row, and
// the sessions keep RenderAyah objects reference-stable across ticks, so a live
// tick re-renders only the rows whose word statuses actually moved. For
// Al-Baqarah that is the difference between reconciling ~20k spans per tick and
// reconciling two rows.

export interface RenderWord {
  uthmani: string
  status?: WordStatus
  /** Inside a re-anchor handover: heard-status unknown, so it is not judged. */
  ungraded?: boolean
  /** English gloss, e.g. "In (the) name". */
  meaning?: string
  transliteration?: string
}

export interface RenderAyah {
  ayah: number
  words: RenderWord[]
  /** Tajweed fragments grouped per word, index-aligned with `words`. */
  tajweed: TajweedWord[]
  translation?: string
}

interface Props {
  ayat: RenderAyah[]
  /** Ayah to highlight and keep in view. */
  currentAyah?: number
  /** Index of the next expected word within `currentAyah`, for the live caret. */
  caret?: number
  /** Bump to re-fire the auto-scroll even when `currentAyah` is unchanged
   *  (a repeated "find my place" jump to the same ayah). */
  focusNonce?: number
  hideText: boolean
  showTajweed: boolean
  showTranslation?: boolean
  /** Dims non-current ayat and drives auto-scroll. */
  reciting?: boolean
}

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩'
const toArabicDigits = (n: number) => String(n).replace(/\d/g, (d) => ARABIC_DIGITS[Number(d)]!)

const statusClass = (w: RenderWord) => {
  if (w.ungraded) return 'w-ungraded'
  switch (w.status) {
    case 'ok':
      return 'w-ok'
    case 'sub':
      return 'w-sub'
    case 'del':
      return 'w-del'
    default:
      return ''
  }
}

const isTouched = (w: RenderWord) => !!w.status || !!w.ungraded

type Picked = RenderWord & { ayah: number }

interface AyahLineProps {
  a: RenderAyah
  isCurrent: boolean
  /** Only set for the current ayah, so caret movement re-renders one row. */
  caret?: number
  hideText: boolean
  showTajweed: boolean
  showTranslation?: boolean
  reciting?: boolean
  onPick: (w: Picked) => void
  setRef: (ayah: number, el: HTMLParagraphElement | null) => void
}

const AyahLine = memo(function AyahLine({
  a,
  isCurrent,
  caret,
  hideText,
  showTajweed,
  showTranslation,
  reciting,
  onPick,
  setRef,
}: AyahLineProps) {
  // Tajweed rides INSIDE the word spans, so it no longer has to be traded off
  // against correctness marking or tapping. It is only dropped if the
  // regrouping didn't line up with the word list, which would put colours on
  // the wrong words.
  const tajweedByWord = showTajweed && a.tajweed.length === a.words.length ? a.tajweed : null

  return (
    <div className="ayah-row">
      <p
        ref={(el) => setRef(a.ayah, el)}
        dir="rtl"
        lang="ar"
        className={`quran ayah ${isCurrent ? 'ayah-current' : ''}`}
      >
        {a.words.map((w, i) => {
          const atCaret = isCurrent && caret === i && !isTouched(w)
          const veiled = hideText && !isTouched(w)
          const tappable = !!w.meaning && !veiled && !reciting
          return (
            <span key={i}>
              {i > 0 ? ' ' : ''}
              <span
                className={`w ${statusClass(w)} ${atCaret ? 'w-caret' : ''} ${
                  veiled ? 'w-veiled' : isTouched(w) && hideText ? 'w-reveal' : ''
                } ${tappable ? 'cursor-pointer' : ''}`}
                onClick={tappable ? () => onPick({ ...w, ayah: a.ayah }) : undefined}
                role={tappable ? 'button' : undefined}
                tabIndex={tappable ? 0 : undefined}
                onKeyDown={
                  tappable
                    ? (e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          onPick({ ...w, ayah: a.ayah })
                        }
                      }
                    : undefined
                }
              >
                {tajweedByWord && !veiled ? (
                  // Bare inline boxes, colour only. Padding, background or
                  // transform here would make the fragment its own shaping run
                  // and drop a leading combining mark onto a dotted circle —
                  // that belongs on the word span.
                  // in range: tajweedByWord.length === a.words.length (checked
                  // where tajweedByWord is set), and i indexes a.words
                  tajweedByWord[i]!.runs.map((r, k) => (
                    <span
                      key={k}
                      className="tajweed-run"
                      style={r.rule ? { color: tajweedColor(r.rule) } : undefined}
                    >
                      {r.text}
                    </span>
                  ))
                ) : (
                  w.uthmani
                )}
              </span>
            </span>
          )
        })}{' '}
        <span className="ayah-badge" aria-label={`Ayah ${a.ayah}`} role="img">
          {toArabicDigits(a.ayah)}
        </span>
      </p>
      {showTranslation && a.translation && (
        <p className="mx-auto mb-6 max-w-ui text-body text-ink-2">{a.translation}</p>
      )}
    </div>
  )
})

export default function VerseList({
  ayat,
  currentAyah,
  caret,
  focusNonce,
  hideText,
  showTajweed,
  showTranslation,
  reciting,
}: Props) {
  const refs = useRef(new Map<number, HTMLParagraphElement>())
  // Tapped word, shown in a bar rather than an inline popover: an absolutely
  // positioned bubble anchored to a word inside an RTL, heavily-diacriticised
  // line is a positioning problem with no upside.
  const [picked, setPicked] = useState<Picked | null>(null)

  useEffect(() => {
    if (reciting) setPicked(null)
  }, [reciting])

  useEffect(() => {
    // Also runs for a "find my place" jump while idle, not only during follow.
    if (currentAyah == null) return
    // A continuous, involuntary, self-triggering scroll is the worst kind of
    // motion for anyone who asked the OS for less of it.
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    refs.current.get(currentAyah)?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'center' })
  }, [currentAyah, focusNonce])

  const setRef = useCallback((ayah: number, el: HTMLParagraphElement | null) => {
    if (el) refs.current.set(ayah, el)
    else refs.current.delete(ayah)
  }, [])

  const rules = useMemo(
    () => [
      ...new Set(
        ayat.flatMap((a) => a.tajweed.flatMap((w) => w.runs.map((r) => r.rule)).filter((x): x is string => !!x)),
      ),
    ],
    [ayat],
  )
  const anyTouched = useMemo(() => ayat.some((a) => a.words.some(isTouched)), [ayat])

  return (
    <div className={reciting ? 'reciting' : undefined}>
      {ayat.map((a) => (
        <AyahLine
          key={a.ayah}
          a={a}
          isCurrent={a.ayah === currentAyah}
          caret={a.ayah === currentAyah ? caret : undefined}
          hideText={hideText}
          showTajweed={showTajweed}
          showTranslation={showTranslation}
          reciting={reciting}
          onPick={setPicked}
          setRef={setRef}
        />
      ))}

      {picked && (
        <div
          className="fixed inset-x-0 bottom-0 z-20 border-t bg-surface/95 px-4 py-3 backdrop-blur-xl"
          role="dialog"
          aria-label="Word meaning"
        >
          <div className="mx-auto flex max-w-ui items-center justify-between gap-4">
            <div className="min-w-0">
              <p dir="rtl" lang="ar" className="font-arabic text-title text-ink">
                {picked.uthmani}
              </p>
              <p className="text-body text-ink-2">{picked.meaning}</p>
              {picked.transliteration && <p className="text-micro text-muted italic">{picked.transliteration}</p>}
            </div>
            <button
              onClick={() => setPicked(null)}
              aria-label="Close"
              className="shrink-0 rounded-full border px-3 py-1.5 text-meta text-muted hover:text-ink"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {showTajweed && !hideText && !anyTouched && rules.length > 0 && (
        <div className="mx-auto mt-4 flex max-w-ui flex-wrap gap-x-3 gap-y-1 text-micro text-muted">
          {rules.map((rule) => (
            <span key={rule} className="flex items-center gap-1">
              <span className="inline-block size-2.5 rounded-full" style={{ backgroundColor: tajweedColor(rule) }} />
              {TAJWEED_RULES[rule]?.label ?? rule}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
