import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useT } from '../i18n'
import { Button } from '../ui/Button'
import { TextField } from '../ui/Field'
import { Stamp } from '../ui/Stamp'
import { PREVIEW_FRAME, usePreviewToken } from './PreviewPane'
import type { Proposal } from './types'
import type { ProposalRound } from './useChat'

/** Ancho al que se dibuja cada propuesta antes de reducirla a miniatura. */
const THUMB_WIDTH = 1280
const THUMB_HEIGHT = 800

/** La propuesta en su iframe propio, reducida a escala para caber en el cuadro. */
function ProposalFrame({ proposal, large }: { proposal: Proposal; large: boolean }) {
  const t = useT()
  const token = usePreviewToken('proposal', proposal.id)
  const box = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.3)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setScale(el.clientWidth / THUMB_WIDTH))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return (
    <div ref={box} className="thumb" data-large={large || undefined}>
      {token ? (
        <iframe
          src={`/proposal/${token}/${encodeURIComponent(proposal.id)}/`}
          title={t('proposals.frame', { title: proposal.title })}
          tabIndex={large ? 0 : -1}
          style={{ width: THUMB_WIDTH, height: large ? undefined : THUMB_HEIGHT, transform: large ? undefined : `scale(${scale})` }}
          {...PREVIEW_FRAME}
        />
      ) : null}
    </div>
  )
}

function ProposalItem({ proposal, running, onUse, onDiscard, onEnlarge, large }: { proposal: Proposal; running: boolean; onUse: () => void; onDiscard: () => void; onEnlarge: () => void; large: boolean }) {
  const t = useT()
  const titleId = useId()
  const usable = proposal.errors.length === 0
  return (
    <article className="proposal" aria-labelledby={titleId} data-used={proposal.used || undefined}>
      <ProposalFrame proposal={proposal} large={large} />
      <div className="proposal-head">
        <h3 id={titleId} className="proposal-title">
          {proposal.title}
        </h3>
        {proposal.used ? <Stamp tone="ok">{t('proposals.used')}</Stamp> : null}
        {!usable ? <Stamp tone="error">{t('chat.status.error')}</Stamp> : null}
      </div>
      <p className="proposal-why">{proposal.rationale}</p>
      <dl className="axes">
        {(['typography', 'structure', 'color', 'tone'] as const).map((k) => (
          <div key={k}>
            <dt>{t(`proposals.axis.${k}`)}</dt>
            <dd>{proposal.axes[k]}</dd>
          </div>
        ))}
      </dl>
      {!usable ? (
        <div className="notice" data-tone="error">
          <span className="notice-mark">{t('chat.status.error')}</span>
          <div>
            <p>{t('proposals.errors')}</p>
            <ul className="msg-node-errors">
              {proposal.errors.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
      <div className="proposal-actions">
        <Button size="sm" onClick={onUse} disabled={!usable || running}>
          {t('proposals.use')}
        </Button>
        <Button size="sm" variant="secondary" onClick={onEnlarge}>
          {large ? t('proposals.back') : t('proposals.enlarge')}
        </Button>
        {!proposal.used ? (
          <Button variant="quiet" onClick={onDiscard} disabled={running}>
            {t('proposals.discard')}
          </Button>
        ) : null}
      </div>
    </article>
  )
}

export interface ProposalGalleryProps {
  rounds: ProposalRound[]
  running: boolean
  onUse: (id: string) => void
  onMore: (note?: string) => Promise<boolean>
  onDiscard: (id: string) => void
}

/**
 * Hoja de contactos: cada propuesta en un cuadro con su miniatura real, la razón y los ejes en
 * que difiere; por rondas, la más nueva arriba. "Generar más" suma sin quitar las anteriores.
 */
export function ProposalGallery({ rounds, running, onUse, onMore, onDiscard }: ProposalGalleryProps) {
  const t = useT()
  const headingId = useId()
  const [note, setNote] = useState('')
  const [enlarged, setEnlarged] = useState<string | null>(null)
  const total = rounds.reduce((n, r) => n + r.proposals.length, 0)
  const ordered = [...rounds].sort((a, b) => b.round - a.round)

  const more = async (e: FormEvent) => {
    e.preventDefault()
    if (await onMore(note.trim() || undefined)) setNote('')
  }

  return (
    <section className="gallery" aria-labelledby={headingId}>
      <div className="pane-sheet-head">
        <p className="kicker">02 — {t('proposals.kicker')}</p>
        <h2 id={headingId} className="pane-title">
          {t('proposals.region')}
        </h2>
        <p className="lead">{total === 0 ? t('proposals.empty') : t('proposals.lead')}</p>
      </div>
      {ordered.map((r) => {
        const list = enlarged ? r.proposals.filter((p) => p.id === enlarged) : r.proposals
        if (list.length === 0) return null
        return (
          <div key={r.round} className="gallery-round">
            <p className="gallery-round-label">{t('proposals.round', { n: r.round })}</p>
            <div className="contact-sheet" data-single={enlarged ? true : undefined}>
              {list.map((p) => (
                <ProposalItem
                  key={p.id}
                  proposal={p}
                  running={running}
                  large={enlarged === p.id}
                  onUse={() => onUse(p.id)}
                  onDiscard={() => onDiscard(p.id)}
                  onEnlarge={() => setEnlarged((cur) => (cur === p.id ? null : p.id))}
                />
              ))}
            </div>
          </div>
        )
      })}
      <form className="gallery-more" onSubmit={(e) => void more(e)}>
        <TextField label={t('proposals.note')} hint={t('proposals.note.hint')} value={note} onChange={(e) => setNote(e.target.value)} maxLength={4000} />
        <div>
          <Button type="submit" variant="secondary" busy={running}>
            {t('proposals.more')}
          </Button>
        </div>
      </form>
    </section>
  )
}
