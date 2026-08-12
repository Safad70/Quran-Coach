import type { ReactNode } from 'react'
import type { Coaching } from '../lib/coach'

// Shared results scaffold for both session modes: header row, tally pill,
// per-ayah coaching cards, footnote. Living in one file means the two modes
// cannot drift apart visually — they used to maintain near-identical copies.

interface Props {
  title: string
  pill: string
  children: ReactNode
  footnote: string
}

export default function ResultsCard({ title, pill, children, footnote }: Props) {
  return (
    <section className="rounded-card border bg-surface p-5">
      <div className="mb-3 flex items-center justify-between">
        <p className="text-body font-medium">{title}</p>
        <span className="rounded-full bg-sunken px-2.5 py-1 text-meta text-ink-2">{pill}</span>
      </div>
      {children}
      <p className="mt-3 text-meta text-muted">{footnote}</p>
    </section>
  )
}

/** One ayah's coaching block: hedge, note, and tip bullets. */
export function CoachingTips({ ayah, coaching }: { ayah: number; coaching: Coaching }) {
  return (
    <div className="rounded-field bg-sunken p-3">
      <p className="mb-1 text-meta font-medium text-muted">Ayah {ayah}</p>
      {coaching.hedge && <p className="mb-1 text-meta text-missed">{coaching.hedge}</p>}
      {coaching.note && <p className="mb-1 text-meta text-muted">{coaching.note}</p>}
      <ul className="space-y-1">
        {coaching.tips.map((t, i) => (
          <li key={i} dir="auto" className="text-body text-ink">
            • {t}
          </li>
        ))}
      </ul>
    </div>
  )
}
