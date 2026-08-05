// Inline SVG glyphs, stroked with currentColor.
//
// Deliberately not emoji: 🔥 and ✅ render in the OS colour-emoji font, ignore
// every theme token, and can't be recoloured for dark mode or contrast. They also
// vary wildly between platforms, which is the opposite of a considered UI.

interface IconProps {
  className?: string
}

const base = (className?: string) => ({
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  className: className ?? 'size-5',
  'aria-hidden': true,
  focusable: false as const,
})

export const MicIcon = ({ className }: IconProps) => (
  <svg {...base(className)}>
    <rect x="9" y="2.5" width="6" height="11" rx="3" />
    <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" />
  </svg>
)

export const StopIcon = ({ className }: IconProps) => (
  <svg {...base(className)} fill="currentColor" stroke="none">
    <rect x="6.5" y="6.5" width="11" height="11" rx="2.5" />
  </svg>
)

export const PlayIcon = ({ className }: IconProps) => (
  <svg {...base(className)} fill="currentColor" stroke="none">
    <path d="M8 5.2a1 1 0 0 1 1.5-.87l9 6.8a1 1 0 0 1 0 1.74l-9 6.8A1 1 0 0 1 8 18.8z" />
  </svg>
)

export const PauseIcon = ({ className }: IconProps) => (
  <svg {...base(className)} fill="currentColor" stroke="none">
    <rect x="7" y="5.5" width="3.5" height="13" rx="1.4" />
    <rect x="13.5" y="5.5" width="3.5" height="13" rx="1.4" />
  </svg>
)

export const FlameIcon = ({ className }: IconProps) => (
  <svg {...base(className)}>
    <path d="M12 2.8s5.2 4 5.2 8.7a5.2 5.2 0 0 1-10.4 0c0-1.6.7-3 1.6-4.2.3 1 1 1.9 1.9 2.2.5-2.9 1.7-5.3 1.7-6.7Z" />
  </svg>
)

export const CheckIcon = ({ className }: IconProps) => (
  <svg {...base(className)}>
    <path d="m4.5 12.5 5 5 10-11" />
  </svg>
)

export const NextIcon = ({ className }: IconProps) => (
  <svg {...base(className)}>
    <path d="m9 5 7 7-7 7" />
  </svg>
)

export const RotateIcon = ({ className }: IconProps) => (
  <svg {...base(className)}>
    <path d="M3.5 12a8.5 8.5 0 1 1 2.9 6.4" />
    <path d="M3 5.5V12h6.5" />
  </svg>
)
