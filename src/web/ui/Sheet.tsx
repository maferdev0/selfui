import type { ReactNode } from 'react'
import { useLocale, useT, type Locale } from '../i18n'
import { Choice } from './Field'
import { Check, RegMark } from './icons'
import { useTheme, type ThemeChoice } from './theme'

/**
 * La hoja de la consola: cabecera con la marca, mesa de tres columnas (índice · columna principal
 * con marcas de corte · notas al margen) y pie de imprenta con tema e idioma.
 */
export function Sheet({ gutter, notes, masthead, children }: { gutter?: ReactNode; notes?: ReactNode; masthead?: ReactNode; children: ReactNode }) {
  const t = useT()
  return (
    <div className="sheet">
      <header className="masthead">
        <span className="wordmark">
          <RegMark />
          {t('app.name')}
        </span>
        <span className="masthead-meta">
          {t('app.console')} · {location.host}
        </span>
        <span className="slug-spacer" />
        {masthead}
      </header>
      <div className="desk">
        <div className="desk-gutter">{gutter}</div>
        <main className="desk-main" id="main">
          <span className="cropmark" data-corner="tl" />
          <span className="cropmark" data-corner="tr" />
          <span className="cropmark" data-corner="bl" />
          <span className="cropmark" data-corner="br" />
          {children}
        </main>
        <aside className="desk-notes">{notes}</aside>
      </div>
      <Slug />
    </div>
  )
}

export function Slug() {
  const t = useT()
  const [theme, setTheme] = useTheme()
  const [locale, setLocale] = useLocale()
  const today = new Date().toISOString().slice(0, 10)
  return (
    <footer className="slug">
      <span>selfui 0.1</span>
      <span>{today}</span>
      <span className="slug-spacer" />
      <Choice<ThemeChoice>
        legend={t('slug.theme')}
        legendHidden
        name="theme"
        size="sm"
        value={theme}
        onChange={setTheme}
        options={[
          { value: 'auto', label: t('slug.theme.auto') },
          { value: 'light', label: t('slug.theme.light') },
          { value: 'dark', label: t('slug.theme.dark') },
        ]}
      />
      <Choice<Locale>
        legend={t('slug.language')}
        legendHidden
        name="locale"
        size="sm"
        value={locale}
        onChange={setLocale}
        options={[
          { value: 'es', label: 'ES' },
          { value: 'en', label: 'EN' },
        ]}
      />
    </footer>
  )
}

export type StepId = 'access' | 'providers' | 'site'
const STEPS: StepId[] = ['access', 'providers', 'site']

/** Índice del trabajo de instalación: hechos, en curso y por venir. */
export function Steps({ current }: { current: StepId[] }) {
  const t = useT()
  const firstCurrent = Math.min(...current.map((c) => STEPS.indexOf(c)))
  return (
    <nav aria-label={t('steps.label')}>
    <ol className="steps">
      {STEPS.map((id, i) => {
        const state = current.includes(id) ? 'current' : i < firstCurrent ? 'done' : 'todo'
        return (
          <li key={id} className="step" data-state={state} aria-current={state === 'current' ? 'step' : undefined}>
            <span className="n">{String(i + 1).padStart(2, '0')}</span>
            <span>{t(`steps.${id}`)}</span>
            {state === 'done' ? (
              <span title={t('steps.done')}>
                <Check />
                <span className="sr-only">{t('steps.done')}</span>
              </span>
            ) : null}
          </li>
        )
      })}
    </ol>
    </nav>
  )
}

/** Encabezado de pantalla: antetítulo en mono con filete, título y bajada. */
export function ScreenHead({ kicker, title, lead }: { kicker: string; title: string; lead?: ReactNode }) {
  return (
    <div className="grid gap-4">
      <p className="kicker">{kicker}</p>
      <h1 className="title">{title}</h1>
      {lead ? <p className="lead">{lead}</p> : null}
    </div>
  )
}

/** Sección numerada dentro de una pantalla. */
export function Section({ num, title, id, children }: { num: string; title: string; id?: string; children: ReactNode }) {
  return (
    <section className="grid gap-4" aria-labelledby={id}>
      <div className="section-head">
        <span className="num">{num}</span>
        <h2 id={id}>{title}</h2>
      </div>
      {children}
    </section>
  )
}
