// Checks for local progress tracking (src/lib/progress.ts).
// Run: npm run test:progress
//
// Streak arithmetic is the kind of thing that looks right and silently isn't, so
// every case pins an explicit `now` rather than relying on the wall clock.

import {
  applySession,
  dayKey,
  daysSince,
  dueForReview,
  emptyProgress,
  practicedToday,
  recentDays,
  streakOf,
  type Progress,
} from '../src/lib/progress'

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

// Local noon, so day arithmetic never lands on a DST boundary.
const at = (year: number, month: number, day: number) => new Date(year, month - 1, day, 12, 0, 0).getTime()
const T = at(2026, 1, 15)

const session = (surah: number, ayat: number, words: number, correct: number) => ({ surah, ayat, words, correct })

/** Build progress by replaying sessions on the given days. */
function on(days: number[][]): Progress {
  let p = emptyProgress()
  for (const [y, m, d] of days) p = applySession(p, session(1, 3, 30, 27), at(y, m, d))
  return p
}

// ------------------------------------------------------------------- day keys
section('day keys are local calendar dates')
{
  check('formats zero-padded', dayKey(at(2026, 3, 7)) === '2026-03-07', dayKey(at(2026, 3, 7)))
  check('late evening stays on its own day', dayKey(new Date(2026, 2, 7, 23, 30).getTime()) === '2026-03-07')
  check('early morning stays on its own day', dayKey(new Date(2026, 2, 7, 0, 15).getTime()) === '2026-03-07')
}

// -------------------------------------------------------------------- streaks
section('streaks')
{
  check('empty progress has no streak', streakOf(emptyProgress().days, T) === 0)

  const today = on([[2026, 1, 15]])
  check('practising today gives a streak of 1', streakOf(today.days, T) === 1, String(streakOf(today.days, T)))
  check('practicedToday is true', practicedToday(today.days, T))

  const yesterdayOnly = on([[2026, 1, 14]])
  check(
    'yesterday keeps the streak alive before today’s session',
    streakOf(yesterdayOnly.days, T) === 1,
    String(streakOf(yesterdayOnly.days, T)),
  )
  check('but practicedToday is false', !practicedToday(yesterdayOnly.days, T))

  const twoDaysAgo = on([[2026, 1, 13]])
  check('a missed day ends the streak', streakOf(twoDaysAgo.days, T) === 0, String(streakOf(twoDaysAgo.days, T)))

  const run = on([
    [2026, 1, 13],
    [2026, 1, 14],
    [2026, 1, 15],
  ])
  check('three consecutive days', streakOf(run.days, T) === 3, String(streakOf(run.days, T)))

  const gapped = on([
    [2026, 1, 10],
    [2026, 1, 11],
    [2026, 1, 14],
    [2026, 1, 15],
  ])
  check('only the current run counts', streakOf(gapped.days, T) === 2, String(streakOf(gapped.days, T)))
  check('longest streak is remembered', gapped.longestStreak === 2, String(gapped.longestStreak))

  const monthEdge = on([
    [2026, 1, 30],
    [2026, 1, 31],
    [2026, 2, 1],
  ])
  check('streaks cross month boundaries', streakOf(monthEdge.days, at(2026, 2, 1)) === 3, String(streakOf(monthEdge.days, at(2026, 2, 1))))

  const yearEdge = on([
    [2025, 12, 31],
    [2026, 1, 1],
  ])
  check('streaks cross year boundaries', streakOf(yearEdge.days, at(2026, 1, 1)) === 2, String(streakOf(yearEdge.days, at(2026, 1, 1))))
}

// ------------------------------------------------------------ session recording
section('recording a session')
{
  let p = emptyProgress()
  p = applySession(p, session(2, 5, 50, 45), T)
  check('day totals recorded', p.days[dayKey(T)]?.ayat === 5 && p.days[dayKey(T)]?.correct === 45)
  check('surah strength = accuracy on first attempt', p.surahs[2].strength === 90, String(p.surahs[2].strength))
  check('totals updated', p.totalAyat === 5 && p.totalSessions === 1)

  p = applySession(p, session(2, 5, 50, 50), T)
  check('two sessions on one day accumulate', p.days[dayKey(T)]?.sessions === 2, String(p.days[dayKey(T)]?.sessions))
  check('day is not double-counted as a streak', streakOf(p.days, T) === 1)
  check('strength blends toward the newer attempt', p.surahs[2].strength === 94, String(p.surahs[2].strength))
  check('best is kept', p.surahs[2].bestPct === 100, String(p.surahs[2].bestPct))

  p = applySession(p, session(2, 5, 50, 20), T)
  check('a bad session pulls strength down but not to the floor', p.surahs[2].strength === 72, String(p.surahs[2].strength))
  check('best survives a bad session', p.surahs[2].bestPct === 100)
}

section('an empty session does not bank a day')
{
  const p = applySession(emptyProgress(), session(1, 0, 0, 0), T)
  check('no day recorded', Object.keys(p.days).length === 0)
  check('no streak awarded', streakOf(p.days, T) === 0)
}

// -------------------------------------------------------------------- helpers
section('helpers')
{
  const p = on([
    [2026, 1, 14],
    [2026, 1, 15],
  ])
  const strip = recentDays(p, 7, T)
  check('seven days, oldest first', strip.length === 7 && strip[6].key === dayKey(T), strip[6].key)
  check('active days carry their record', !!strip[6].day && !!strip[5].day)
  check('quiet days are null', strip[0].day === null)

  check('daysSince ignores time of day', daysSince(new Date(2026, 0, 14, 23, 0).getTime(), new Date(2026, 0, 15, 1, 0).getTime()) === 1)

  let q = emptyProgress()
  q = applySession(q, session(36, 10, 100, 100), at(2025, 12, 1)) // solid, but long ago
  q = applySession(q, session(67, 10, 100, 99), T) // fresh and strong
  const due = dueForReview(q, T)
  check('a stale surah is due for review', due.some((d) => d.surah === 36), JSON.stringify(due.map((d) => d.surah)))
  check('a fresh, strong surah is not', !due.some((d) => d.surah === 67), JSON.stringify(due.map((d) => d.surah)))
}

console.log(failures === 0 ? '\nAll progress checks passed.' : `\n${failures} check(s) FAILED.`)
process.exit(failures === 0 ? 0 : 1)
