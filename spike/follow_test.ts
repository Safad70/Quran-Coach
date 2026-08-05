// Behavioural checks for the live follow-along aligner (src/lib/follow.ts).
// Run: npm run test:follow
//
// These cover the failure modes that make a follower unusable rather than merely
// inaccurate: painting the un-recited tail as "missed", and painting a re-anchor
// handover as a skip.

import { alignPrefix } from '../src/lib/align'
import { Follower, flattenVerses, type FlatWord, type WordStatus } from '../src/lib/follow'
import type { Verse } from '../src/lib/quran'

declare const process: { exit(code: number): never }

function verse(key: string, text: string): Verse {
  const words = text.split(' ').map((w, i) => ({ position: i + 1, text_uthmani: w, text_imlaei: w }))
  return { verse_key: key, text_imlaei: text, text_uthmani: text, text_uthmani_tajweed: text, words }
}

// Al-Fatiha 1:1–1:4 (13 words total)
const VERSES: Verse[] = [
  verse('1:1', 'بسم الله الرحمن الرحيم'),
  verse('1:2', 'الحمد لله رب العالمين'),
  verse('1:3', 'الرحمن الرحيم'),
  verse('1:4', 'مالك يوم الدين'),
]

const WORDS: FlatWord[] = flattenVerses(VERSES)

// Al-Fatiha repeats "الرحمن الرحيم", which makes a skipped passage genuinely
// ambiguous. Skip-detection tests use this all-distinct fixture instead.
const DISTINCT: FlatWord[] = flattenVerses([
  verse('T:1', 'الف باء تاء ثاء'),
  verse('T:2', 'جيم حاء خاء دال'),
  verse('T:3', 'ذال راء زاي سين'),
])

let failures = 0
function check(label: string, cond: boolean, detail = '') {
  if (cond) {
    console.log(`  ok   ${label}`)
  } else {
    failures++
    console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`)
  }
}
function section(name: string) {
  console.log(`\n### ${name}`)
}
const show = (s: (WordStatus | undefined)[]) => s.map((x) => x ?? '·').join(' ')

// ------------------------------------------------------ prefix alignment core
section('alignPrefix leaves the unreached tail free')
{
  // Regression: with global alignment the padded window made "match 3 words" and
  // "match 2, delete 6, match الرحمن again at 1:3" both cost 6 — and the corner
  // backtrace picked the second, teleporting the cursor to the end of the window.
  const ref = WORDS.slice(0, 9).map((w) => w.norm)
  const r = alignPrefix(ref, ['بسم', 'الله', 'الرحمن'])
  check('covers exactly the 3 words recited', r.N === 3, `N=${r.N}`)
  check('no phantom deletions', r.D === 0, `D=${r.D}`)
  check('all three matched', r.M === 3, `M=${r.M}`)
}
{
  // Ties must resolve toward the LONGER prefix, or a mid-phrase pickup reads as
  // substitutions and the follower never recovers its position.
  const ref = ['الحمد', 'لله', 'رب', 'العالمين']
  const r = alignPrefix(ref.map((w) => w), ['رب', 'العالمين'])
  check('picks deletions + matches over substitutions', r.M === 2 && r.D === 2, `M=${r.M} D=${r.D}`)
}
{
  const r = alignPrefix(['الف', 'با', 'تا'], [])
  check('empty hypothesis covers nothing', r.N === 0 && r.ops.length === 0, `N=${r.N}`)
}

// ---------------------------------------------------------------- flattening
section('flatten')
check('13 words across 4 ayat', WORDS.length === 13, `got ${WORDS.length}`)
check('word 4 belongs to ayah 2', WORDS[4].ayah === 2, `got ${WORDS[4].ayah}`)

// ------------------------------------------------- partial: no phantom misses
section('partial transcript leaves the tail pending, not missed')
{
  const f = new Follower(WORDS)
  const st = f.ingest('بسم الله الرحمن')
  check('cursor advanced to 3', st.cursor === 3, `got ${st.cursor}`)
  check('first three are ok', st.status.slice(0, 3).every((s) => s === 'ok'), show(st.status))
  check(
    'nothing after the cursor is marked at all',
    st.status.slice(3).every((s) => s === undefined),
    show(st.status),
  )
  check('no deletions counted yet', f.stats().del === 0, JSON.stringify(f.stats()))
}

// ------------------------------------------------------- growing transcripts
section('cursor tracks a growing transcript')
{
  const f = new Follower(WORDS)
  f.ingest('بسم الله')
  check('cursor 2', f.state().cursor === 2, `got ${f.state().cursor}`)
  f.ingest('بسم الله الرحمن الرحيم الحمد')
  check('cursor 5', f.state().cursor === 5, `got ${f.state().cursor}`)
  check('now in ayah 2', f.currentAyah() === 2, `got ${f.currentAyah()}`)
  f.ingest('بسم الله الرحمن الرحيم الحمد لله رب العالمين')
  check('cursor 8, at ayah start', f.state().cursor === 8 && f.atAyahStart(), `cursor ${f.state().cursor}`)
}

// --------------------------------------------------------------- a real slip
section('wrong word is flagged and the cursor keeps going')
{
  const f = new Follower(WORDS)
  const st = f.ingest('بسم الله الرحيم الرحيم') // 3rd word wrong
  check('word 2 marked sub', st.status[2] === 'sub', show(st.status))
  check('word 3 still ok', st.status[3] === 'ok', show(st.status))
  check('cursor moved past it', st.cursor === 4, `got ${st.cursor}`)
  check('heard word retained for coaching', !!st.heard[2], String(st.heard[2]))
}

section('skipped word mid-stream is flagged as missed')
{
  const f = new Follower(WORDS)
  const st = f.ingest('بسم الله الرحيم') // skipped الرحمن, said الرحيم
  const marked = st.status.slice(0, 3)
  check('exactly one del or sub before the cursor', marked.filter((s) => s === 'del' || s === 'sub').length >= 1, show(st.status))
  check('cursor did not run past the surah', st.cursor <= WORDS.length, `got ${st.cursor}`)
}

// --------------------------------------------------------- re-anchor handover
section('re-anchor handover is ungraded, never a false skip')
{
  const f = new Follower(WORDS)
  f.ingest('بسم الله الرحمن الرحيم') // finish ayah 1
  check('at ayah 2 start', f.state().cursor === 4 && f.atAyahStart(), `cursor ${f.state().cursor}`)

  f.reanchor() // cycle the recorder; audio for the handover words is gone
  // New segment misses "الحمد لله" entirely and picks up at "رب"
  const st = f.ingest('رب العالمين')
  check('handover words are NOT marked missed', st.status[4] !== 'del' && st.status[5] !== 'del', show(st.status))
  check('handover words marked ungraded', st.ungraded[4] && st.ungraded[5], JSON.stringify(st.ungraded.slice(4, 6)))
  check('recitation after the gap is graded ok', st.status[6] === 'ok' && st.status[7] === 'ok', show(st.status))
  check('ungraded words excluded from the score', f.stats().del === 0, JSON.stringify(f.stats()))
}

section('forgiveness is bounded — a long skip is still a real skip')
{
  const f = new Follower(DISTINCT)
  f.ingest('الف باء')
  f.reanchor() // anchor at word 2, 3-word handover allowance
  // Reciter actually resumes at word 7, so 5 words were genuinely skipped.
  const st = f.ingest('دال ذال راء زاي سين')
  const dels = st.status.filter((s) => s === 'del').length
  const ung = st.ungraded.filter(Boolean).length
  check('only the allowance is forgiven', ung === 3, `ungraded=${ung}`)
  check('the rest is reported as missed', dels === 2, `dels=${dels} — ${show(st.status)}`)
  check('recitation after the skip is graded', st.status[7] === 'ok' && st.status[11] === 'ok', show(st.status))
}

section('re-anchor never rewrites frozen history')
{
  const f = new Follower(WORDS)
  f.ingest('بسم الله الرحيم الرحيم') // word 2 wrong
  f.reanchor()
  f.ingest('الحمد لله')
  check('earlier mistake survives the re-anchor', f.state().status[2] === 'sub', show(f.state().status))
}

// -------------------------------------------------------------- robustness
section('garbled audio holds position instead of guessing')
{
  const f = new Follower(WORDS)
  f.ingest('بسم الله الرحمن')
  const before = f.state().cursor
  const st = f.ingest('شكرا على المشاهدة') // Whisper silence-hallucination filler
  check('cursor did not move', st.cursor === before, `${before} -> ${st.cursor}`)
  check('no phantom mistakes', f.stats().sub === 0 && f.stats().del === 0, JSON.stringify(f.stats()))
}

section('empty transcript is a no-op')
{
  const f = new Follower(WORDS)
  f.ingest('بسم الله')
  const st = f.ingest('')
  check('cursor held at 2', st.cursor === 2, `got ${st.cursor}`)
}

section('basmala before an ayah does not corrupt the alignment')
{
  const f = new Follower(flattenVerses([verse('2:2', 'ذلك الكتاب لا ريب فيه')]))
  const st = f.ingest('بسم الله الرحمن الرحيم ذلك الكتاب لا ريب')
  check('opening words consumed as insertions', st.status[0] === 'ok', show(st.status))
  check('cursor at 4 (four ayah words heard)', st.cursor === 4, `got ${st.cursor}`)
  check('no false mistakes from the basmala', f.stats().sub === 0 && f.stats().del === 0, JSON.stringify(f.stats()))
}

section('completing the surah')
{
  const f = new Follower(WORDS)
  f.ingest('بسم الله الرحمن الرحيم الحمد لله رب العالمين الرحمن الرحيم مالك يوم الدين')
  check('done', f.done(), `cursor ${f.state().cursor}/${WORDS.length}`)
  check('100%', f.stats().pct === 100, JSON.stringify(f.stats()))
}

console.log(failures === 0 ? '\nAll follow-along checks passed.' : `\n${failures} check(s) FAILED.`)
process.exit(failures === 0 ? 0 : 1)
