import { useEffect, useRef, type RefObject } from 'react'

// Live input level around the mic button.
//
// Driven straight from the recorder's level ref via requestAnimationFrame,
// writing to the DOM node's style — deliberately outside React. Routing 60 fps
// of audio level through state would re-render the whole verse list.

interface Props {
  levelRef: RefObject<number>
  active: boolean
}

export default function MicMeter({ levelRef, active }: Props) {
  const ringRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (!active) {
      if (ringRef.current) ringRef.current.style.transform = 'scale(1)'
      return
    }
    let raf = 0
    const tick = () => {
      const el = ringRef.current
      if (el) {
        const level = Math.min(1, Math.max(0, levelRef.current))
        el.style.transform = `scale(${(1 + level * 0.7).toFixed(3)})`
        el.style.opacity = String(0.25 + level * 0.5)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [active, levelRef])

  return (
    <span aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center">
      <span
        ref={ringRef}
        className="h-full w-full rounded-full bg-emerald-400/40 transition-none"
        style={{ transform: 'scale(1)', opacity: 0.25 }}
      />
    </span>
  )
}
