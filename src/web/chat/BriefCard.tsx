import { useId, type ReactNode } from 'react'
import { useT } from '../i18n'
import { Button } from '../ui/Button'
import { Stamp } from '../ui/Stamp'
import type { Brief, Stage } from './types'

function BriefFields({ brief }: { brief: Brief | null }) {
  const t = useT()
  const empty = <span className="brief-empty">{t('brief.sheet.empty')}</span>
  const rows: [string, ReactNode][] = [
    [t('brief.audience'), brief?.audience ?? empty],
    [t('brief.goal'), brief?.goal ?? empty],
    [t('brief.tone'), brief?.tone ?? empty],
    [
      t('brief.references'),
      brief ? (
        brief.references.length > 0 ? (
          <ul className="brief-refs">
            {brief.references.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        ) : (
          '—'
        )
      ) : (
        empty
      ),
    ],
  ]
  if (brief?.notes) rows.push([t('brief.notes'), brief.notes])
  return (
    <dl className="brief-fields">
      {rows.map(([label, value]) => (
        <div key={label} className="brief-row">
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * El brief que el asistente guardó, esperando respuesta: "Está bien" lo confirma (y sigue la
 * conversación); "Corregir" vuelve al compositor para decir qué cambiar.
 */
export function BriefCard({ brief, busy, onConfirm, onCorrect }: { brief: Brief; busy: boolean; onConfirm: () => void; onCorrect: () => void }) {
  const t = useT()
  const titleId = useId()
  return (
    <section className="brief-card" aria-labelledby={titleId}>
      <span className="cropmark" data-corner="tl" />
      <span className="cropmark" data-corner="tr" />
      <span className="cropmark" data-corner="bl" />
      <span className="cropmark" data-corner="br" />
      <div className="brief-card-head">
        <h2 id={titleId} className="kicker">
          {t('brief.region')}
        </h2>
        <Stamp tone="draft">{t('brief.sheet.pending')}</Stamp>
      </div>
      <BriefFields brief={brief} />
      <p className="brief-lead">{t('brief.lead')}</p>
      <div className="flex flex-wrap gap-3">
        <Button onClick={onConfirm} busy={busy}>
          {t('brief.ok')}
        </Button>
        <Button variant="secondary" onClick={onCorrect} disabled={busy}>
          {t('brief.fix')}
        </Button>
      </div>
    </section>
  )
}

/** Panel derecho en la etapa del brief: la ficha que se va llenando y las tres etapas. */
export function BriefSheet({ brief, confirmed, stage }: { brief: Brief | null; confirmed: boolean; stage: Stage }) {
  const t = useT()
  return (
    <div className="pane-sheet">
      <p className="kicker">01 — {t('brief.kicker')}</p>
      <h2 className="pane-title">{t('brief.sheet.title')}</h2>
      <p className="lead">{t('brief.sheet.lead')}</p>
      <div className="flex items-center gap-3">
        {brief ? <Stamp tone={confirmed ? 'ok' : 'draft'}>{confirmed ? t('brief.sheet.confirmed') : t('brief.sheet.pending')}</Stamp> : null}
      </div>
      <BriefFields brief={brief} />
      <StageIndex stage={stage} />
    </div>
  )
}

const STAGES: Stage[] = ['brief', 'proposals', 'build']

/** Índice de etapas: hechas, en curso y por venir (como el de la instalación). */
export function StageIndex({ stage, compact = false }: { stage: Stage; compact?: boolean }) {
  const t = useT()
  const current = STAGES.indexOf(stage)
  return (
    <ol className={compact ? 'stage-index stage-index-compact' : 'stage-index'} aria-label={t('chat.stage.label')}>
      {STAGES.map((s, i) => (
        <li key={s} data-state={i === current ? 'current' : i < current ? 'done' : 'todo'} aria-current={i === current ? 'step' : undefined}>
          <span className="n">{String(i + 1).padStart(2, '0')}</span>
          <span>{t(`chat.stage.${s}`)}</span>
        </li>
      ))}
    </ol>
  )
}
