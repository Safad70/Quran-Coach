// Behavioural checks for the live follow-along aligner (src/lib/follow.ts).
//
// These cover the failure modes that make a follower unusable rather than merely
// inaccurate: painting the un-recited tail as "missed", and painting a re-anchor
// handover as a skip.

import { describe, expect, it } from 'vitest'
import { alignPrefix } from '../src/lib/align'
import { Follower, flattenVerses, opsForAyah, statsFor, type FlatWord } from '../src/lib/follow'
import type { Verse } from '../src/lib/quran'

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

// ------------------------------------------------------ prefix alignment core
describe('alignPrefix leaves the unreached tail free', () => {
  it('covers exactly the words recited, with no phantom deletions', () => {
    // Regression: with global alignment the padded window made "match 3 words" and
    // "match 2, delete 6, match الرحمن again at 1:3" both cost 6 — and the corner
    // backtrace picked the second, teleporting the cursor to the end of the window.
    const ref = WORDS.slice(0, 9).map((w) => w.norm)
    const r = alignPrefix(ref, ['بسم', 'الله', 'الرحمن'])
    expect(r.N).toBe(3) // covers exactly the 3 words recited
    expect(r.D).toBe(0) // no phantom deletions
    expect(r.M).toBe(3) // all three matched
  })

  it('picks deletions + matches over substitutions on a tie', () => {
    // Ties must resolve toward the LONGER prefix, or a mid-phrase pickup reads as
    // substitutions and the follower never recovers its position.
    const ref = ['الحمد', 'لله', 'رب', 'العالمين']
    const r = alignPrefix(
      ref.map((w) => w),
      ['رب', 'العالمين'],
    )
    expect(r.M).toBe(2)
    expect(r.D).toBe(2)
  })

  it('empty hypothesis covers nothing', () => {
    const r = alignPrefix(['الف', 'با', 'تا'], [])
    expect(r.N).toBe(0)
    expect(r.ops).toEqual([])
  })
})

// ---------------------------------------------------------------- flattening
describe('flatten', () => {
  it('13 words across 4 ayat', () => {
    expect(WORDS.length).toBe(13)
  })
  it('word 4 belongs to ayah 2', () => {
    expect(WORDS[4]!.ayah).toBe(2)
  })
})

// ------------------------------------------------- partial: no phantom misses
describe('partial transcript leaves the tail pending, not missed', () => {
  it('marks only what was heard', () => {
    const f = new Follower(WORDS)
    const st = f.ingest('بسم الله الرحمن')
    expect(st.cursor).toBe(3) // cursor advanced to 3
    expect(st.status.slice(0, 3)).toEqual(['ok', 'ok', 'ok']) // first three are ok
    // nothing after the cursor is marked at all
    expect(st.status.slice(3).every((s) => s === undefined)).toBe(true)
    expect(f.stats().del).toBe(0) // no deletions counted yet
  })
})

// ------------------------------------------------------- growing transcripts
describe('cursor tracks a growing transcript', () => {
  it('advances with each longer partial', () => {
    const f = new Follower(WORDS)
    f.ingest('بسم الله')
    expect(f.state().cursor).toBe(2)
    f.ingest('بسم الله الرحمن الرحيم الحمد')
    expect(f.state().cursor).toBe(5)
    expect(f.currentAyah()).toBe(2) // now in ayah 2
    f.ingest('بسم الله الرحمن الرحيم الحمد لله رب العالمين')
    expect(f.state().cursor).toBe(8)
    expect(f.atAyahStart()).toBe(true) // cursor 8, at ayah start
  })
})

// ------------------------------------- identical transcripts and render bailout
describe('ingest reuses the state object for identical transcripts', () => {
  it('returns the SAME reference twice for one transcript, and a different one after reanchor()', () => {
    // A pausing reciter produces identical transcripts tick after tick; handing
    // React the same object lets setState bail out and skip the render. But the
    // cache must not answer across an anchor move — the same text after a
    // re-anchor is a different situation and must yield a fresh state object.
    const f = new Follower(WORDS)
    const x = 'بسم الله الرحمن'
    const a = f.ingest(x)
    const b = f.ingest(x)
    expect(b).toBe(a)
    f.reanchor()
    const c = f.ingest(x)
    expect(c).not.toBe(a)
    expect(c).not.toBe(b)
  })
})

// --------------------------------------------------------------- a real slip
describe('wrong word is flagged and the cursor keeps going', () => {
  it('marks the sub, keeps the heard word, moves on', () => {
    const f = new Follower(WORDS)
    const st = f.ingest('بسم الله الرحيم الرحيم') // 3rd word wrong
    expect(st.status[2]).toBe('sub') // word 2 marked sub
    expect(st.status[3]).toBe('ok') // word 3 still ok
    expect(st.cursor).toBe(4) // cursor moved past it
    expect(st.heard[2]).toBeTruthy() // heard word retained for coaching
  })
})

describe('skipped word mid-stream is flagged as missed', () => {
  it('registers a del or sub before the cursor without running away', () => {
    const f = new Follower(WORDS)
    const st = f.ingest('بسم الله الرحيم') // skipped الرحمن, said الرحيم
    const marked = st.status.slice(0, 3)
    expect(marked.filter((s) => s === 'del' || s === 'sub').length).toBeGreaterThanOrEqual(1)
    expect(st.cursor).toBeLessThanOrEqual(WORDS.length) // cursor did not run past the surah
  })
})

// --------------------------------------------------------- re-anchor handover
describe('re-anchor handover is ungraded, never a false skip', () => {
  it('forgives the words swallowed by the recorder cycle', () => {
    const f = new Follower(WORDS)
    f.ingest('بسم الله الرحمن الرحيم') // finish ayah 1
    expect(f.state().cursor).toBe(4)
    expect(f.atAyahStart()).toBe(true) // at ayah 2 start

    f.reanchor() // cycle the recorder; audio for the handover words is gone
    // New segment misses "الحمد لله" entirely and picks up at "رب"
    const st = f.ingest('رب العالمين')
    // handover words are NOT marked missed
    expect(st.status[4]).not.toBe('del')
    expect(st.status[5]).not.toBe('del')
    // handover words marked ungraded
    expect(st.ungraded[4]).toBe(true)
    expect(st.ungraded[5]).toBe(true)
    // recitation after the gap is graded ok
    expect(st.status[6]).toBe('ok')
    expect(st.status[7]).toBe('ok')
    expect(f.stats().del).toBe(0) // ungraded words excluded from the score
  })
})

describe('forgiveness is bounded — a long skip is still a real skip', () => {
  it('forgives only the allowance and reports the rest', () => {
    const f = new Follower(DISTINCT)
    f.ingest('الف باء')
    f.reanchor() // anchor at word 2, 3-word handover allowance
    // Reciter actually resumes at word 7, so 5 words were genuinely skipped.
    const st = f.ingest('دال ذال راء زاي سين')
    const dels = st.status.filter((s) => s === 'del').length
    const ung = st.ungraded.filter(Boolean).length
    expect(ung).toBe(3) // only the allowance is forgiven
    expect(dels).toBe(2) // the rest is reported as missed
    // recitation after the skip is graded
    expect(st.status[7]).toBe('ok')
    expect(st.status[11]).toBe('ok')
  })

  it('forgives by op type: a leading substitution stays graded as sub', () => {
    // CHANGED BY DESIGN: forgiveness after reanchor() now goes by OP TYPE, not
    // by position. Only leading DELETIONS (before the first ok) become ungraded,
    // up to SOFT_SKIP_MAX = 3 — a deletion is the shape a handover gap actually
    // produces. A substitution before the first match is a word we actually
    // HEARD (wrong), so it stays graded as 'sub'. The old behaviour forgave the
    // first few positions blindly, whatever their op type.
    const f = new Follower(DISTINCT)
    f.ingest('الف باء')
    f.reanchor() // anchor at word 2 (تاء), soft allowance active
    const st = f.ingest('قاف ثاء جيم') // wrong word where تاء belongs, then back on track
    expect(st.status[2]).toBe('sub') // heard wrong ≠ unheard: stays graded
    expect(st.ungraded[2]).toBe(false)
    expect(st.status[3]).toBe('ok')
    expect(st.status[4]).toBe('ok')
    expect(f.stats().sub).toBe(1)
  })
})

describe('re-anchor never rewrites frozen history', () => {
  it('keeps an earlier mistake across the re-anchor', () => {
    const f = new Follower(WORDS)
    f.ingest('بسم الله الرحيم الرحيم') // word 2 wrong
    f.reanchor()
    f.ingest('الحمد لله')
    expect(f.state().status[2]).toBe('sub') // earlier mistake survives the re-anchor
  })
})

// -------------------------------------------------------------- robustness
describe('garbled audio holds position instead of guessing', () => {
  it('keeps the cursor AND the previous picture on a no-match transcript', () => {
    const f = new Follower(WORDS)
    f.ingest('بسم الله الرحمن')
    const before = f.state().cursor
    const st = f.ingest('شكرا على المشاهدة') // Whisper silence-hallucination filler
    expect(st.cursor).toBe(before) // cursor did not move
    expect(f.stats().sub).toBe(0) // no phantom mistakes
    expect(f.stats().del).toBe(0)
    // CHANGED BY DESIGN: a no-match transcript now KEEPS the previous picture —
    // it used to wipe the segment's confirmed marks before discovering it had
    // nothing to say.
    expect(st.status.slice(0, 3)).toEqual(['ok', 'ok', 'ok'])
  })
})

describe('empty transcript is a no-op', () => {
  it('keeps the cursor and the confirmed marks', () => {
    const f = new Follower(WORDS)
    f.ingest('بسم الله')
    const st = f.ingest('')
    expect(st.cursor).toBe(2) // cursor held at 2
    // CHANGED BY DESIGN: ingest('') now KEEPS the previous picture. It used to
    // wipe the segment's marks — which blanked a whole segment's confirmed
    // statuses on every noisy tick, permanently if it was the session's last.
    expect(st.status.slice(0, 2)).toEqual(['ok', 'ok'])
  })
})

describe('basmala before an ayah does not corrupt the alignment', () => {
  it('consumes the opening words as insertions', () => {
    const f = new Follower(flattenVerses([verse('2:2', 'ذلك الكتاب لا ريب فيه')]))
    const st = f.ingest('بسم الله الرحمن الرحيم ذلك الكتاب لا ريب')
    expect(st.status[0]).toBe('ok') // opening words consumed as insertions
    expect(st.cursor).toBe(4) // cursor at 4 (four ayah words heard)
    expect(f.stats().sub).toBe(0) // no false mistakes from the basmala
    expect(f.stats().del).toBe(0)
  })
})

// ------------------------------------------------------ stats + live coaching
describe('statsFor', () => {
  it('counts only judged words; pending stays out of the denominator', () => {
    expect(statsFor(['ok', 'ok', 'sub', undefined, 'del'])).toEqual({
      ok: 2,
      sub: 1,
      del: 1,
      attempted: 4,
      pct: 50,
    })
  })
  it('nothing attempted is 0%, not NaN', () => {
    expect(statsFor([undefined, undefined]).pct).toBe(0)
  })
})

describe('opsForAyah rebuilds coach-shaped ops from followed statuses', () => {
  it('emits ok/sub ops for a judged ayah and keeps the heard word', () => {
    const f = new Follower(WORDS)
    f.ingest('بسم الله الرحيم الرحيم') // 3rd word wrong
    const { ops, refWords } = opsForAyah(WORDS, f.state(), 1)
    expect(refWords.map((w) => w.idx)).toEqual([0, 1, 2, 3])
    expect(ops.map((o) => o.type)).toEqual(['ok', 'ok', 'sub', 'ok'])
    expect(ops[2]!.hyp).toBe('الرحيم') // what the reciter actually said
  })
  it('pending words are not judged', () => {
    const f = new Follower(WORDS)
    f.ingest('بسم الله الرحمن') // ayah 2 never reached
    expect(opsForAyah(WORDS, f.state(), 2).ops).toEqual([])
  })
})

describe('completing the surah', () => {
  it('reaches done at 100%', () => {
    const f = new Follower(WORDS)
    f.ingest('بسم الله الرحمن الرحيم الحمد لله رب العالمين الرحمن الرحيم مالك يوم الدين')
    expect(f.done()).toBe(true)
    expect(f.stats().pct).toBe(100)
  })
})
