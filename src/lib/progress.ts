// Local, private progress tracking: streaks, daily activity, per-surah strength.
//
// Everything lives in localStorage on the reciter's own device. There is no
// account, no sync and no server — consistent with the project's privacy goal,
// and it means the feature works offline and costs nothing to run.
//
// Days are keyed by LOCAL calendar date: a streak is about the user's day, not UTC.

import { useCallback, useState } from 'react'

const STORAGE_KEY = 'quran-coach.progress.v1'
const DEFAULT_GOAL_AYAT = 10

/** Sessions older than this on a surah are surfaced as "due for review". */
export const REVIEW_AFTER_DAYS = 7

export interface DayRecord {
  ayat: number
  words: number
  correct: number
  sessions: number
}

export interface SurahRecord {
  sessions: number
  ayat: number
  lastPct: number
  bestPct: number
  lastAt: number
  /** Recency-blended accuracy — how solid this surah is, 0–100. */
  strength: number
}

export interface Progress {
  version: 1
  days: Record<string, DayRecord>
  surahs: Record<string, SurahRecord>
  longestStreak: number
  totalAyat: number
  totalSessions: number
  goalAyat: number
}

export interface SessionResult {
  surah: number
  /** Ayat the reciter actually got through. */
  ayat: number
  words: number
  correct: number
}

export function emptyProgress(): Progress {
  return {
    version: 1,
    days: {},
    surahs: {},
    longestStreak: 0,
    totalAyat: 0,
    totalSessions: 0,
    goalAyat: DEFAULT_GOAL_AYAT,
  }
}

export function dayKey(t: number | Date): string {
  const d = t instanceof Date ? t : new Date(t)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function loadProgress(): Progress {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return emptyProgress()
    const parsed = JSON.parse(raw) as Partial<Progress>
    if (parsed?.version !== 1) return emptyProgress()
    return { ...emptyProgress(), ...parsed }
  } catch {
    // Private browsing, disabled storage, or corrupt JSON — progress is a nicety,
    // never a reason to break the session.
    return emptyProgress()
  }
}

export function saveProgress(p: Progress): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(p))
  } catch {
    /* ignore: quota or disabled storage */
  }
}

/**
 * Consecutive days ending today. Yesterday still counts so the streak doesn't
 * appear broken before today's first session — it's at risk, not lost.
 */
export function streakOf(days: Record<string, DayRecord>, now: number = Date.now()): number {
  const cursor = new Date(now)
  if (!days[dayKey(cursor)]) cursor.setDate(cursor.getDate() - 1)
  let streak = 0
  while (days[dayKey(cursor)]) {
    streak++
    cursor.setDate(cursor.getDate() - 1)
  }
  return streak
}

/** True once today has activity — i.e. the streak is banked, not merely alive. */
export function practicedToday(days: Record<string, DayRecord>, now: number = Date.now()): boolean {
  return !!days[dayKey(now)]
}

export function applySession(p: Progress, r: SessionResult, now: number = Date.now()): Progress {
  if (r.ayat <= 0 && r.words <= 0) return p // nothing recited; don't bank a day

  const key = dayKey(now)
  const prevDay = p.days[key] ?? { ayat: 0, words: 0, correct: 0, sessions: 0 }
  const days = {
    ...p.days,
    [key]: {
      ayat: prevDay.ayat + r.ayat,
      words: prevDay.words + r.words,
      correct: prevDay.correct + r.correct,
      sessions: prevDay.sessions + 1,
    },
  }

  const pct = r.words > 0 ? Math.round((r.correct / r.words) * 100) : 0
  const prevSurah = p.surahs[r.surah]
  const surahs = {
    ...p.surahs,
    [r.surah]: {
      sessions: (prevSurah?.sessions ?? 0) + 1,
      ayat: (prevSurah?.ayat ?? 0) + r.ayat,
      lastPct: pct,
      bestPct: Math.max(prevSurah?.bestPct ?? 0, pct),
      lastAt: now,
      // Weighted toward the latest attempt: recent recall is what memorization is.
      strength: prevSurah ? Math.round(prevSurah.strength * 0.6 + pct * 0.4) : pct,
    },
  }

  const streak = streakOf(days, now)
  return {
    ...p,
    days,
    surahs,
    longestStreak: Math.max(p.longestStreak, streak),
    totalAyat: p.totalAyat + r.ayat,
    totalSessions: p.totalSessions + 1,
  }
}

/** Most recent `n` days, oldest first — for the activity strip. */
export function recentDays(p: Progress, n = 7, now: number = Date.now()): Array<{ key: string; day: DayRecord | null }> {
  const out: Array<{ key: string; day: DayRecord | null }> = []
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now)
    d.setDate(d.getDate() - i)
    const key = dayKey(d)
    out.push({ key, day: p.days[key] ?? null })
  }
  return out
}

export function daysSince(at: number, now: number = Date.now()): number {
  const a = new Date(at)
  const b = new Date(now)
  a.setHours(0, 0, 0, 0)
  b.setHours(0, 0, 0, 0)
  return Math.round((b.getTime() - a.getTime()) / 86_400_000)
}

/** Surahs practised before, ordered by how badly they need revisiting. */
export function dueForReview(p: Progress, now: number = Date.now()): Array<{ surah: number; rec: SurahRecord; days: number }> {
  return Object.entries(p.surahs)
    .map(([surah, rec]) => ({ surah: Number(surah), rec, days: daysSince(rec.lastAt, now) }))
    .filter((x) => x.days >= REVIEW_AFTER_DAYS || x.rec.strength < 80)
    .sort((a, b) => b.days * (100 - b.rec.strength) - a.days * (100 - a.rec.strength))
}

export function useProgress() {
  const [progress, setProgress] = useState<Progress>(() => loadProgress())

  const record = useCallback((r: SessionResult) => {
    setProgress((p) => {
      const next = applySession(p, r)
      saveProgress(next)
      return next
    })
  }, [])

  const setGoal = useCallback((goalAyat: number) => {
    setProgress((p) => {
      const next = { ...p, goalAyat: Math.max(1, Math.round(goalAyat)) }
      saveProgress(next)
      return next
    })
  }, [])

  const reset = useCallback(() => {
    const next = emptyProgress()
    saveProgress(next)
    setProgress(next)
  }, [])

  const now = Date.now()
  return {
    progress,
    record,
    reset,
    setGoal,
    streak: streakOf(progress.days, now),
    practicedToday: practicedToday(progress.days, now),
    today: progress.days[dayKey(now)] ?? null,
  }
}
