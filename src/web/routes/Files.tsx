import { useEffect, useState } from 'react'
import { api, ApiError } from '../api'
import { useT } from '../i18n'
import { formatSize, WorkProblem, WorkScreen } from '../ui/Work'
import { shortId, type UseVersions } from '../versions/useVersions'

interface FileEntry {
  path: string
  size: number
  derived: boolean
}
interface FileList {
  nodeId: string | null
  files: FileEntry[]
}
type FileContent =
  | { path: string; size: number; kind: 'text'; mime: string; text: string; truncated: boolean }
  | { path: string; size: number; kind: 'binary'; mime: string }

/** Ruta del árbol como URL de la vista previa: cada tramo codificado. */
const urlPath = (p: string) => p.split('/').map(encodeURIComponent).join('/')

/**
 * Explorador de archivos de una versión (por defecto, el borrador), solo lectura. El contenido llega
 * como texto dentro de JSON y se muestra en un `<pre>`; las imágenes, por la vista previa aislada.
 */
export function Files({ versions }: { versions: UseVersions }) {
  const t = useT()
  const [node, setNode] = useState('') // '' = el borrador
  const [list, setList] = useState<FileList | null>(null)
  const [showDerived, setShowDerived] = useState(false)
  const [path, setPath] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const draftId = versions.tree?.draftId ?? null

  useEffect(() => {
    let live = true
    setList(null)
    api<FileList>(`/api/files${node ? `?node=${encodeURIComponent(node)}` : ''}`).then(
      (l) => live && setList(l),
      (e: unknown) => live && setProblem(e instanceof ApiError ? (e.code ?? `HTTP ${e.status}`) : 'offline'),
    )
    return () => {
      live = false
    }
  }, [node, node === '' ? draftId : null])

  const files = (list?.files ?? []).filter((f) => showDerived || !f.derived)
  const nodes = [...(versions.tree?.nodes ?? [])].reverse()

  return (
    <WorkScreen
      title={t('nav.files')}
      meta={list?.nodeId ? t('files.meta', { id: shortId(list.nodeId), n: list.files.length }) : null}
      actions={
        <>
          <label className="ticket-field">
            <span className="ticket-label">{t('files.version')}</span>
            <select
              className="ticket-select"
              value={node}
              onChange={(e) => {
                setNode(e.target.value)
                setPath(null)
              }}
            >
              <option value="">{t('files.draft', { id: draftId ? shortId(draftId) : '—' })}</option>
              {nodes
                .filter((n) => n.id !== draftId)
                .map((n) => (
                  <option key={n.id} value={n.id}>
                    {shortId(n.id)} · {n.summary.slice(0, 60)}
                  </option>
                ))}
            </select>
          </label>
          <label className="ticket-toggle">
            <input type="checkbox" checked={showDerived} onChange={(e) => setShowDerived(e.target.checked)} />
            {t('files.derived')}
          </label>
        </>
      }
      index={
        list && files.length > 0 ? (
          <nav aria-label={t('files.list')}>
            <p className="work-index-label">{t('files.list')}</p>
            <ul className="work-index file-index">
              {files.map((f) => (
                <li key={f.path}>
                  <button type="button" aria-current={f.path === path ? 'true' : undefined} onClick={() => setPath(f.path)}>
                    <span className="work-index-title mono">{f.path}</span>
                    <span className="work-index-mark meta">{formatSize(f.size)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        ) : null
      }
    >
      {problem ? <WorkProblem code={problem} onDismiss={() => setProblem(null)} /> : null}
      {list === null ? (
        <p className="meta" role="status">
          {t('app.loading')}
        </p>
      ) : list.files.length === 0 ? (
        <div className="work-empty">
          <p className="lead">{t('files.empty')}</p>
        </div>
      ) : path && list.nodeId ? (
        <FileView key={`${list.nodeId}:${path}`} nodeId={list.nodeId} path={path} />
      ) : (
        <div className="work-empty">
          <p className="lead">{t('files.pick')}</p>
          <p className="meta">{t('files.readOnly')}</p>
        </div>
      )}
    </WorkScreen>
  )
}

function FileView({ nodeId, path }: { nodeId: string; path: string }) {
  const t = useT()
  const [content, setContent] = useState<FileContent | null>(null)
  const [failed, setFailed] = useState(false)
  const [image, setImage] = useState<string | null>(null)

  useEffect(() => {
    api<FileContent>(`/api/files/content?node=${encodeURIComponent(nodeId)}&path=${encodeURIComponent(path)}`).then(setContent, () => setFailed(true))
  }, [nodeId, path])

  // Imágenes: por la vista previa (token por nodo, documento aislado), nunca desde la API de admin.
  const isImage = content?.mime.startsWith('image/') && !path.split('/').some((s) => s.startsWith('_'))
  useEffect(() => {
    if (!isImage) return
    void api<{ token: string }>(`/api/preview-token?node=${encodeURIComponent(nodeId)}`).then(
      (r) => setImage(`/preview/${r.token}/${nodeId}/${urlPath(path)}`),
      () => {},
    )
  }, [isImage, nodeId, path])

  if (failed) return <WorkProblem code="not_found" onDismiss={() => setFailed(false)} />
  if (!content)
    return (
      <p className="meta" role="status">
        {t('app.loading')}
      </p>
    )
  return (
    <section className="grid gap-4" aria-labelledby="file-title">
      <div className="work-head">
        <div>
          <p className="kicker">{t('files.kicker', { id: shortId(nodeId) })}</p>
          <h2 id="file-title" className="work-title mono-title">
            {path}
          </h2>
        </div>
      </div>
      <p className="meta">
        {formatSize(content.size)} · {content.mime}
      </p>
      {content.kind === 'text' ? (
        <>
          {content.truncated ? <p className="meta">{t('files.truncated')}</p> : null}
          <pre className="file-text" tabIndex={0} aria-label={t('files.content', { path })}>
            {content.text}
          </pre>
        </>
      ) : isImage && image ? (
        <figure className="file-image">
          <img src={image} alt={t('files.image', { path })} />
        </figure>
      ) : (
        <p className="lead">{t('files.binary')}</p>
      )}
    </section>
  )
}
