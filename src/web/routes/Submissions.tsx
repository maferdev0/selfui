import { useCallback, useEffect, useState } from 'react'
import { api, ApiError } from '../api'
import { useLocale, useT } from '../i18n'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { Stamp } from '../ui/Stamp'
import { WorkIndex, WorkProblem, WorkScreen } from '../ui/Work'

interface FormSummary {
  form: string
  total: number
  unread: number
  fields: string[]
}
interface Submission {
  id: number
  form: string
  data: Record<string, unknown>
  createdAt: number
  read: boolean
}
interface Page {
  items: Submission[]
  total: number
  unread: number
}

/** Lo que dejó el visitante, siempre como texto: ni HTML, ni Markdown, ni enlaces. */
function plain(v: unknown, yes: string, no: string): string {
  if (v === undefined || v === null || v === '') return '—'
  if (typeof v === 'boolean') return v ? yes : no
  return typeof v === 'string' ? v : JSON.stringify(v)
}

export const SUBMISSIONS_PAGE = 50

/**
 * Bandeja de los formularios del sitio: un libro de registro por formulario, 50 por página, lo nuevo
 * con sello. Los valores son de visitantes: se muestran como texto y nada más.
 */
export function Submissions() {
  const t = useT()
  const [locale] = useLocale()
  const [forms, setForms] = useState<FormSummary[] | null>(null)
  const [form, setForm] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [data, setData] = useState<Page | null>(null)
  const [removing, setRemoving] = useState<Submission | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  const fail = (e: unknown) => setProblem(e instanceof ApiError ? (e.code ?? `HTTP ${e.status}`) : 'offline')

  const loadForms = useCallback(async () => {
    try {
      setForms(await api<FormSummary[]>('/api/submissions/forms'))
    } catch (e) {
      fail(e)
    }
  }, [])
  useEffect(() => {
    void loadForms()
  }, [loadForms])

  const current = forms?.find((f) => f.form === form) ?? forms?.[0] ?? null
  const currentName = current?.form ?? null

  const loadPage = useCallback(async () => {
    if (!currentName) return setData(null)
    try {
      setData(await api<Page>(`/api/submissions?form=${encodeURIComponent(currentName)}&page=${page}`))
    } catch (e) {
      fail(e)
    }
  }, [currentName, page])
  useEffect(() => {
    void loadPage()
  }, [loadPage])

  const reload = async () => {
    await Promise.all([loadForms(), loadPage()])
  }

  const setRead = async (s: Submission, read: boolean) => {
    try {
      await api(`/api/submissions/${s.id}`, { method: 'PATCH', json: { read } })
      await reload()
    } catch (e) {
      fail(e)
    }
  }

  const remove = async (s: Submission) => {
    try {
      await api(`/api/submissions/${s.id}`, { method: 'DELETE' })
      // Si era la última de la página, una página atrás.
      if (data && data.items.length === 1 && page > 1) setPage(page - 1)
      await reload()
    } catch (e) {
      fail(e)
    }
  }

  // Columnas: las de la definición publicada; si no hay, las que aparecen en la página.
  const columns = current && current.fields.length > 0 ? current.fields : [...new Set((data?.items ?? []).flatMap((s) => Object.keys(s.data)))]
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / SUBMISSIONS_PAGE))
  const yes = t('content.yes')
  const no = t('content.no')

  return (
    <WorkScreen
      title={t('nav.submissions')}
      meta={forms ? t('submissions.meta', { n: forms.reduce((a, f) => a + f.total, 0), unread: forms.reduce((a, f) => a + f.unread, 0) }) : null}
      index={
        forms && forms.length > 0 ? (
          <WorkIndex
            label={t('submissions.forms')}
            items={forms.map((f) => ({
              key: f.form,
              title: f.form,
              meta: t('submissions.count', { n: f.total }),
              mark: f.unread > 0 ? <Stamp tone="draft">{t('submissions.unreadCount', { n: f.unread })}</Stamp> : null,
            }))}
            current={currentName}
            onSelect={(k) => {
              setForm(k)
              setPage(1)
            }}
          />
        ) : null
      }
    >
      {problem ? <WorkProblem code={problem} onDismiss={() => setProblem(null)} /> : null}
      {forms === null ? (
        <p className="meta" role="status">
          {t('app.loading')}
        </p>
      ) : !current ? (
        <div className="work-empty">
          <p className="lead">{t('submissions.empty')}</p>
          <p className="meta">{t('submissions.empty.hint')}</p>
        </div>
      ) : (
        <section className="grid gap-4" aria-labelledby="submissions-title">
          <div className="work-head">
            <div>
              <p className="kicker">{t('submissions.kicker')}</p>
              <h2 id="submissions-title" className="work-title mono-title">
                {current.form}
              </h2>
            </div>
          </div>
          <p className="meta">{t('submissions.untrusted')}</p>
          <div className="table-scroll">
            <table className="table ledger ledger-stack" role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th scope="col" role="columnheader">{t('submissions.col.date')}</th>
                  <th scope="col" role="columnheader">{t('submissions.col.state')}</th>
                  {columns.map((c) => (
                    <th key={c} scope="col" role="columnheader">
                      {c}
                    </th>
                  ))}
                  <th scope="col" role="columnheader">
                    <span className="sr-only">{t('content.col.actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {(data?.items ?? []).length === 0 ? (
                  <tr role="row">
                    <td role="cell" colSpan={columns.length + 3} className="ledger-empty">
                      {t('submissions.none')}
                    </td>
                  </tr>
                ) : null}
                {(data?.items ?? []).map((s) => (
                  <tr role="row" key={s.id} data-read={s.read ? 'yes' : 'no'}>
                    <th scope="row" role="rowheader" className="mono" data-label={t('submissions.col.date')}>
                      {new Date(s.createdAt).toLocaleString(locale)}
                    </th>
                    <td role="cell" data-label={t('submissions.col.state')}>{s.read ? <Stamp tone="muted">{t('submissions.read')}</Stamp> : <Stamp tone="draft">{t('submissions.new')}</Stamp>}</td>
                    {columns.map((c) => (
                      <td role="cell" key={c} className="ledger-text" data-label={c}>
                        {plain(s.data[c], yes, no)}
                      </td>
                    ))}
                    <td role="cell" className="ledger-actions">
                      <span className="inline-flex gap-4">
                        <Button variant="quiet" onClick={() => void setRead(s, !s.read)}>
                          {s.read ? t('submissions.markUnread') : t('submissions.markRead')}
                        </Button>
                        <Button variant="quiet" onClick={() => setRemoving(s)}>
                          {t('content.delete')}
                        </Button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pages > 1 ? (
            <nav className="pager" aria-label={t('submissions.pages')}>
              <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                {t('submissions.prev')}
              </Button>
              <span className="meta">{t('submissions.page', { n: page, of: pages })}</span>
              <Button variant="secondary" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                {t('submissions.next')}
              </Button>
            </nav>
          ) : null}
        </section>
      )}
      <Dialog
        open={removing !== null}
        title={t('submissions.delete.title')}
        closeLabel={t('dialog.close')}
        onClose={() => setRemoving(null)}
        actions={
          <>
            <Button variant="secondary" onClick={() => setRemoving(null)}>
              {t('versions.cancel')}
            </Button>
            <Button
              onClick={async () => {
                const s = removing
                setRemoving(null)
                if (s) await remove(s)
              }}
            >
              {t('submissions.delete.confirm')}
            </Button>
          </>
        }
      >
        <p>{t('submissions.delete.lead', { date: removing ? new Date(removing.createdAt).toLocaleString(locale) : '' })}</p>
        <p className="meta mt-3">{t('submissions.delete.permanent')}</p>
      </Dialog>
    </WorkScreen>
  )
}
