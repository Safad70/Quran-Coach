// Feasibility + accuracy checks for "recite anywhere" (src/lib/locate.ts).
// Run: npm run test:locate   (needs network — fetches the real corpus once)
//
// Two things are being proven here:
//  1. Quran.com's /search endpoint cannot serve this feature — it handles Arabic
//     fine, but it can't locate a mid-ayah pickup and never says "no match" — so
//     the local index is necessary, not a preference.
//  2. The local trigram index finds the right place from realistic,
//     error-containing ASR output — including mid-ayah starts and short-verse
//     surahs like Ya-Sin and Ar-Rahman.

import { buildIndex, fetchCorpus, locate, type QuranIndex } from '../src/lib/locate'

declare const process: { exit(code: number): never; argv: string[] }

let failures = 0
function check(label: string, cond: boolean, detail = '') {
  if (cond) console.log(`  ok   ${label}`)
  else {
    failures++
    console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`)
  }
}
const section = (n: string) => console.log(`\n### ${n}`)

async function searchTop(q: string): Promise<{ total: number; keys: string[] }> {
  const url = `https://api.quran.com/api/v4/search?q=${encodeURIComponent(q)}&size=5`
  const r = await fetch(url)
  if (!r.ok) return { total: -1, keys: [] }
  const d = (await r.json()) as { search?: { total_results?: number; results?: Array<{ verse_key: string }> } }
  return { total: d.search?.total_results ?? 0, keys: (d.search?.results ?? []).map((x) => x.verse_key) }
}

async function main() {
  // ------------------------------------------------- why the local index exists
  section('Quran.com /search is not usable for locating a recitation')
  {
    const whole = await searchTop('الحمد لله رب العالمين')
    check('it does handle Arabic, from the start of an ayah', whole.keys[0] === '1:2', JSON.stringify(whole.keys))

    // The case that actually matters: someone reciting picks up mid-ayah.
    const mid = await searchTop('له ما في السماوات وما في الارض')
    check(
      'but a mid-ayah pickup is not found (2:255 absent from top 5)',
      !mid.keys.includes('2:255'),
      JSON.stringify(mid.keys),
    )

    // The answer a study tool must be able to give is "I don't know".
    const junk = await searchTop('هذا كلام ليس من القران على الاطلاق ابدا')
    check('and non-Quranic input still returns confident-looking verses', junk.keys.length > 0, JSON.stringify(junk.keys))
  }

  section('corpus')
  const t0 = Date.now()
  const corpus = await fetchCorpus()
  const fetchMs = Date.now() - t0
  check('all 6236 verses', corpus.length === 6236, String(corpus.length))
  check('normalized into tokens', corpus[1].tokens.length === 4, JSON.stringify(corpus[1]))
  check('surah/ayah parsed', corpus[0].surah === 1 && corpus[0].ayah === 1)

  const t1 = Date.now()
  const index: QuranIndex = buildIndex(corpus)
  const buildMs = Date.now() - t1
  console.log(`  ..   fetch ${fetchMs} ms · index ${buildMs} ms · ${index.grams.size} trigrams`)
  check('index builds fast enough for the browser', buildMs < 2000, `${buildMs} ms`)

  // ------------------------------------------------------------- exact matches
  section('finds the place from a clean transcript')
  const cases: Array<[string, string, number, number]> = [
    // [label, transcript, expected surah, expected ayah]
    ['Al-Fatiha from the start', 'الحمد لله رب العالمين الرحمن الرحيم مالك يوم الدين', 1, 2],
    ['Al-Ikhlas', 'قل هو الله احد الله الصمد لم يلد ولم يولد', 112, 1],
    ['Al-Kawthar', 'انا اعطيناك الكوثر فصل لربك وانحر', 108, 1],
    ['Ayat al-Kursi', 'الله لا اله الا هو الحي القيوم لا تاخذه سنة ولا نوم', 2, 255],
    ['deep in Al-Baqarah', 'وما انزل على الملكين ببابل هاروت وماروت', 2, 102],
    ['Ya-Sin opening', 'يس والقران الحكيم انك لمن المرسلين على صراط مستقيم', 36, 1],
    ['Ar-Rahman', 'الرحمن علم القران خلق الانسان علمه البيان', 55, 1],
  ]
  for (const [label, text, surah, ayah] of cases) {
    const hits = locate(index, text)
    const top = hits[0]
    check(
      label,
      !!top && top.surah === surah && top.ayah === ayah,
      top ? `got ${top.surah}:${top.ayah} off=${top.wordOffset} score=${top.score.toFixed(2)} (${top.confidence})` : 'no hit',
    )
  }

  section('starting mid-ayah')
  {
    // Ayat al-Kursi, picked up partway through
    const hits = locate(index, 'له ما في السماوات وما في الارض من ذا الذي يشفع عنده')
    const top = hits[0]
    check('lands on 2:255', !!top && top.surah === 2 && top.ayah === 255, top ? `${top.surah}:${top.ayah}` : 'none')
    check('reports a non-zero word offset', !!top && top.wordOffset > 0, top ? `off=${top.wordOffset}` : 'none')
  }

  section('reciting across an ayah boundary')
  {
    const hits = locate(index, 'اياك نعبد واياك نستعين اهدنا الصراط المستقيم')
    const top = hits[0]
    check('starts at 1:5', !!top && top.surah === 1 && top.ayah === 5, top ? `${top.surah}:${top.ayah}` : 'none')
    check('high confidence', top?.confidence === 'high', top?.confidence)
  }

  // ------------------------------------------------------- ASR-realistic input
  section('tolerates ASR errors')
  {
    // One word wrong, one dropped — the shape of real Whisper output
    const hits = locate(index, 'قل هو الله احد الله الصمد لم يلد ولم يلد')
    check('still finds Al-Ikhlas with a wrong word', hits[0]?.surah === 112, JSON.stringify(hits[0]))

    const dropped = locate(index, 'انا اعطيناك الكوثر فصل لربك')
    check('still finds Al-Kawthar with words dropped', dropped[0]?.surah === 108, JSON.stringify(dropped[0]))

    const noisy = locate(index, 'الحمد لله رب العالمين شكرا الرحمن الرحيم مالك يوم الدين')
    check('ignores hallucination filler', noisy[0]?.surah === 1, JSON.stringify(noisy[0]))
  }

  // ------------------------------------------------------------- honest limits
  section('is honest about ambiguity')
  {
    const hits = locate(index, 'الرحمن الرحيم')
    check('too short to trigram-match confidently', hits.length === 0 || hits[0].confidence !== 'high', JSON.stringify(hits[0] ?? null))

    const bismillah = locate(index, 'بسم الله الرحمن الرحيم')
    check(
      'the basmala is not claimed with high confidence',
      bismillah.length === 0 || bismillah[0].confidence !== 'high',
      `${bismillah.length} hits, top=${bismillah[0]?.confidence}`,
    )

    const junk = locate(index, 'هذا كلام ليس من القران على الاطلاق ابدا')
    check('non-Quranic input yields no confident hit', junk.length === 0 || junk[0].confidence === 'low', JSON.stringify(junk[0] ?? null))

    check('empty input is safe', locate(index, '').length === 0)
    check('one word is safe', locate(index, 'الله').length === 0)
  }

  section('performance')
  {
    const t = Date.now()
    for (let i = 0; i < 50; i++) locate(index, 'الله لا اله الا هو الحي القيوم لا تاخذه سنة ولا نوم')
    const per = (Date.now() - t) / 50
    console.log(`  ..   ${per.toFixed(1)} ms per lookup`)
    check('lookup is interactive', per < 50, `${per.toFixed(1)} ms`)
  }

  console.log(failures === 0 ? '\nAll locate checks passed.' : `\n${failures} check(s) FAILED.`)
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((e) => {
  console.error('\nlocate_test could not run:', e?.message || e)
  console.error('(this check needs network access to api.quran.com)')
  process.exit(1)
})
