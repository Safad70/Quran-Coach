// "Recite anywhere": work out WHERE in the Qur'an someone is reciting, from a few
// seconds of transcript.
//
// WHY A LOCAL INDEX RATHER THAN Quran.com's /search (measured, not assumed):
//   - Mid-ayah pickup fails outright. "له ما في السماوات وما في الأرض" (Ayat
//     al-Kursi) returns 20:6, 64:1, 42:4 — nowhere near 2:255.
//   - It cannot say "I don't know": non-Qur'anic Arabic still comes back with five
//     confident-looking verses, which is the one answer a study tool must not give.
//   - It returns no word offset, so the live cursor can't be positioned.
//   - ~330 ms per lookup vs ~1 ms locally, and it needs the network every time.
// /quran/verses/imlaei returns all 6236 verses in one ~1.6 MB response, in the very
// script the app already diffs against, so the index is cheap to build and exact.
//
// The Qur'an is indexed as ONE CONTINUOUS TOKEN STREAM, not verse by verse. Verses
// shorter than the trigram window would otherwise be invisible — 36:1 is "يس" and
// 55:1 is "الرحمن", so Ya-Sin and Ar-Rahman simply could not be found. It also
// matches how people actually recite: straight through ayah ends.
//
// Matching is trigram voting — every 3-word window of the transcript votes for the
// origin it implies — then the leader is re-checked with the same aligner used for
// grading. Voting is what absorbs ASR errors: a wrong word spoils only the three
// windows containing it, and the rest still carry the vote.

import { alignPrefix } from './align'
import { hypTokens, normalizeAr } from './normalize'

const API = 'https://api.quran.com/api/v4'
const GRAM = 3

export interface CorpusVerse {
  surah: number
  ayah: number
  tokens: string[]
}

export interface QuranIndex {
  verses: CorpusVerse[]
  /** Every word of the Qur'an, normalized, in order. */
  tokens: string[]
  /** tokens[i] belongs to verses[verseOf[i]]. */
  verseOf: Int32Array
  /** First global token index of each verse. */
  verseStart: Int32Array
  /** trigram -> global start positions */
  grams: Map<string, number[]>
}

export interface LocateHit {
  surah: number
  ayah: number
  /** Word offset within that ayah where the reciter appears to have started. */
  wordOffset: number
  /** Fraction of the transcript matched at this position, 0..1. */
  score: number
  confidence: 'high' | 'medium' | 'low'
}

export async function fetchCorpus(signal?: AbortSignal): Promise<CorpusVerse[]> {
  const res = await fetch(`${API}/quran/verses/imlaei`, { signal })
  if (!res.ok) throw new Error(`quran corpus: HTTP ${res.status}`)
  const data = (await res.json()) as { verses: Array<{ verse_key: string; text_imlaei: string }> }
  return data.verses.map((v) => {
    // verse_key is always "surah:ayah", so both parts are present
    const [surah, ayah] = v.verse_key.split(':').map(Number)
    const norm = normalizeAr(v.text_imlaei)
    return { surah: surah!, ayah: ayah!, tokens: norm ? norm.split(' ') : [] }
  })
}

export function buildIndex(verses: CorpusVerse[]): QuranIndex {
  const tokens: string[] = []
  const verseOf: number[] = []
  const verseStart = new Int32Array(verses.length)

  for (let vi = 0; vi < verses.length; vi++) {
    verseStart[vi] = tokens.length
    for (const t of verses[vi]!.tokens) {
      tokens.push(t)
      verseOf.push(vi)
    }
  }

  const grams = new Map<string, number[]>()
  for (let i = 0; i + GRAM <= tokens.length; i++) {
    const key = `${tokens[i]} ${tokens[i + 1]} ${tokens[i + 2]}`
    const bucket = grams.get(key)
    if (bucket) bucket.push(i)
    else grams.set(key, [i])
  }

  return { verses, tokens, verseOf: Int32Array.from(verseOf), verseStart, grams }
}

/**
 * Best guesses for where `text` was being recited, most likely first.
 *
 * Short or formulaic input is genuinely ambiguous — the basmala opens 113 surahs —
 * so this returns ranked candidates with an explicit confidence rather than
 * pretending to a single answer. Callers should refuse to jump on 'low'.
 */
export function locate(index: QuranIndex, text: string, limit = 5): LocateHit[] {
  const hyp = hypTokens(text)
  if (hyp.length < GRAM) return []

  // Each trigram of the transcript votes for the origin it implies.
  const votes = new Map<number, number>()
  for (let qi = 0; qi + GRAM <= hyp.length; qi++) {
    const bucket = index.grams.get(`${hyp[qi]} ${hyp[qi + 1]} ${hyp[qi + 2]}`)
    if (!bucket) continue
    for (const pos of bucket) {
      const start = pos - qi
      if (start < 0) continue
      votes.set(start, (votes.get(start) ?? 0) + 1)
    }
  }
  if (votes.size === 0) return []

  // Trigram votes find the neighbourhood; alignment decides. Only the leading
  // candidates are worth the alignment cost.
  const ranked = [...votes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 32)

  // Best hit per verse: adjacent start positions inside one verse are the same
  // answer, and letting them fill the ranking would fake away the margin that
  // confidence depends on.
  const bestByVerse = new Map<number, LocateHit>()
  for (const [start] of ranked) {
    // in range: every voted start is a valid token position, and verseOf has one
    // entry per token
    const vi = index.verseOf[start]!
    const verse = index.verses[vi]
    if (!verse) continue

    const ref = index.tokens.slice(start, start + hyp.length + 4)
    if (ref.length === 0) continue

    const r = alignPrefix(ref, hyp)
    const score = r.M / hyp.length
    const prev = bestByVerse.get(vi)
    if (prev && prev.score >= score) continue
    bestByVerse.set(vi, {
      surah: verse.surah,
      ayah: verse.ayah,
      wordOffset: start - index.verseStart[vi]!, // in range: vi is a valid verse index
      score,
      confidence: 'low',
    })
  }

  const top = [...bestByVerse.values()].sort((a, b) => b.score - a.score).slice(0, limit)
  if (top.length === 0) return []
  const first = top[0]! // in range: non-empty checked above

  // Confidence needs a good match AND separation from the runner-up: a perfect
  // match on a phrase that recurs verbatim elsewhere is still ambiguous.
  const margin = top.length > 1 ? first.score - top[1]!.score : 1
  const enoughWords = hyp.length >= 5
  first.confidence =
    first.score >= 0.85 && enoughWords && margin >= 0.15
      ? 'high'
      : first.score >= 0.6 && enoughWords
        ? 'medium'
        : 'low'
  return top
}
