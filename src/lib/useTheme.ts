import { useCallback, useEffect, useState } from 'react'

// Theme preference, persisted, honouring "System" honestly.
//
// The work is done by a `.light` / `.dark` class on <html>; with neither class
// the OS preference decides (see the @custom-variant in index.css). So switching
// theme is a single className write — no context, no re-render, and no
// matchMedia listener to keep in sync.

export type ThemeChoice = 'system' | 'light' | 'dark'

const STORAGE_KEY = 'quran-coach.theme'

function apply(choice: ThemeChoice) {
  const root = document.documentElement
  root.classList.toggle('dark', choice === 'dark')
  root.classList.toggle('light', choice === 'light')
}

function stored(): ThemeChoice {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    return v === 'light' || v === 'dark' ? v : 'system'
  } catch {
    return 'system'
  }
}

export function useTheme() {
  const [theme, setThemeState] = useState<ThemeChoice>(stored)

  useEffect(() => {
    apply(theme)
  }, [theme])

  const setTheme = useCallback((next: ThemeChoice) => {
    setThemeState(next)
    try {
      if (next === 'system') localStorage.removeItem(STORAGE_KEY)
      else localStorage.setItem(STORAGE_KEY, next)
    } catch {
      /* private browsing — the choice still applies for this session */
    }
  }, [])

  return { theme, setTheme }
}
