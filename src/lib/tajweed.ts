// Parse Quran.com `text_uthmani_tajweed` inline markup into coloured runs.
// Example markup:
//   بِسْمِ <tajweed class=ham_wasl>ٱ</tajweed>للَّهِ … <span class=end>١</span>

export interface TajweedRun {
  text: string
  rule?: string
}

export interface TajweedRule {
  label: string
}

// Quran.com tajweed classes → readable label. Colours are NOT here: they live as
// --tj-* custom properties in index.css so they can respond to the theme. A hex
// baked into an inline style cannot.
export const TAJWEED_RULES: Record<string, TajweedRule> = {
  ham_wasl: { label: 'Hamzat al-waṣl (silent)' },
  laam_shamsiyah: { label: 'Sun lām (silent)' },
  slnt: { label: 'Silent' },
  madda_normal: { label: 'Madd — natural' },
  madda_permissible: { label: 'Madd — permissible' },
  madda_obligatory: { label: 'Madd — obligatory' },
  madda_necessary: { label: 'Madd — necessary' },
  ghunnah: { label: 'Ghunnah (nasal)' },
  qalaqah: { label: 'Qalqalah (echo)' },
  ikhfa: { label: 'Ikhfāʾ' },
  ikhfa_shafawi: { label: 'Ikhfāʾ shafawī' },
  iqlab: { label: 'Iqlāb' },
  idgham_ghunnah: { label: 'Idghām w/ ghunnah' },
  idgham_wo_ghunnah: { label: 'Idghām w/o ghunnah' },
  idgham_shafawi: { label: 'Idghām shafawī' },
  idgham_mutajanisayn: { label: 'Idghām mutajānisayn' },
  idgham_mutaqaribayn: { label: 'Idghām mutaqāribayn' },
}

const END_SPAN = /<span class=end>[\s\S]*?<\/span>/g
const TAJWEED_TAG = /<tajweed class=([a-z_]+)>([\s\S]*?)<\/tajweed>/g

/**
 * Quran.com encodes the dagger alef as U+0672 ALEF WITH WAVY HAMZA ABOVE in
 * `text_uthmani_tajweed`, where `text_uthmani` uses U+0670 SUPERSCRIPT ALEF.
 * Measured across 604 verses: U+0672 appears 188 times in the tajweed field and
 * never in `text_uthmani` or `words[]`, and
 *   count(U+0670 in uthmani) === count(U+0670) + count(U+0672) in tajweed
 * held for all 604 — same slot, different codepoint.
 *
 * It has to be corrected, for two independent reasons:
 *  - Orthography: U+0672 is a BASE LETTER with its own advance width that joins
 *    cursively, not a combining mark. Al-Fatiha 1:6 renders as ٱلصِّرَٲطَ — a
 *    full-size alef carrying a wavy hamza — where the mushaf has a small
 *    superscript dagger alef. Wrong in the most-recited verse in the Qur'an.
 *  - Rendering: Amiri Quran has no glyph for U+0672 (confirmed by canvas
 *    fallback measurement and by Google's subsetter returning the same
 *    glyph-absent payload as for Devanagari). An uncovered codepoint mid-word
 *    forces a font switch *inside* a cursive run, which severs the joins.
 *
 * src/lib/normalize.ts already folds U+0672 away on the diffing path, so this
 * only ever affected display.
 */
const DAGGER_ALEF_VARIANTS = /[ٲٳ]/g

export function parseTajweed(markup: string): TajweedRun[] {
  if (!markup) return []
  const s = markup.replace(END_SPAN, '').replace(DAGGER_ALEF_VARIANTS, 'ٰ')
  const runs: TajweedRun[] = []
  let last = 0
  let m: RegExpExecArray | null
  TAJWEED_TAG.lastIndex = 0
  while ((m = TAJWEED_TAG.exec(s)) !== null) {
    if (m.index > last) runs.push({ text: s.slice(last, m.index) })
    runs.push({ text: m[2]!, rule: m[1] }) // both groups are non-optional in TAJWEED_TAG
    last = TAJWEED_TAG.lastIndex
  }
  if (last < s.length) runs.push({ text: s.slice(last) })
  return runs.filter((r) => r.text.length > 0)
}

/**
 * A CSS custom property reference, not a literal colour — so light/dark and any
 * future theme reach the tajweed runs through the cascade with no re-render.
 * Rule keys use underscores (`idgham_ghunnah`); the CSS tokens use hyphens.
 */
export interface TajweedWord {
  /** Coloured fragments of this one word, in order. */
  runs: TajweedRun[]
}

/**
 * The same runs, regrouped into words.
 *
 * Tajweed runs are character ranges that freely straddle word boundaries, which
 * is why tajweed colouring and word-level interaction used to be mutually
 * exclusive — you could have coloured text OR tappable, gradeable words, not
 * both. Splitting the runs at spaces gives a word wrapper containing bare
 * coloured fragments, so the word span can carry the correctness underlay and a
 * tap target while the fragments keep the colour.
 *
 * This is also the only shaping-safe arrangement: word boundaries are spaces, so
 * padding/background on the WORD is fine, whereas the same on a run would make
 * it its own shaping run and drop a leading combining mark onto a dotted circle.
 */
export function parseTajweedWords(markup: string): TajweedWord[] {
  const words: TajweedWord[] = []
  let current: TajweedRun[] = []
  const flush = () => {
    if (current.length) words.push({ runs: current })
    current = []
  }
  for (const run of parseTajweed(markup)) {
    for (const part of run.text.split(/(\s+)/)) {
      if (!part) continue
      if (/^\s+$/.test(part)) flush()
      else current.push({ text: part, rule: run.rule })
    }
  }
  flush()
  return words
}

export function tajweedColor(rule?: string): string | undefined {
  if (!rule) return undefined
  if (!TAJWEED_RULES[rule]) return 'var(--tj-default)'
  return `var(--tj-${rule.replace(/_/g, '-')})`
}
