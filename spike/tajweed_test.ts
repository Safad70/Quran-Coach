// Checks for tajweed markup parsing (src/lib/tajweed.ts).
// Run: npm run test:tajweed
//
// The dagger-alef cases are the important ones: Quran.com's tajweed field encodes
// the dagger alef as U+0672 (a base letter) where text_uthmani uses U+0670 (a
// combining mark), which renders wrong orthography and — with Amiri Quran, which
// has no U+0672 glyph — forces a font fallback in the middle of a cursive word.

import { parseTajweed, parseTajweedWords, tajweedColor, TAJWEED_RULES } from '../src/lib/tajweed'

declare const process: { exit(code: number): never }

let failures = 0
function check(label: string, cond: boolean, detail = '') {
  if (cond) console.log(`  ok   ${label}`)
  else {
    failures++
    console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`)
  }
}
const section = (n: string) => console.log(`\n### ${n}`)

const DAGGER = 'ٰ' // ARABIC LETTER SUPERSCRIPT ALEF (combining)
const WAVY = 'ٲ' // ARABIC LETTER ALEF WITH WAVY HAMZA ABOVE (base letter)
const has = (runs: { text: string }[], ch: string) => runs.some((r) => r.text.includes(ch))
const hex = (s: string) => [...s].map((c) => c.codePointAt(0)!.toString(16).padStart(4, '0')).join(' ')

// Real markup from Quran.com for 1:6 (the ٱلصِّرَٰطَ case), abbreviated.
const FATIHA_6 =
  '<tajweed class=ham_wasl>ٱ</tajweed>لصِّرَ' +
  WAVY +
  'طَ <span class=end>٦</span>'

section('dagger alef is normalised for display')
{
  const runs = parseTajweed(FATIHA_6)
  check('no U+0672 survives parsing', !has(runs, WAVY), hex(runs.map((r) => r.text).join('')))
  check('it became U+0670', has(runs, DAGGER), hex(runs.map((r) => r.text).join('')))
  check('U+0673 variant also folded', !has(parseTajweed('رٳط'), 'ٳ'))
  check('plain alef is untouched', has(parseTajweed('الله'), 'ا'))
  check('hamzat wasl U+0671 is untouched', has(runs, 'ٱ'), 'U+0671 is a real letter, not a variant')
}

section('markup structure')
{
  const runs = parseTajweed(FATIHA_6)
  check('ayah-end span removed', !has(runs, '٦'), JSON.stringify(runs.map((r) => r.text)))
  check('first run carries its rule', runs[0]?.rule === 'ham_wasl', JSON.stringify(runs[0]))
  check('untagged text has no rule', runs.some((r) => !r.rule))
  check('no empty runs', runs.every((r) => r.text.length > 0))
}

section('multiple rules in one verse')
{
  const runs = parseTajweed('a<tajweed class=ghunnah>b</tajweed>c<tajweed class=qalaqah>d</tajweed>')
  check('four runs in order', runs.length === 4, JSON.stringify(runs))
  check('rules attach correctly', runs[1].rule === 'ghunnah' && runs[3].rule === 'qalaqah', JSON.stringify(runs))
  check('plain text between tags preserved', runs[2].text === 'c', JSON.stringify(runs[2]))
}

section('edge cases')
{
  check('empty markup', parseTajweed('').length === 0)
  check('plain text with no tags', parseTajweed('abc').length === 1)
  check('parse is repeatable (no lastIndex leak)', parseTajweed(FATIHA_6).length === parseTajweed(FATIHA_6).length)
}

section('runs regroup into words (so tajweed + tapping can coexist)')
{
  const words = parseTajweedWords('<tajweed class=ham_wasl>ٱ</tajweed>لْحَمْدُ لِلَّهِ رَبِّ')
  check('three words', words.length === 3, JSON.stringify(words.map((w) => w.runs.map((r) => r.text).join(''))))
  check('the first word keeps its rule on the coloured fragment only', words[0].runs[0].rule === 'ham_wasl' && words[0].runs[1]?.rule === undefined, JSON.stringify(words[0]))
  check('rejoining the word restores its text', words[0].runs.map((r) => r.text).join('') === 'ٱلْحَمْدُ', words[0].runs.map((r) => r.text).join(''))
  check('no word contains whitespace', words.every((w) => w.runs.every((r) => !/\s/.test(r.text))))
  check('no empty words', words.every((w) => w.runs.length > 0))
}
{
  // A run spanning a word boundary must be split across both words.
  const words = parseTajweedWords('اب<tajweed class=ghunnah>ج د</tajweed>ه')
  check('run split across the boundary', words.length === 2, JSON.stringify(words.map((w) => w.runs.map((r) => r.text).join(''))))
  check('both halves keep the rule', words[0].runs.at(-1)?.rule === 'ghunnah' && words[1].runs[0].rule === 'ghunnah', JSON.stringify(words))
}
{
  check('empty markup yields no words', parseTajweedWords('').length === 0)
  check('the ayah-end marker does not become a word', parseTajweedWords('كلمة <span class=end>٦</span>').length === 1)
}
{
  // The word count must match the words[] array, or VerseList can't align
  // meanings and statuses to them.
  const plain = 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ'
  check('plain text splits to the same count', parseTajweedWords(plain).length === plain.split(' ').length)
}

section('colours are CSS variables, never literals')
{
  // A hex baked into an inline style cannot respond to prefers-color-scheme, so
  // the theme would never reach the tajweed runs.
  check('known rule resolves to a var()', tajweedColor('ghunnah') === 'var(--tj-ghunnah)', String(tajweedColor('ghunnah')))
  check(
    'underscores become hyphens to match the CSS token names',
    tajweedColor('idgham_wo_ghunnah') === 'var(--tj-idgham-wo-ghunnah)',
    String(tajweedColor('idgham_wo_ghunnah')),
  )
  check('unknown rule falls back to a var()', tajweedColor('made_up_rule') === 'var(--tj-default)')
  check('no rule means no colour', tajweedColor(undefined) === undefined)
  check('every rule has a label for the legend', Object.values(TAJWEED_RULES).every((r) => !!r.label))
  check(
    'no literal hex escapes into a style value',
    Object.keys(TAJWEED_RULES).every((k) => !/#/.test(tajweedColor(k) ?? '')),
  )
}

console.log(failures === 0 ? '\nAll tajweed checks passed.' : `\n${failures} check(s) FAILED.`)
process.exit(failures === 0 ? 0 : 1)
