// Checks for local progress tracking (src/lib/progress.ts).
//
// Streak arithmetic is the kind of thing that looks right and silently isn't, so
// every case pins an explicit `now` rather than relying on the wall clock.

import { describe, expect, it } from 'vitest'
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

// Local noon, so day arithmetic never lands on a DST boundary.
const at = (year: number, month: number, day: number) => new Date(year, month - 1, day, 12, 0, 0).getTime()
const T = at(2026, 1, 15)

const session = (surah: number, ayat: number, words: number, correct: number) => ({ surah, ayat, words, correct })

/** Build progress by replaying sessions on the given days. */
function on(days: Array<[number, number, number]>): Progress {
  let p = emptyProgress()
  for (const [y, m, d] of days) p = applySession(p, session(1, 3, 30, 27), at(y, m, d))
  return p
}

// ------------------------------------------------------------------- day keys
describe('day keys are local calendar dates', () => {
  it('formats zero-padded', () => {
    expect(dayKey(at(2026, 3, 7))).toBe('2026-03-07')
  })
  it('late evening stays on its own day', () => {
    expect(dayKey(new Date(2026, 2, 7, 23, 30).getTime())).toBe('2026-03-07')
  })
  it('early morning stays on its own day', () => {
    expect(dayKey(new Date(2026, 2, 7, 0, 15).getTime())).toBe('2026-03-07')
  })
})

// -------------------------------------------------------------------- streaks
describe('streaks', () => {
  it('empty progress has no streak', () => {
    expect(streakOf(emptyProgress().days, T)).toBe(0)
  })

  it('practising today gives a streak of 1', () => {
    const today = on([[2026, 1, 15]])
    expect(streakOf(today.days, T)).toBe(1)
    expect(practicedToday(today.days, T)).toBe(true)
  })

  it('yesterday keeps the streak alive before today’s session', () => {
    const yesterdayOnly = on([[2026, 1, 14]])
    expect(streakOf(yesterdayOnly.days, T)).toBe(1)
    expect(practicedToday(yesterdayOnly.days, T)).toBe(false) // but practicedToday is false
  })

  it('a missed day ends the streak', () => {
    const twoDaysAgo = on([[2026, 1, 13]])
    expect(streakOf(twoDaysAgo.days, T)).toBe(0)
  })

  it('three consecutive days', () => {
    const run = on([
      [2026, 1, 13],
      [2026, 1, 14],
      [2026, 1, 15],
    ])
    expect(streakOf(run.days, T)).toBe(3)
  })

  it('only the current run counts, and the longest streak is remembered', () => {
    const gapped = on([
      [2026, 1, 10],
      [2026, 1, 11],
      [2026, 1, 14],
      [2026, 1, 15],
    ])
    expect(streakOf(gapped.days, T)).toBe(2)
    expect(gapped.longestStreak).toBe(2)
  })

  it('streaks cross month boundaries', () => {
    const monthEdge = on([
      [2026, 1, 30],
      [2026, 1, 31],
      [2026, 2, 1],
    ])
    expect(streakOf(monthEdge.days, at(2026, 2, 1))).toBe(3)
  })

  it('streaks cross year boundaries', () => {
    const yearEdge = on([
      [2025, 12, 31],
      [2026, 1, 1],
    ])
    expect(streakOf(yearEdge.days, at(2026, 1, 1))).toBe(2)
  })
})

// ------------------------------------------------------------ session recording
describe('recording a session', () => {
  it('accumulates days, totals and per-surah strength', () => {
    let p = emptyProgress()
    p = applySession(p, session(2, 5, 50, 45), T)
    // day totals recorded
    expect(p.days[dayKey(T)]?.ayat).toBe(5)
    expect(p.days[dayKey(T)]?.correct).toBe(45)
    // surah strength = accuracy on first attempt
    expect(p.surahs[2]!.strength).toBe(90)
    // totals updated
    expect(p.totalAyat).toBe(5)
    expect(p.totalSessions).toBe(1)

    p = applySession(p, session(2, 5, 50, 50), T)
    expect(p.days[dayKey(T)]?.sessions).toBe(2) // two sessions on one day accumulate
    expect(streakOf(p.days, T)).toBe(1) // day is not double-counted as a streak
    expect(p.surahs[2]!.strength).toBe(94) // strength blends toward the newer attempt
    expect(p.surahs[2]!.bestPct).toBe(100) // best is kept

    p = applySession(p, session(2, 5, 50, 20), T)
    expect(p.surahs[2]!.strength).toBe(72) // a bad session pulls strength down but not to the floor
    expect(p.surahs[2]!.bestPct).toBe(100) // best survives a bad session
  })
})

describe('an empty session does not bank a day', () => {
  it('records nothing and awards no streak', () => {
    const p = applySession(emptyProgress(), session(1, 0, 0, 0), T)
    expect(Object.keys(p.days).length).toBe(0) // no day recorded
    expect(streakOf(p.days, T)).toBe(0) // no streak awarded
  })
})

// -------------------------------------------------------------------- helpers
describe('helpers', () => {
  it('recentDays returns seven days, oldest first, with quiet days null', () => {
    const p = on([
      [2026, 1, 14],
      [2026, 1, 15],
    ])
    const strip = recentDays(p, 7, T)
    expect(strip.length).toBe(7)
    expect(strip[6]!.key).toBe(dayKey(T)) // seven days, oldest first
    expect(strip[6]!.day).toBeTruthy() // active days carry their record
    expect(strip[5]!.day).toBeTruthy()
    expect(strip[0]!.day).toBeNull() // quiet days are null
  })

  it('daysSince ignores time of day', () => {
    expect(daysSince(new Date(2026, 0, 14, 23, 0).getTime(), new Date(2026, 0, 15, 1, 0).getTime())).toBe(1)
  })

  it('dueForReview surfaces stale surahs, not fresh strong ones', () => {
    let q = emptyProgress()
    q = applySession(q, session(36, 10, 100, 100), at(2025, 12, 1)) // solid, but long ago
    q = applySession(q, session(67, 10, 100, 99), T) // fresh and strong
    const due = dueForReview(q, T)
    expect(due.some((d) => d.surah === 36)).toBe(true) // a stale surah is due for review
    expect(due.some((d) => d.surah === 67)).toBe(false) // a fresh, strong surah is not
  })
})
