// Accuracy + honesty checks for "recite anywhere" (src/lib/locate.ts), running
// against the checked-in corpus fixture so they need no network and can gate CI.
//
// The fixture is the FULL 6236-verse corpus, not a subset, on purpose: the
// ambiguity checks below (the basmala opens 113 surahs; short phrases recur)
// only mean something against the whole Qur'an. Regenerate with
// `node scripts/build-locate-fixture.ts` — though the text itself never changes.
//
// The original spike suite additionally proved, live, that Quran.com's /search
// cannot serve this feature (no mid-ayah pickup, no "no match" answer). That
// evidence motivated the local index and is preserved in the git history of
// spike/locate_test.ts; it does not need re-proving on every CI run.

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildIndex, locate, type CorpusVerse } from '../src/lib/locate'

const raw = JSON.parse(
  readFileSync(new URL('./fixtures/quran-imlaei-normalized.json', import.meta.url), 'utf8'),
) as Array<[number, number, string]>

const corpus: CorpusVerse[] = raw.map(([surah, ayah, joined]) => ({
  surah,
  ayah,
  tokens: joined ? joined.split(' ') : [],
}))
const index = buildIndex(corpus)

describe('corpus fixture', () => {
  it('holds all 6236 verses', () => {
    expect(corpus.length).toBe(6236)
  })
  it('is normalized into tokens (1:2 has 4 words)', () => {
    expect(corpus[1]!.tokens.length).toBe(4)
  })
  it('parses surah/ayah', () => {
    expect(corpus[0]!.surah).toBe(1)
    expect(corpus[0]!.ayah).toBe(1)
  })
})

describe('finds the place from a clean transcript', () => {
  const cases: Array<[string, string, number, number]> = [
    // [label, transcript, expected surah, expected ayah]
    ['Al-Fatiha from the start', 'الحمد لله رب العالمين الرحمن الرحيم مالك يوم الدين', 1, 2],
    ['Al-Ikhlas', 'قل هو الله احد الله الصمد لم يلد ولم يولد', 112, 1],
    ['Al-Kawthar', 'انا اعطيناك الكوثر فصل لربك وانحر', 108, 1],
    ['Ayat al-Kursi', 'الله لا اله الا هو الحي القيوم لا تاخذه سنة ولا نوم', 2, 255],
    ['deep in Al-Baqarah', 'وما انزل على الملكين ببابل هاروت وماروت', 2, 102],
    ['Ya-Sin opening (short first verse)', 'يس والقران الحكيم انك لمن المرسلين على صراط مستقيم', 36, 1],
    ['Ar-Rahman (short first verse)', 'الرحمن علم القران خلق الانسان علمه البيان', 55, 1],
  ]
  for (const [label, text, surah, ayah] of cases) {
    it(label, () => {
      const top = locate(index, text)[0]
      expect(top, 'no hit at all').toBeTruthy()
      expect(`${top!.surah}:${top!.ayah}`).toBe(`${surah}:${ayah}`)
    })
  }
})

describe('starting mid-ayah', () => {
  // Ayat al-Kursi, picked up partway through — the case Quran.com /search fails.
  const hits = locate(index, 'له ما في السماوات وما في الارض من ذا الذي يشفع عنده')
  it('lands on 2:255', () => {
    expect(hits[0]?.surah).toBe(2)
    expect(hits[0]?.ayah).toBe(255)
  })
  it('reports a non-zero word offset', () => {
    expect(hits[0]?.wordOffset).toBeGreaterThan(0)
  })
})

describe('reciting across an ayah boundary', () => {
  const hits = locate(index, 'اياك نعبد واياك نستعين اهدنا الصراط المستقيم')
  it('starts at 1:5', () => {
    expect(hits[0]?.surah).toBe(1)
    expect(hits[0]?.ayah).toBe(5)
  })
  it('is high confidence', () => {
    expect(hits[0]?.confidence).toBe('high')
  })
})

describe('tolerates ASR errors', () => {
  it('still finds Al-Ikhlas with a wrong word', () => {
    // One word wrong, one dropped — the shape of real Whisper output
    expect(locate(index, 'قل هو الله احد الله الصمد لم يلد ولم يلد')[0]?.surah).toBe(112)
  })
  it('still finds Al-Kawthar with words dropped', () => {
    expect(locate(index, 'انا اعطيناك الكوثر فصل لربك')[0]?.surah).toBe(108)
  })
  it('ignores hallucination filler', () => {
    expect(locate(index, 'الحمد لله رب العالمين شكرا الرحمن الرحيم مالك يوم الدين')[0]?.surah).toBe(1)
  })
})

describe('is honest about ambiguity', () => {
  it('does not claim a two-word phrase with high confidence', () => {
    const hits = locate(index, 'الرحمن الرحيم')
    expect(hits.length === 0 || hits[0]!.confidence !== 'high').toBe(true)
  })
  it('does not claim the basmala with high confidence (opens 113 surahs)', () => {
    const hits = locate(index, 'بسم الله الرحمن الرحيم')
    expect(hits.length === 0 || hits[0]!.confidence !== 'high').toBe(true)
  })
  it('yields no confident hit for non-Quranic input', () => {
    const hits = locate(index, 'هذا كلام ليس من القران على الاطلاق ابدا')
    expect(hits.length === 0 || hits[0]!.confidence === 'low').toBe(true)
  })
  it('is safe on empty input', () => {
    expect(locate(index, '')).toEqual([])
  })
  it('is safe on a single word', () => {
    expect(locate(index, 'الله')).toEqual([])
  })
})

describe('performance', () => {
  it('lookup stays interactive (<50 ms)', () => {
    const t = performance.now()
    for (let i = 0; i < 50; i++) locate(index, 'الله لا اله الا هو الحي القيوم لا تاخذه سنة ولا نوم')
    const per = (performance.now() - t) / 50
    expect(per).toBeLessThan(50)
  })
})
