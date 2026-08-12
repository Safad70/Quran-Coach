// Regenerates tests/fixtures/quran-imlaei-normalized.json — the full Qur'an as
// normalized token strings, fetched once from Quran.com. The locate tests run
// against this snapshot so `npm test` needs no network; the text itself is
// immutable, so the fixture cannot go stale.
//
// Run:  node scripts/build-locate-fixture.ts   (Node 23+, native type stripping —
// which is also why the import below carries its .ts extension, and why this
// script normalizes inline rather than importing locate.ts's fetchCorpus: node
// resolves ESM imports literally, and only normalize.ts is import-free.)

import { mkdirSync, writeFileSync } from 'node:fs'
import { normalizeAr } from '../src/lib/normalize.ts'

const res = await fetch('https://api.quran.com/api/v4/quran/verses/imlaei')
if (!res.ok) throw new Error(`quran corpus: HTTP ${res.status}`)
const data = (await res.json()) as { verses: Array<{ verse_key: string; text_imlaei: string }> }
if (data.verses.length !== 6236) throw new Error(`expected 6236 verses, got ${data.verses.length}`)

// Compact triples keep the file small: [surah, ayah, "tok tok tok"] — the same
// normalization fetchCorpus applies (tests/locate.test.ts re-checks token counts).
const compact = data.verses.map((v) => {
  const [surah, ayah] = v.verse_key.split(':').map(Number)
  return [surah, ayah, normalizeAr(v.text_imlaei)]
})
mkdirSync(new URL('../tests/fixtures', import.meta.url), { recursive: true })
const out = new URL('../tests/fixtures/quran-imlaei-normalized.json', import.meta.url)
writeFileSync(out, JSON.stringify(compact))
console.log(`wrote ${compact.length} verses to tests/fixtures/quran-imlaei-normalized.json`)
