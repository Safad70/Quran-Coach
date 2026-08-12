// Checks for tajweed markup parsing (src/lib/tajweed.ts).
//
// The dagger-alef cases are the important ones: Quran.com's tajweed field encodes
// the dagger alef as U+0672 (a base letter) where text_uthmani uses U+0670 (a
// combining mark), which renders wrong orthography and — with Amiri Quran, which
// has no U+0672 glyph — forces a font fallback in the middle of a cursive word.

import { describe, expect, it } from 'vitest'
import { parseTajweed, parseTajweedWords, tajweedColor, TAJWEED_RULES } from '../src/lib/tajweed'

const DAGGER = 'ٰ' // ARABIC LETTER SUPERSCRIPT ALEF (combining)
const WAVY = 'ٲ' // ARABIC LETTER ALEF WITH WAVY HAMZA ABOVE (base letter)
const has = (runs: { text: string }[], ch: string) => runs.some((r) => r.text.includes(ch))
const joined = (runs: { text: string }[]) => runs.map((r) => r.text).join('')

// Real markup from Quran.com for 1:6 (the ٱلصِّرَٰطَ case), abbreviated.
const FATIHA_6 =
  '<tajweed class=ham_wasl>ٱ</tajweed>لصِّرَ' +
  WAVY +
  'طَ <span class=end>٦</span>'

describe('dagger alef is normalised for display', () => {
  it('no U+0672 survives parsing', () => {
    expect(has(parseTajweed(FATIHA_6), WAVY)).toBe(false)
  })
  it('it became U+0670', () => {
    expect(has(parseTajweed(FATIHA_6), DAGGER)).toBe(true)
  })
  it('U+0673 variant also folded', () => {
    expect(has(parseTajweed('رٳط'), 'ٳ')).toBe(false)
  })
  it('plain alef is untouched', () => {
    expect(has(parseTajweed('الله'), 'ا')).toBe(true)
  })
  it('hamzat wasl U+0671 is untouched', () => {
    // U+0671 is a real letter, not a variant
    expect(has(parseTajweed(FATIHA_6), 'ٱ')).toBe(true)
  })
})

describe('markup structure', () => {
  it('ayah-end span removed', () => {
    expect(has(parseTajweed(FATIHA_6), '٦')).toBe(false)
  })
  it('first run carries its rule', () => {
    expect(parseTajweed(FATIHA_6)[0]?.rule).toBe('ham_wasl')
  })
  it('untagged text has no rule', () => {
    expect(parseTajweed(FATIHA_6).some((r) => !r.rule)).toBe(true)
  })
  it('no empty runs', () => {
    expect(parseTajweed(FATIHA_6).every((r) => r.text.length > 0)).toBe(true)
  })
})

describe('multiple rules in one verse', () => {
  const runs = parseTajweed('a<tajweed class=ghunnah>b</tajweed>c<tajweed class=qalaqah>d</tajweed>')
  it('four runs in order', () => {
    expect(runs.length).toBe(4)
  })
  it('rules attach correctly', () => {
    expect(runs[1]!.rule).toBe('ghunnah')
    expect(runs[3]!.rule).toBe('qalaqah')
  })
  it('plain text between tags preserved', () => {
    expect(runs[2]!.text).toBe('c')
  })
})

describe('edge cases', () => {
  it('empty markup', () => {
    expect(parseTajweed('').length).toBe(0)
  })
  it('plain text with no tags', () => {
    expect(parseTajweed('abc').length).toBe(1)
  })
  it('parse is repeatable (no lastIndex leak)', () => {
    expect(parseTajweed(FATIHA_6).length).toBe(parseTajweed(FATIHA_6).length)
  })
})

describe('runs regroup into words (so tajweed + tapping can coexist)', () => {
  it('splits into words that keep colour on the right fragments', () => {
    const words = parseTajweedWords('<tajweed class=ham_wasl>ٱ</tajweed>لْحَمْدُ لِلَّهِ رَبِّ')
    expect(words.length).toBe(3) // three words
    // the first word keeps its rule on the coloured fragment only
    expect(words[0]!.runs[0]!.rule).toBe('ham_wasl')
    expect(words[0]!.runs[1]?.rule).toBeUndefined()
    // rejoining the word restores its text
    expect(joined(words[0]!.runs)).toBe('ٱلْحَمْدُ')
    // no word contains whitespace
    expect(words.every((w) => w.runs.every((r) => !/\s/.test(r.text)))).toBe(true)
    // no empty words
    expect(words.every((w) => w.runs.length > 0)).toBe(true)
  })

  it('a run spanning a word boundary is split across both words', () => {
    const words = parseTajweedWords('اب<tajweed class=ghunnah>ج د</tajweed>ه')
    expect(words.length).toBe(2) // run split across the boundary
    // both halves keep the rule
    expect(words[0]!.runs.at(-1)?.rule).toBe('ghunnah')
    expect(words[1]!.runs[0]!.rule).toBe('ghunnah')
  })

  it('empty markup yields no words', () => {
    expect(parseTajweedWords('').length).toBe(0)
  })
  it('the ayah-end marker does not become a word', () => {
    expect(parseTajweedWords('كلمة <span class=end>٦</span>').length).toBe(1)
  })

  it('plain text splits to the same count as words[]', () => {
    // The word count must match the words[] array, or VerseList can't align
    // meanings and statuses to them.
    const plain = 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ'
    expect(parseTajweedWords(plain).length).toBe(plain.split(' ').length)
  })
})

describe('colours are CSS variables, never literals', () => {
  // A hex baked into an inline style cannot respond to prefers-color-scheme, so
  // the theme would never reach the tajweed runs.
  it('known rule resolves to a var()', () => {
    expect(tajweedColor('ghunnah')).toBe('var(--tj-ghunnah)')
  })
  it('underscores become hyphens to match the CSS token names', () => {
    expect(tajweedColor('idgham_wo_ghunnah')).toBe('var(--tj-idgham-wo-ghunnah)')
  })
  it('unknown rule falls back to a var()', () => {
    expect(tajweedColor('made_up_rule')).toBe('var(--tj-default)')
  })
  it('no rule means no colour', () => {
    expect(tajweedColor(undefined)).toBeUndefined()
  })
  it('every rule has a label for the legend', () => {
    expect(Object.values(TAJWEED_RULES).every((r) => !!r.label)).toBe(true)
  })
  it('no literal hex escapes into a style value', () => {
    expect(Object.keys(TAJWEED_RULES).every((k) => !/#/.test(tajweedColor(k) ?? ''))).toBe(true)
  })
})
