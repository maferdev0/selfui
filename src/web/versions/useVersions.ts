import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, ApiError } from '../api'
import type { LayoutNode } from './layout'

/** Un nodo como lo lista `GET /api/versions` (sin manifiesto). */
export interface VersionNode extends LayoutNode {
  messageId: string | null
  pinned: boolean
  hasErrors: boolean
  forkDepth: number
  childCount: number
  fileCount: number
}

/** `GET /api/versions/:id`: el nodo con sus archivos, páginas y errores. */
export interface VersionDetail extends VersionNode {
  files: string[]
  pages: string[]
  errors: string[]
}

export interface VersionTree {
  nodes: VersionNode[]
  draftId: string | null
  publishedId: string | null
  mainLine: string[]
  redoPath: string[]
  limits: { historyDepth: number; maxForkDepth: number; maxBranches: number }
}

export interface Diff {
  added: string[]
  removed: string[]
  changed: string[]
}

export interface UseVersions {
  tree: VersionTree | null
  byId: Map<string, VersionNode>
  draft: VersionNode | null
  published: VersionNode | null
  canUndo: boolean
  canRedo: boolean
  /** Código de la última acción rechazada (`busy`, `has_errors`…), hasta que se descarta. */
  error: string | null
  dismissError: () => void
  refresh: () => Promise<void>
  undo: () => Promise<boolean>
  redo: () => Promise<boolean>
  goto: (id: string) => Promise<boolean>
  /** Publica y, en el mismo pedido, deja «Sitio en construcción» como se eligió. */
  publish: (id: string, construction: boolean) => Promise<boolean>
  pin: (id: string, on: boolean) => Promise<boolean>
  archive: (id: string) => Promise<boolean>
  prunePreview: () => Promise<{ depth: number; count: number } | null>
  prune: () => Promise<boolean>
}

/**
 * El árbol de versiones y sus acciones, compartido por el chat (deshacer, rehacer, publicar) y la
 * pantalla de versiones. Se vuelve a pedir con cada cambio de `tick` (eventos `node` del chat, fin
 * de un turno), al volver a la pestaña y después de cada acción; `onDraftMoved` avisa al chat para
 * que su vista previa siga al borrador.
 */
export function useVersions(tick: unknown, onDraftMoved: () => void): UseVersions {
  const [tree, setTree] = useState<VersionTree | null>(null)
  const [error, setError] = useState<string | null>(null)
  const seq = useRef(0)
  const movedRef = useRef(onDraftMoved)
  movedRef.current = onDraftMoved

  const refresh = useCallback(async () => {
    const mine = ++seq.current
    try {
      const t = await api<VersionTree>('/api/versions')
      // Una respuesta vieja no pisa a una más nueva.
      if (mine === seq.current) setTree(t)
    } catch {
      // La próxima acción o el próximo foco lo vuelve a intentar.
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh, tick])

  useEffect(() => {
    const onFocus = () => void refresh()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [refresh])

  /** Acción con su 409/404 a la vista; `moves` = cambia el borrador. */
  const run = useCallback(
    async (fn: () => Promise<unknown>, moves = false): Promise<boolean> => {
      setError(null)
      try {
        await fn()
        return true
      } catch (e) {
        setError(e instanceof ApiError ? (e.code ?? `HTTP ${e.status}`) : 'offline')
        return false
      } finally {
        await refresh()
        if (moves) movedRef.current()
      }
    },
    [refresh],
  )

  const post = (path: string, json?: unknown) => api(path, { method: 'POST', ...(json !== undefined ? { json } : {}) })
  const enc = encodeURIComponent

  const undo = useCallback(() => run(() => post('/api/versions/undo'), true), [run])
  const redo = useCallback(() => run(() => post('/api/versions/redo'), true), [run])
  const goto = useCallback((id: string) => run(() => post(`/api/versions/${enc(id)}/goto`), true), [run])
  const publish = useCallback((id: string, construction: boolean) => run(() => post(`/api/versions/${enc(id)}/publish`, { construction })), [run])
  const pin = useCallback((id: string, on: boolean) => run(() => post(`/api/versions/${enc(id)}/pin`, { on })), [run])
  const archive = useCallback((id: string) => run(() => post(`/api/versions/${enc(id)}/archive`)), [run])
  const prune = useCallback(() => run(() => post('/api/versions/prune')), [run])
  const prunePreview = useCallback(async () => {
    try {
      return await api<{ depth: number; count: number }>('/api/versions/prune-preview')
    } catch (e) {
      setError(e instanceof ApiError ? (e.code ?? `HTTP ${e.status}`) : 'offline')
      return null
    }
  }, [])

  const byId = useMemo(() => new Map((tree?.nodes ?? []).map((n) => [n.id, n])), [tree])
  const draft = tree?.draftId ? (byId.get(tree.draftId) ?? null) : null
  const published = tree?.publishedId ? (byId.get(tree.publishedId) ?? null) : null

  return {
    tree,
    byId,
    draft,
    published,
    canUndo: draft !== null && draft.parentId !== null,
    canRedo: (tree?.redoPath.length ?? 0) > 0,
    error,
    dismissError: useCallback(() => setError(null), []),
    refresh,
    undo,
    redo,
    goto,
    publish,
    pin,
    archive,
    prunePreview,
    prune,
  }
}

/** "hace 3 min" en el idioma de la consola. */
export function ago(ts: number, locale: string, now = Date.now()): string {
  const fmt = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' })
  const s = Math.round((ts - now) / 1000)
  const abs = Math.abs(s)
  if (abs < 45) return fmt.format(0, 'second')
  if (abs < 45 * 60) return fmt.format(Math.round(s / 60), 'minute')
  if (abs < 22 * 3600) return fmt.format(Math.round(s / 3600), 'hour')
  if (abs < 26 * 86400) return fmt.format(Math.round(s / 86400), 'day')
  return new Date(ts).toLocaleDateString(locale)
}

export const shortId = (id: string) => id.slice(0, 7)

const KNOWN_ERRORS = ['busy', 'has_errors', 'draft_branch', 'redo_path', 'nothing_to_undo', 'nothing_to_redo', 'archived', 'not_found', 'offline'] as const
/** Clave de texto (`versions.error.<clave>`) para un código de error de las rutas de versiones. */
export const errorKey = (code: string): (typeof KNOWN_ERRORS)[number] | 'other' =>
  (KNOWN_ERRORS as readonly string[]).includes(code) ? (code as (typeof KNOWN_ERRORS)[number]) : 'other'

/** Detalle de una versión (`GET /api/versions/:id`), recargado si cambia `reload`. */
export function useVersionDetail(id: string | null, reload: unknown): VersionDetail | null {
  const [detail, setDetail] = useState<VersionDetail | null>(null)
  useEffect(() => {
    if (!id) return
    let live = true
    api<VersionDetail>(`/api/versions/${encodeURIComponent(id)}`)
      .then((d) => live && setDetail(d))
      .catch(() => live && setDetail(null))
    return () => {
      live = false
    }
  }, [id, reload])
  return detail && detail.id === id ? detail : null
}
