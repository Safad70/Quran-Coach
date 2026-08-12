import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'

// The one place that knows how session controls present at the top of the page.
//
// App renders a host element directly under the header and passes it down; the
// bar portals into it. That keeps the DOM order header → controls → everything
// else (so the mic is the first thing on the page and sticks under the header),
// while the controls' state and handlers stay owned by the session component
// that renders them.
//
// POSITIONING CONTRACT: the `position: sticky` and `top: var(--header-h)` live
// on the HOST div in App.tsx, not here. A sticky element can only travel within
// its parent's content box, and this section is the host's only child — sticky
// here would have zero slack and never engage. --header-h is the header's real
// height, published by App's ResizeObserver so title wrapping stays honest.

interface Props {
  host: HTMLElement | null
  children: ReactNode
}

export default function StickyControlBar({ host, children }: Props) {
  if (!host) return null
  return createPortal(
    <section className="border-b bg-page/95 px-4 py-3 backdrop-blur-xl">
      <div className="mx-auto max-w-2xl">{children}</div>
    </section>,
    host,
  )
}
