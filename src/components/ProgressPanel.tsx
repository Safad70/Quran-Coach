import { dayKey, daysSince, dueForReview, recentDays, type DayRecord, type Progress } from '../lib/progress'
import type { Chapter } from '../lib/quran'
import { FlameIcon } from './Icons'

// Streak, today's goal, a week of activity, and what's slipping.
// All of it comes from localStorage — nothing leaves the device.

interface Props {
  progress: Progress
  streak: number
  today: DayRecord | null
  chapters: Chapter[]
  onPickSurah: (surah: number) => void
}

const DAY_INITIALS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

export default function ProgressPanel({ progress, streak, today, chapters, onPickSurah }: Props) {
  const now = Date.now()
  const week = recentDays(progress, 7, now)
  const goal = progress.goalAyat
  const doneToday = today?.ayat ?? 0
  const pctOfGoal = Math.min(100, Math.round((doneToday / goal) * 100))
  const accuracyToday = today && today.words > 0 ? Math.round((today.correct / today.words) * 100) : null
  const due = dueForReview(progress, now).slice(0, 3)
  const nameOf = (id: number) => chapters.find((c) => c.id === id)?.name_simple ?? `Surah ${id}`

  const nothingYet = progress.totalSessions === 0

  return (
    <section className="rounded-card border bg-surface p-5">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-body font-medium text-muted">Your practice</h2>
        <span className="flex items-center gap-1.5 rounded-full bg-missed-wash px-2.5 py-1 text-meta font-medium text-missed">
          <FlameIcon className="size-3.5" />
          {streak === 0 ? 'No streak yet' : `${streak} day${streak === 1 ? '' : 's'}`}
        </span>
      </div>

      {nothingYet ? (
        <p className="text-body text-muted">
          Recite a surah and your streak, daily goal and per-surah strength will start building here — stored only on
          this device.
        </p>
      ) : (
        <>
          <div className="mb-1 flex items-baseline justify-between text-meta text-muted">
            <span>
              Today: <b className="text-ink">{doneToday}</b> / {goal} ayat
            </span>
            {accuracyToday != null && <span>{accuracyToday}% accurate</span>}
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-sunken">
            <div
              className="h-full rounded-full bg-accent transition-all"
              style={{ width: `${pctOfGoal}%` }}
              role="progressbar"
              aria-valuenow={doneToday}
              aria-valuemin={0}
              aria-valuemax={goal}
            />
          </div>

          <div className="mt-4 flex gap-1.5">
            {week.map(({ key, day }) => {
              const d = new Date(key + 'T00:00:00')
              const isToday = key === dayKey(now)
              return (
                <div key={key} className="flex flex-1 flex-col items-center gap-1">
                  <div
                    title={day ? `${day.ayat} ayat · ${day.sessions} session${day.sessions === 1 ? '' : 's'}` : 'No practice'}
                    className={`h-8 w-full rounded ${
                      day ? 'bg-accent' : 'bg-sunken'
                    } ${isToday ? 'ring-2 ring-accent ring-offset-1' : ''}`}
                  />
                  <span className="text-micro text-muted">{DAY_INITIALS[d.getDay()]}</span>
                </div>
              )
            })}
          </div>

          <div className="mt-4 grid grid-cols-3 gap-2 text-center">
            {[
              ['Ayat', progress.totalAyat],
              ['Sessions', progress.totalSessions],
              ['Best streak', progress.longestStreak],
            ].map(([label, value]) => (
              <div key={label as string} className="rounded-field bg-sunken px-2 py-2">
                <p className="text-base font-semibold text-ink">{value}</p>
                <p className="text-micro text-muted">{label}</p>
              </div>
            ))}
          </div>

          {due.length > 0 && (
            <div className="mt-4">
              <p className="mb-1.5 text-meta font-medium text-muted">Worth revisiting</p>
              <ul className="space-y-1">
                {due.map(({ surah, rec, days }) => (
                  <li key={surah}>
                    <button
                      onClick={() => onPickSurah(surah)}
                      className="flex w-full items-center justify-between rounded-field bg-sunken px-3 py-2 text-left text-body hover:bg-accent-quiet"
                    >
                      <span className="text-ink">{nameOf(surah)}</span>
                      <span className="text-meta text-muted">
                        {rec.strength}% ·{' '}
                        {days === 0 ? 'today' : days === 1 ? 'yesterday' : `${daysSince(rec.lastAt, now)} days ago`}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  )
}
