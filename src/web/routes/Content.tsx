import { Fragment, useCallback, useEffect, useId, useState, type FormEvent } from 'react'
import { api, ApiError } from '../api'
import { useT, type MessageKey } from '../i18n'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { TextField } from '../ui/Field'
import { Notice } from '../ui/Notice'
import { shortId, type UseVersions } from '../versions/useVersions'
import { WorkIndex, WorkProblem, WorkScreen } from '../ui/Work'

type FieldType = 'text' | 'richtext' | 'number' | 'date' | 'image' | 'url' | 'boolean'
interface FieldDef {
  name: string
  type: FieldType
  required?: boolean
}
type Entry = Record<string, unknown> & { id: string }
interface CollectionView {
  name: string
  label: string
  fields: FieldDef[]
  entries: Entry[]
}
interface ContentView {
  draftId: string | null
  collections: CollectionView[]
  warnings: string[]
}

/** Qué hacer con un 409 de los límites del árbol: abrir el diálogo de ramas (con reintento) o ir a Ajustes. */
export interface ContentLimits {
  onBranchLimit: (retry: () => Promise<void>) => void
  onOpenHistorySettings: () => void
}

/** Columnas de la tabla además del id: los primeros campos del esquema. */
const TABLE_FIELDS = 3

/** Un valor del árbol como texto plano para la tabla (nunca HTML). */
function cellText(v: unknown, yes: string, no: string): string {
  if (v === null || v === undefined || v === '') return '—'
  if (typeof v === 'boolean') return v ? yes : no
  const s = typeof v === 'string' ? v : JSON.stringify(v)
  return s.length > 80 ? `${s.slice(0, 80)}…` : s
}

/**
 * Colecciones del borrador como libros de registro: una tabla por colección, cada entrada editable
 * en una fila que se abre debajo. Guardar, agregar o borrar confirma una versión nueva (deshacer la
 * revierte); con un turno en curso no se puede.
 */
export function Content({ versions, running, onSaved, limits }: { versions: UseVersions; running: boolean; onSaved: () => Promise<void>; limits: ContentLimits }) {
  const t = useT()
  const [view, setView] = useState<ContentView | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null) // id de la entrada, o '' para una nueva
  const [removing, setRemoving] = useState<Entry | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const draftId = versions.tree?.draftId ?? null

  const load = useCallback(async () => {
    try {
      setView(await api<ContentView>('/api/content'))
    } catch {
      setProblem('offline')
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load, draftId])

  const collection = view?.collections.find((c) => c.name === selected) ?? view?.collections[0] ?? null

  /**
   * Manda un cambio y lo resuelve: devuelve los errores por campo (422) o null si quedó guardado
   * (o si falló de otra forma, con el aviso a la vista).
   */
  const submit = useCallback(
    async (send: () => Promise<unknown>): Promise<Record<string, string> | null> => {
      setProblem(null)
      try {
        await send()
        setEditing(null)
        await onSaved()
        await load()
        return null
      } catch (e) {
        if (e instanceof ApiError && e.status === 422) return ((e.body as { fields?: Record<string, string> }).fields ?? {}) as Record<string, string>
        if (e instanceof ApiError && e.code === 'exists') return { id: 'exists' }
        const code = e instanceof ApiError ? (e.code ?? `HTTP ${e.status}`) : 'offline'
        setProblem(code)
        if (code === 'branch_limit') {
          limits.onBranchLimit(async () => {
            await submit(send)
          })
        }
        if (code === 'draft_moved') await load()
        return null
      }
    },
    [limits, load, onSaved],
  )

  const enc = encodeURIComponent
  return (
    <WorkScreen
      title={t('nav.content')}
      meta={
        view
          ? `${view.draftId ? t('content.meta.draft', { id: shortId(view.draftId) }) : t('content.meta.noDraft')} · ${t(view.collections.length === 1 ? 'content.meta.one' : 'content.meta.other', { n: view.collections.length })}`
          : null
      }
      index={
        view && view.collections.length > 0 ? (
          <WorkIndex
            label={t('content.collections')}
            items={view.collections.map((c) => ({ key: c.name, title: c.label || c.name, meta: `${c.name} · ${c.entries.length}` }))}
            current={collection?.name ?? null}
            onSelect={(k) => {
              setSelected(k)
              setEditing(null)
            }}
          />
        ) : null
      }
    >
      {problem ? <WorkProblem code={problem} onDismiss={() => setProblem(null)} onOpenHistorySettings={limits.onOpenHistorySettings} /> : null}
      {running ? (
        <Notice mark={t('content.busy.mark')}>
          <p>{t('content.busy')}</p>
        </Notice>
      ) : null}
      {view === null ? (
        <p className="meta" role="status">
          {t('app.loading')}
        </p>
      ) : !collection ? (
        <div className="work-empty">
          <p className="lead">{view.draftId ? t('content.empty') : t('content.noDraft')}</p>
          <p className="meta">{t('content.empty.hint')}</p>
        </div>
      ) : (
        <section className="grid gap-4" aria-labelledby="content-title">
          <div className="work-head">
            <div>
              <p className="kicker">{t('content.kicker', { name: collection.name })}</p>
              <h2 id="content-title" className="work-title">
                {collection.label || collection.name}
              </h2>
            </div>
            <span className="slug-spacer" />
            <Button variant="secondary" size="sm" onClick={() => setEditing('')} disabled={running || editing === ''}>
              {t('content.add')}
            </Button>
          </div>
          {view.warnings.length > 0 ? (
            <ul className="work-warnings">
              {view.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          ) : null}
          <div className="table-scroll">
            <table className="table ledger ledger-stack" role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th scope="col" role="columnheader">{t('content.col.id')}</th>
                  {collection.fields.slice(0, TABLE_FIELDS).map((f) => (
                    <th key={f.name} scope="col" role="columnheader">
                      {f.name}
                    </th>
                  ))}
                  <th scope="col" role="columnheader">
                    <span className="sr-only">{t('content.col.actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {editing === '' ? (
                  <tr role="row">
                    <td role="cell" colSpan={TABLE_FIELDS + 2} className="cell-editor">
                      <EntryEditor
                        key={`${collection.name}:new`}
                        fields={collection.fields}
                        entry={null}
                        running={running}
                        onCancel={() => setEditing(null)}
                        onSubmit={(data, id) => submit(() => api(`/api/content/${enc(collection.name)}`, { method: 'POST', json: { data, ...(id ? { id } : {}) } }))}
                      />
                    </td>
                  </tr>
                ) : null}
                {collection.entries.length === 0 && editing !== '' ? (
                  <tr role="row">
                    <td role="cell" colSpan={TABLE_FIELDS + 2} className="ledger-empty">
                      {t('content.noEntries')}
                    </td>
                  </tr>
                ) : null}
                {collection.entries.map((entry) => (
                  <Fragment key={entry.id}>
                    <tr role="row" aria-current={editing === entry.id ? 'true' : undefined}>
                      <th scope="row" role="rowheader" className="mono" data-label={t('content.col.id')}>
                        {entry.id}
                      </th>
                      {collection.fields.slice(0, TABLE_FIELDS).map((f) => (
                        <td role="cell" key={f.name} className={f.type === 'text' ? '' : 'meta'} data-label={f.name}>
                          {cellText(entry[f.name], t('content.yes'), t('content.no'))}
                        </td>
                      ))}
                      <td role="cell" className="ledger-actions">
                        <span className="inline-flex gap-4">
                          <Button variant="quiet" onClick={() => setEditing(editing === entry.id ? null : entry.id)} aria-expanded={editing === entry.id}>
                            {t('content.edit')}
                            <span className="sr-only"> {entry.id}</span>
                          </Button>
                          <Button variant="quiet" onClick={() => setRemoving(entry)} disabled={running}>
                            {t('content.delete')}
                            <span className="sr-only"> {entry.id}</span>
                          </Button>
                        </span>
                      </td>
                    </tr>
                    {editing === entry.id ? (
                      <tr role="row">
                        <td role="cell" colSpan={TABLE_FIELDS + 2} className="cell-editor">
                          <EntryEditor
                            key={`${collection.name}:${entry.id}:${draftId}`}
                            fields={collection.fields}
                            entry={entry}
                            running={running}
                            onCancel={() => setEditing(null)}
                            onSubmit={(data) => submit(() => api(`/api/content/${enc(collection.name)}/${enc(entry.id)}`, { method: 'PUT', json: { data } }))}
                          />
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <Dialog
        open={removing !== null}
        title={t('content.delete.title')}
        closeLabel={t('dialog.close')}
        onClose={() => setRemoving(null)}
        actions={
          <>
            <Button variant="secondary" onClick={() => setRemoving(null)}>
              {t('versions.cancel')}
            </Button>
            <Button
              disabled={running}
              onClick={async () => {
                const entry = removing
                setRemoving(null)
                if (entry && collection) await submit(() => api(`/api/content/${enc(collection.name)}/${enc(entry.id)}`, { method: 'DELETE' }))
              }}
            >
              {t('content.delete.confirm')}
            </Button>
          </>
        }
      >
        <p>{t('content.delete.lead', { id: removing?.id ?? '', collection: collection?.label || collection?.name || '' })}</p>
        <p className="meta mt-3">{t('content.delete.undo')}</p>
      </Dialog>
    </WorkScreen>
  )
}

type Draft = Record<string, string | boolean | null>

/** Valor de un campo en el formulario: texto para los inputs, booleano o null para las casillas. */
function toDraft(fields: FieldDef[], entry: Entry | null): Draft {
  const out: Draft = {}
  for (const f of fields) {
    const v = entry?.[f.name]
    out[f.name] = f.type === 'boolean' ? (typeof v === 'boolean' ? v : null) : v === null || v === undefined ? '' : typeof v === 'string' ? v : String(v)
  }
  return out
}

/** Del formulario al JSON de la API: números como número (o el texto, para que el servidor diga qué falla). */
function fromDraft(f: FieldDef, v: string | boolean | null): unknown {
  if (f.type === 'boolean') return v
  if (f.type === 'number') {
    const s = String(v ?? '').trim()
    if (s === '') return null
    const n = Number(s)
    return Number.isFinite(n) ? n : s
  }
  return v ?? ''
}

const FIELD_ERROR: Record<string, MessageKey> = { required: 'content.error.required', invalid: 'content.error.invalid', unknown: 'content.error.unknown', exists: 'content.error.exists' }
const INVALID_BY_TYPE: Partial<Record<FieldType, MessageKey>> = {
  number: 'content.error.number',
  date: 'content.error.date',
  url: 'content.error.url',
  image: 'content.error.url',
}

/**
 * Formulario de una entrada. Al editar manda solo los campos que cambiaron (el servidor conserva el
 * resto tal como está); al agregar, todos, y un id opcional.
 */
function EntryEditor({
  fields,
  entry,
  running,
  onCancel,
  onSubmit,
}: {
  fields: FieldDef[]
  entry: Entry | null
  running: boolean
  onCancel: () => void
  onSubmit: (data: Record<string, unknown>, id?: string) => Promise<Record<string, string> | null>
}) {
  const t = useT()
  const [initial] = useState(() => toDraft(fields, entry))
  const [draft, setDraft] = useState(initial)
  const [id, setId] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  const errorOf = (name: string, type?: FieldType): string | null => {
    const code = errors[name]
    if (!code) return null
    const key = code === 'invalid' && type ? (INVALID_BY_TYPE[type] ?? FIELD_ERROR.invalid!) : (FIELD_ERROR[code] ?? 'content.error.invalid')
    return t(key)
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    const data: Record<string, unknown> = {}
    for (const f of fields) {
      if (entry && draft[f.name] === initial[f.name]) continue
      data[f.name] = fromDraft(f, draft[f.name] ?? null)
    }
    setBusy(true)
    try {
      const fieldErrors = await onSubmit(data, entry ? undefined : id.trim() || undefined)
      setErrors(fieldErrors ?? {})
    } finally {
      setBusy(false)
    }
  }

  const set = (name: string, v: string | boolean | null) => setDraft((d) => ({ ...d, [name]: v }))
  const unknown = Object.keys(errors).filter((k) => k !== 'id' && !fields.some((f) => f.name === k))

  return (
    <form className="entry-editor" onSubmit={save} noValidate aria-label={entry ? t('content.editor.edit', { id: entry.id }) : t('content.editor.new')}>
      {entry ? null : (
        <TextField label={t('content.field.id')} hint={t('content.field.id.hint')} error={errorOf('id')} mono spellCheck={false} value={id} onChange={(e) => setId(e.target.value)} />
      )}
      {fields.map((f) => {
        const label = `${f.name}${f.required ? ' *' : ''}`
        const hint = t(`content.type.${f.type}`)
        const v = draft[f.name]
        if (f.type === 'boolean') {
          return (
            <fieldset key={f.name} className="field">
              <legend className="field-label">{label}</legend>
              <label className="ticket-toggle entry-check">
                <input type="checkbox" checked={v === true} onChange={(e) => set(f.name, e.target.checked)} aria-invalid={errors[f.name] ? true : undefined} />
                {v === true ? t('content.yes') : v === false ? t('content.no') : t('content.unset')}
              </label>
              {errorOf(f.name, f.type) ? <p className="field-error">{errorOf(f.name, f.type)}</p> : <p className="field-hint">{hint}</p>}
            </fieldset>
          )
        }
        if (f.type === 'richtext') {
          return <TextArea key={f.name} label={label} hint={t('content.type.richtext')} error={errorOf(f.name, f.type)} value={String(v ?? '')} onChange={(s) => set(f.name, s)} />
        }
        return (
          <TextField
            key={f.name}
            label={label}
            hint={hint}
            error={errorOf(f.name, f.type)}
            mono={f.type !== 'text'}
            type={f.type === 'date' ? 'date' : 'text'}
            inputMode={f.type === 'number' ? 'decimal' : f.type === 'url' ? 'url' : undefined}
            spellCheck={f.type === 'text'}
            value={String(v ?? '')}
            onChange={(e) => set(f.name, e.target.value)}
          />
        )
      })}
      {unknown.length > 0 ? <p className="field-error">{t('content.error.unknownFields', { fields: unknown.join(', ') })}</p> : null}
      <div className="entry-editor-actions">
        <Button type="submit" busy={busy} disabled={running}>
          {entry ? t('content.save') : t('content.create')}
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          {t('versions.cancel')}
        </Button>
        <span className="meta">{t('content.saveNote')}</span>
      </div>
    </form>
  )
}

/** Campo de texto largo (richtext: el código Markdown o HTML tal cual, sin editor visual). */
function TextArea({ label, hint, error, value, onChange }: { label: string; hint: string; error: string | null; value: string; onChange: (v: string) => void }) {
  const id = useId()
  return (
    <div className="field entry-wide">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <textarea id={id} className="input input-mono entry-textarea" rows={6} spellCheck={false} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={`${id}-d`} />
      {error ? (
        <p className="field-error" id={`${id}-d`}>
          {error}
        </p>
      ) : (
        <p className="field-hint" id={`${id}-d`}>
          {hint}
        </p>
      )}
    </div>
  )
}

