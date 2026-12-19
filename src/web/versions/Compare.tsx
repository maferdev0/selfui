import { useEffect, useState } from 'react'
import { api } from '../api'
import { useLocale, useT } from '../i18n'
import { Button } from '../ui/Button'
import { ScaledFrame } from './NodeCard'
import { PageSelect, useVersionDetail } from './Panel'
import { ago, shortId, type Diff, type UseVersions } from './useVersions'

/**
 * Dos versiones lado a lado (la más vieja a la izquierda) con un mismo selector de página y la
 * lista de archivos agregados, quitados y cambiados de una a otra.
 */
export function Compare({ a, b, versions, onClose }: { a: string; b: string; versions: UseVersions; onClose: () => void }) {
  const t = useT()
  const [locale] = useLocale()
  // El árbol viene en orden de creación: la de índice menor es la más vieja (A).
  const index = (id: string) => versions.tree?.nodes.findIndex((n) => n.id === id) ?? 0
  const [older, newer] = index(a) <= index(b) ? [a, b] : [b, a]
  const left = useVersionDetail(older, null)
  const right = useVersionDetail(newer, null)
  const [diff, setDiff] = useState<Diff | null>(null)
  const [page, setPage] = useState('/')
  useEffect(() => {
    let live = true
    setDiff(null)
    api<Diff>(`/api/versions/diff?a=${encodeURIComponent(older)}&b=${encodeURIComponent(newer)}`)
      .then((d) => live && setDiff(d))
      .catch(() => live && setDiff({ added: [], removed: [], changed: [] }))
    return () => {
      live = false
    }
  }, [older, newer])
  const pages = [...new Set([...(left?.pages ?? []), ...(right?.pages ?? [])])].sort()
  const current = pages.includes(page) ? page : (pages[0] ?? '/')
  const side = (id: string, mark: 'A' | 'B', has: boolean) => {
    const node = versions.byId.get(id)
    return (
      <figure className="vcompare-side">
        <figcaption>
          <span className="vcompare-mark">{mark}</span>
          <span className="vcard-id">{shortId(id)}</span>
          <span className="vcompare-summary">{node?.summary}</span>
          {node ? <span className="meta">{ago(node.createdAt, locale)}</span> : null}
        </figcaption>
        <div className="vcompare-frame">
          {has ? <ScaledFrame key={`${id}${current}`} nodeId={id} page={current} title={t('versions.frame', { id: shortId(id) })} interactive /> : <p className="meta vcompare-missing">{t('versions.compare.noPage', { page: decodeURIComponent(current) })}</p>}
        </div>
      </figure>
    )
  }
  const list = (key: 'added' | 'removed' | 'changed', sign: string) => (
    <div className="vdiff-col">
      <h3 className="caps" id={`vdiff-${key}`}>
        {t(`versions.diff.${key}`)} <span className="meta">{diff ? diff[key].length : '…'}</span>
      </h3>
      <ul aria-labelledby={`vdiff-${key}`} className="vdiff-list" data-kind={key}>
        {(diff?.[key] ?? []).map((f) => (
          <li key={f}>
            <span aria-hidden="true">{sign}</span> {f}
          </li>
        ))}
      </ul>
    </div>
  )
  // Una página que una de las dos no tiene se avisa en su lado en vez de mostrar un 404.
  const hasPage = (d: typeof left) => !d || d.pages.length === 0 || d.pages.includes(current)
  return (
    <section className="vcompare" aria-label={t('versions.compare.region')}>
      <div className="vpanel-head">
        <h2 className="vpanel-kicker" tabIndex={-1}>
          {t('versions.compare.title', { a: shortId(older), b: shortId(newer) })}
        </h2>
        <span className="slug-spacer" />
        <PageSelect pages={pages} value={current} onChange={setPage} />
        <Button variant="quiet" size="sm" onClick={onClose}>
          {t('versions.close')}
        </Button>
      </div>
      <div className="vcompare-sides">
        {side(older, 'A', hasPage(left))}
        {side(newer, 'B', hasPage(right))}
      </div>
      <div className="vdiff">
        {list('added', '+')}
        {list('removed', '−')}
        {list('changed', '~')}
      </div>
    </section>
  )
}
