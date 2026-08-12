// Checks for batch grading (src/lib/align.ts `align`) and the deterministic
// coach built on top of it (src/lib/coach.ts `buildCoaching`).
//
// The coach's design rule is that every line is grounded in the detected diff —
// no free-form advice — so the tests pin (1) the diff counts align() produces
// and (2) exactly which words the generated tips point at.

import { describe, expect, it } from 'vitest'
import { align } from '../src/lib/align'
import { buildCoaching, type Confidence } from '../src/lib/coach'
import { normalizeAr, toks } from '../src/lib/normalize'

// Al-Fatiha 1:1–1:2 as the coach sees it: uthmani display forms + ayah numbers.
const ref = [
  { u: 'بِسْمِ', a: 1 }, { u: 'اللَّهِ', a: 1 }, { u: 'الرَّحْمَٰنِ', a: 1 }, { u: 'الرَّحِيمِ', a: 1 },
  { u: 'الْحَمْدُ', a: 2 }, { u: 'لِلَّهِ', a: 2 }, { u: 'رَبِّ', a: 2 }, { u: 'الْعَالَمِينَ', a: 2 },
]
const refWords = ref.map((w) => ({ uthmani: w.u, ayah: w.a }))
const refNorm = ref.map((w) => normalizeAr(w.u))

/** Grade a recitation the way the app does: global align, then coach. */
function coach(hyp: string[], conf: Confidence = {}) {
  const r = align(refNorm, toks(hyp.join(' ')))
  return { r, c: buildCoaching(r.ops, refWords, { M: r.M, S: r.S, D: r.D, I: r.I, N: r.N }, conf) }
}

const PERFECT = ['بسم', 'الله', 'الرحمن', 'الرحيم', 'الحمد', 'لله', 'رب', 'العالمين']
// rab -> raheem: word 7 wrong
const WRONG_WORD = ['بسم', 'الله', 'الرحمن', 'الرحيم', 'الحمد', 'لله', 'الرحيم', 'العالمين']
// alamin dropped off the end
const SKIPPED = ['بسم', 'الله', 'الرحمن', 'الرحيم', 'الحمد', 'لله', 'رب']

// ------------------------------------------------------------- align() itself
describe('align (global, batch grading path)', () => {
  it('a pure-deletion tail is counted as misses', () => {
    const r = align(refNorm.slice(0, 4), ['بسم', 'الله'])
    expect({ S: r.S, D: r.D, I: r.I, M: r.M, N: r.N }).toEqual({ S: 0, D: 2, I: 0, M: 2, N: 4 })
  })

  it('a pure insertion costs one I and nothing else', () => {
    const r = align(refNorm.slice(4), ['الحمد', 'لله', 'والله', 'رب', 'العالمين'])
    expect({ S: r.S, D: r.D, I: r.I, M: r.M }).toEqual({ S: 0, D: 0, I: 1, M: 4 })
  })

  it('an empty hypothesis is all deletions, WER 1', () => {
    const r = align(refNorm, [])
    expect({ S: r.S, D: r.D, I: r.I, M: r.M, N: r.N, wer: r.wer }).toEqual({ S: 0, D: 8, I: 0, M: 0, N: 8, wer: 1 })
    expect(r.ops.every((op) => op.type === 'del')).toBe(true)
  })

  it('a mixed case books each error once', () => {
    // sub on one word + a dropped word
    const r = align(refNorm.slice(4), ['الحمد', 'لله', 'الرحيم'])
    expect({ S: r.S, D: r.D, I: r.I, M: r.M }).toEqual({ S: 1, D: 1, I: 0, M: 2 })
  })
})

// -------------------------------------------------------------- the scenarios
describe('buildCoaching', () => {
  it('CORRECT: celebrates and stays silent otherwise', () => {
    const { r, c } = coach(PERFECT)
    expect({ S: r.S, D: r.D, I: r.I }).toEqual({ S: 0, D: 0, I: 0 })
    expect(c.accuracyPct).toBe(100)
    expect(c.headline).toBe('Mā shāʾ Allāh — every word matched the verse.')
    expect(c.tips).toEqual([])
    expect(c.note).toBeUndefined()
    expect(c.hedge).toBeUndefined()
  })

  it('WRONG WORD (rab -> raheem): one tip naming both words and the right ayah', () => {
    const { r, c } = coach(WRONG_WORD)
    expect(r.S).toBe(1)
    expect(c.accuracyPct).toBe(88) // 7 of 8
    expect(c.headline).toContain('7 of 8')
    expect(c.tips).toHaveLength(1)
    expect(c.tips[0]).toContain('Ayah 2')
    expect(c.tips[0]).toContain('رَبِّ') // the word that should have been said
    expect(c.tips[0]).toContain('الرحيم') // what was actually heard
    expect(c.hedge).toBeUndefined()
  })

  it('SKIPPED (alamin): one tip naming the skipped word', () => {
    const { r, c } = coach(SKIPPED)
    expect(r.D).toBe(1)
    expect(c.tips).toHaveLength(1)
    expect(c.tips[0]).toContain('Ayah 2')
    expect(c.tips[0]).toContain('skipped')
    expect(c.tips[0]).toContain('الْعَالَمِينَ')
    expect(c.hedge).toBeUndefined()
  })

  it('an extra non-opening word becomes an "extra word" tip, not a note', () => {
    const r = align(refNorm.slice(4), toks('الحمد لله والله رب العالمين'))
    const c = buildCoaching(r.ops, refWords.slice(4), { M: r.M, S: r.S, D: r.D, I: r.I, N: r.N })
    expect(c.note).toBeUndefined()
    expect(c.tips).toHaveLength(1)
    expect(c.tips[0]).toContain('extra word')
    expect(c.tips[0]).toContain('والله')
  })
})

// ------------------------------------------------------------------ the hedge
describe('the hedge appears only for long or low-confidence recordings WITH mistakes', () => {
  it('LONG + LOW CONFIDENCE, one error: hedged', () => {
    const { c } = coach(WRONG_WORD, { durationSec: 42, avgLogprob: -0.6 })
    expect(c.hedge).toBeTruthy()
    expect(c.hedge).toContain('less reliable')
  })

  it('duration alone can trigger it (threshold is > 30 s)', () => {
    expect(coach(WRONG_WORD, { durationSec: 31 }).c.hedge).toBeTruthy()
    expect(coach(WRONG_WORD, { durationSec: 30 }).c.hedge).toBeUndefined() // exactly 30 is not "long"
  })

  it('low avg logprob alone can trigger it (threshold is < -0.4)', () => {
    expect(coach(WRONG_WORD, { avgLogprob: -0.41 }).c.hedge).toBeTruthy()
    expect(coach(WRONG_WORD, { avgLogprob: -0.4 }).c.hedge).toBeUndefined() // exactly -0.4 is not "low"
  })

  it('a perfect recitation is never hedged, however long or unclear', () => {
    const { c } = coach(PERFECT, { durationSec: 120, avgLogprob: -1.5 })
    expect(c.hedge).toBeUndefined()
  })
})

// ------------------------------------------------------ basmala before a verse
describe('basmala recited before the practised verse', () => {
  it('I=4 with M=4, surfaced as a friendly note instead of four "extra word" errors', () => {
    // practicing only ayah 1:2 but reciting the basmala first
    const ref2 = [{ u: 'الْحَمْدُ', a: 2 }, { u: 'لِلَّهِ', a: 2 }, { u: 'رَبِّ', a: 2 }, { u: 'الْعَالَمِينَ', a: 2 }]
    const rw2 = ref2.map((w) => ({ uthmani: w.u, ayah: w.a }))
    const rn2 = ref2.map((w) => normalizeAr(w.u))
    const r = align(rn2, toks('بسم الله الرحمن الرحيم الحمد لله رب العالمين'))
    expect({ I: r.I, M: r.M, S: r.S, D: r.D }).toEqual({ I: 4, M: 4, S: 0, D: 0 })

    const c = buildCoaching(r.ops, rw2, { M: r.M, S: r.S, D: r.D, I: r.I, N: r.N })
    expect(c.note).toContain('basmala')
    expect(c.tips).toEqual([]) // the opening words are not errors
    expect(c.headline).toBe('Mā shāʾ Allāh — every word matched the verse.')
  })
})
