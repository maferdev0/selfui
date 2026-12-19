import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { es, type MessageKey } from './es'
import { en } from './en'

export type Locale = 'es' | 'en'
export type { MessageKey }
export type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string

const DICTIONARIES: Record<Locale, Record<MessageKey, string>> = { es, en }
const STORAGE_KEY = 'selfui.locale'

function stored(): Locale | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    return v === 'es' || v === 'en' ? v : null
  } catch {
    return null
  }
}

interface I18n {
  locale: Locale
  /** Elegido por la persona: se guarda en este navegador. */
  setLocale: (l: Locale) => void
  t: Translate
}

const Ctx = createContext<I18n | null>(null)

/**
 * Idioma de la consola: el elegido en este navegador; si no hay, `fallback` (el `locale` de los
 * ajustes, que llega con `/api/auth/state`).
 */
export function I18nProvider({ fallback, children }: { fallback: Locale; children: ReactNode }) {
  const [chosen, setChosen] = useState<Locale | null>(stored)
  const locale = chosen ?? fallback
  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])
  const setLocale = useCallback((l: Locale) => {
    setChosen(l)
    try {
      localStorage.setItem(STORAGE_KEY, l)
    } catch {
      // Sin almacenamiento: vale para esta pestaña.
    }
  }, [])
  const t = useCallback<Translate>(
    (key, vars) => {
      const text = DICTIONARIES[locale][key]
      return vars ? text.replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m)) : text
    },
    [locale],
  )
  const value = useMemo(() => ({ locale, setLocale, t }), [locale, setLocale, t])
  return createElement(Ctx.Provider, { value }, children)
}

function useI18n(): I18n {
  const v = useContext(Ctx)
  if (!v) throw new Error('useT fuera de I18nProvider')
  return v
}

export const useT = (): Translate => useI18n().t
export const useLocale = (): [Locale, (l: Locale) => void] => {
  const { locale, setLocale } = useI18n()
  return [locale, setLocale]
}
