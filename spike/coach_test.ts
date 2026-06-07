import { normalizeAr, toks } from '../src/lib/normalize'
import { align } from '../src/lib/align'
import { buildCoaching, type Confidence } from '../src/lib/coach'

const ref = [
  { u: 'بِسْمِ', a: 1 }, { u: 'اللَّهِ', a: 1 }, { u: 'الرَّحْمَٰنِ', a: 1 }, { u: 'الرَّحِيمِ', a: 1 },
  { u: 'الْحَمْدُ', a: 2 }, { u: 'لِلَّهِ', a: 2 }, { u: 'رَبِّ', a: 2 }, { u: 'الْعَالَمِينَ', a: 2 },
]
const refWords = ref.map((w) => ({ uthmani: w.u, ayah: w.a }))
const refNorm = ref.map((w) => normalizeAr(w.u))

function run(label: string, hyp: string[], conf: Confidence = {}) {
  const r = align(refNorm, toks(hyp.join(' ')))
  const c = buildCoaching(r.ops, refWords, { M: r.M, S: r.S, D: r.D, I: r.I, N: r.N }, conf)
  console.log(`\n### ${label}  (S=${r.S} D=${r.D} I=${r.I})`)
  console.log('headline:', c.headline)
  if (c.hedge) console.log('HEDGE  :', c.hedge)
  if (c.note) console.log('note   :', c.note)
  c.tips.forEach((t) => console.log('  - ' + t))
}

run('CORRECT', ['بسم', 'الله', 'الرحمن', 'الرحيم', 'الحمد', 'لله', 'رب', 'العالمين'])
run('WRONG WORD (rab->raheem)', ['بسم', 'الله', 'الرحمن', 'الرحيم', 'الحمد', 'لله', 'الرحيم', 'العالمين'])
run('SKIPPED (alamin)', ['بسم', 'الله', 'الرحمن', 'الرحيم', 'الحمد', 'لله', 'رب'])
run('LONG + LOW CONFIDENCE, one error', ['بسم', 'الله', 'الرحمن', 'الرحيم', 'الحمد', 'لله', 'الرحيم', 'العالمين'], {
  durationSec: 42,
  avgLogprob: -0.6,
})

// practicing only ayah 1:2 but reciting the basmala first
const ref2 = [{ u: 'الْحَمْدُ', a: 2 }, { u: 'لِلَّهِ', a: 2 }, { u: 'رَبِّ', a: 2 }, { u: 'الْعَالَمِينَ', a: 2 }]
const rw2 = ref2.map((w) => ({ uthmani: w.u, ayah: w.a }))
const rn2 = ref2.map((w) => normalizeAr(w.u))
const r = align(rn2, toks('بسم الله الرحمن الرحيم الحمد لله رب العالمين'))
const c = buildCoaching(r.ops, rw2, { M: r.M, S: r.S, D: r.D, I: r.I, N: r.N })
console.log(`\n### BASMALA-BEFORE single ayah 1:2  (S=${r.S} D=${r.D} I=${r.I})`)
console.log('headline:', c.headline)
if (c.note) console.log('note   :', c.note)
c.tips.forEach((t) => console.log('  - ' + t))
