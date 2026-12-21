import type { ReactNode } from 'react'
import { useT } from '../i18n'
import { Check, Logo } from './icons'

/**
 * Página de entrada (instalar, acceso, puesta en marcha): barra superior con el logo y tres
 * columnas (pasos · columna principal · notas). Sin selector de tema ni idioma: siguen al navegador.
 */
export function Sheet({ gutter, notes, masthead, children }: { gutter?: ReactNode; notes?: ReactNode; masthead?: ReactNode; children: ReactNode }) {
  const t = useT()
  return (
    <div className="sheet">
      <header className="masthead">
        <span className="wordmark">
          <Logo size={24} />
          {t('app.name')}
        </span>
        <span className="slug-spacer" />
        {masthead}
      </header>
      <div className="desk">
        <div className="desk-gutter">{gutter}</div>
        <main className="desk-main" id="main">
          {children}
        </main>
        <aside className="desk-notes">{notes}</aside>
      </div>
    </div>
  )
}

export type StepId = 'access' | 'providers' | 'site'
const STEPS: StepId[] = ['access', 'providers', 'site']

/** Pasos de la instalación: hechos, en curso y por venir. */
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

/** Encabezado de pantalla: antetítulo, título y bajada. */
export function ScreenHead({ kicker, title, lead }: { kicker: string; title: string; lead?: ReactNode }) {
  return (
    <div className="grid gap-4">
      <p className="kicker">{kicker}</p>
      <h1 className="title">{title}</h1>
      {lead ? <p className="lead">{lead}</p> : null}
    </div>
  )
}

/** Sección con título dentro de una pantalla. */
export function Section({ title, id, children }: { title: string; id?: string; children: ReactNode }) {
  return (
    <section className="grid gap-4" aria-labelledby={id}>
      <div className="section-head">
        <h2 id={id}>{title}</h2>
      </div>
      {children}
    </section>
  )
}
