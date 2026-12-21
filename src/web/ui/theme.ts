import { useCallback, useEffect, useState } from 'react'

/** `auto` sigue a `prefers-color-scheme`; `light`/`dark` los elige la persona y se guardan. */
export type ThemeChoice = 'auto' | 'light' | 'dark'
const STORAGE_KEY = 'selfui.theme'

function read(): ThemeChoice {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    return v === 'light' || v === 'dark' ? v : 'auto'
  } catch {
    return 'auto'
  }
}

/** Aplica el tema guardado antes del primer render (sin script en línea: la CSP no lo permite). */
export function applyStoredTheme(): void {
  apply(read())
}

/** Aplica un tema sin guardarlo (antes de entrar se sigue al sistema: `auto`). */
export function apply(choice: ThemeChoice): void {
  const root = document.documentElement
  if (choice === 'auto') delete root.dataset.theme
  else root.dataset.theme = choice
}

export function useTheme(): [ThemeChoice, (c: ThemeChoice) => void] {
  const [choice, setChoice] = useState<ThemeChoice>(read)
  useEffect(() => apply(choice), [choice])
  const set = useCallback((c: ThemeChoice) => {
    setChoice(c)
    try {
      if (c === 'auto') localStorage.removeItem(STORAGE_KEY)
      else localStorage.setItem(STORAGE_KEY, c)
    } catch {
      // Sin almacenamiento: vale para esta pestaña.
    }
  }, [])
  return [choice, set]
}
