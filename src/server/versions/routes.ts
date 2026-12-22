import { Hono, type Context } from 'hono'
import { z } from 'zod'
import type { Deps } from '../app.js'
import { requireSession, type AuthEnv } from '../auth/routes.js'
import { draftView } from './draftView.js'
import { isPage, pageUrl } from '../site/render.js'
import { isDerived } from '../site/validate.js'
import { liveExtraManifests, prune, prunePreview } from './prune.js'
import type { VNode } from './store.js'

/** Publicar puede traer cómo queda «Sitio en construcción»; sin cuerpo, el modo no cambia. */
const publishBody = z.object({ construction: z.boolean().optional() }).strict()
const pinBody = z.object({ on: z.boolean() })
/** Profundidad pedida para la vista previa de la poda: entera, 1–100. */
const depthParam = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().int().min(1).max(100))

/** Archivos propios del sitio (sin los que genera selfui), ordenados. */
const siteFiles = (node: VNode) => Object.keys(node.manifest).filter((p) => !isDerived(p)).sort()

/** Un nodo tal como lo ve la lista del árbol: sin manifiesto, con conteos. */
function listView(node: VNode, extra: { forkDepth: number; childCount: number }) {
  return {
    id: node.id,
    parentId: node.parentId,
    summary: node.summary,
    messageId: node.messageId,
    createdAt: node.createdAt,
    pinned: node.pinned,
    archived: node.archived,
    hasErrors: node.hasErrors,
    parentPruned: node.parentPruned,
    fileCount: siteFiles(node).length,
    ...extra,
  }
}

/**
 * Árbol de versiones para la consola. Todo con sesión. Lo que mueve el borrador, publica, archiva
 * o poda responde 409 `busy` mientras corre un turno (el turno confirma su nodo sobre el borrador
 * con el que empezó); leer, fijar y comparar no tocan nada que el turno use.
 */
export function createVersionRoutes(deps: Pick<Deps, 'db' | 'config' | 'engine' | 'store' | 'settings'>): Hono<AuthEnv> {
  const { store, engine, settings } = deps
  const routes = new Hono<AuthEnv>()
  routes.use('/api/versions', requireSession(deps))
  routes.use('/api/versions/*', requireSession(deps))

  const busy = (c: Context) => (engine.isRunning() ? c.json({ error: 'busy' }, 409) : null)
  const notFound = (c: Context) => c.json({ error: 'not_found' }, 404)

  routes.get('/api/versions', (c) => {
    const { nodes, draftId, publishedId } = store.tree()
    const children = new Map<string, number>()
    for (const n of nodes) if (n.parentId) children.set(n.parentId, (children.get(n.parentId) ?? 0) + 1)
    // Niveles medidos contra la línea principal de ahora, con la misma regla que dibuja la consola.
    const levels = store.forkLevels()
    return c.json({
      nodes: nodes.map((n) => listView(n, { forkDepth: levels.get(n.id) ?? 0, childCount: children.get(n.id) ?? 0 })),
      draftId,
      publishedId,
      mainLine: store.mainLine(),
      redoPath: store.redoPath(),
      limits: { historyDepth: settings.get('historyDepth'), maxForkDepth: settings.get('maxForkDepth'), maxBranches: settings.get('maxBranches') },
    })
  })

  routes.post('/api/versions/undo', (c) => {
    const refused = busy(c)
    if (refused) return refused
    const node = store.undo()
    return node ? c.json({ draft: draftView(node) }) : c.json({ error: 'nothing_to_undo' }, 409)
  })

  routes.post('/api/versions/redo', (c) => {
    const refused = busy(c)
    if (refused) return refused
    const node = store.redo()
    return node ? c.json({ draft: draftView(node) }) : c.json({ error: 'nothing_to_redo' }, 409)
  })

  routes.get('/api/versions/diff', (c) => {
    const a = c.req.query('a')
    const b = c.req.query('b')
    if (!a || !b) return c.json({ error: 'hacen falta a y b' }, 400)
    if (!store.get(a) || !store.get(b)) return notFound(c)
    const d = store.diff(a, b)
    const own = (list: string[]) => list.filter((p) => !isDerived(p))
    return c.json({ added: own(d.added), removed: own(d.removed), changed: own(d.changed) })
  })

  /** Profundidad de la query (`?depth=`) o la de los ajustes; null si la pedida es inválida. */
  const depthOf = (c: Context): number | null => {
    const raw = c.req.query('depth')
    if (raw === undefined) return settings.get('historyDepth')
    const parsed = depthParam.safeParse(raw)
    return parsed.success ? parsed.data : null
  }

  routes.get('/api/versions/prune-preview', (c) => {
    const depth = depthOf(c)
    if (depth === null) return c.json({ error: 'depth: entero de 1 a 100' }, 400)
    const ids = prunePreview(store, depth, liveExtraManifests(deps))
    return c.json({ depth, count: ids.length, ids })
  })

  routes.post('/api/versions/prune', (c) => {
    const refused = busy(c)
    if (refused) return refused
    const depth = settings.get('historyDepth')
    return c.json({ depth, ...prune(store, depth, liveExtraManifests(deps)) })
  })

  routes.get('/api/versions/:id', (c) => {
    const node = store.get(c.req.param('id'))
    if (!node) return notFound(c)
    const files = siteFiles(node)
    const pages = [...new Set(files.filter(isPage).map(pageUrl))].sort()
    const childCount = store.tree().nodes.filter((n) => n.parentId === node.id).length
    return c.json({ ...listView(node, { forkDepth: store.forkDepth(node.id), childCount }), files, pages, errors: node.errors })
  })

  routes.post('/api/versions/:id/goto', (c) => {
    const refused = busy(c)
    if (refused) return refused
    const id = c.req.param('id')
    const node = store.get(id)
    if (!node) return notFound(c)
    // Archivar no tiene vuelta atrás: el borrador nunca queda sobre una versión archivada.
    if (node.archived) return c.json({ error: 'archived' }, 409)
    return c.json({ draft: draftView(store.goto(id, { allowArchived: false })) })
  })

  /** El modo y la publicación van en una transacción: o quedan los dos, o ninguno. */
  routes.post('/api/versions/:id/publish', async (c) => {
    const text = await c.req.text()
    let raw: unknown = {}
    try {
      if (text !== '') raw = JSON.parse(text)
    } catch {
      return c.json({ error: 'invalid input' }, 400)
    }
    const body = publishBody.safeParse(raw)
    if (!body.success) return c.json({ error: 'invalid input' }, 400)
    const { construction } = body.data
    const refused = busy(c)
    if (refused) return refused
    const node = store.get(c.req.param('id'))
    if (!node) return notFound(c)
    if (node.hasErrors) return c.json({ error: 'has_errors' }, 409)
    deps.db.transaction(() => {
      if (construction !== undefined) settings.set('construction', construction)
      store.publish(node.id)
    })()
    return c.json({ publishedId: node.id })
  })

  routes.post('/api/versions/:id/pin', async (c) => {
    const body = pinBody.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: 'invalid input' }, 400)
    const id = c.req.param('id')
    if (!store.get(id)) return notFound(c)
    store.pin(id, body.data.on)
    return c.json({ id, pinned: body.data.on })
  })

  /**
   * Archiva la rama de `:id`: cada punta viva de su subárbol, subiendo hasta el primer ancestro con
   * otros hijos vivos (el origen de la rama). No se archiva la rama que lleva al borrador
   * (`draft_branch`) ni nada del camino de rehacer (`redo_path`): rehacer llevaría el borrador a una
   * versión archivada.
   */
  routes.post('/api/versions/:id/archive', (c) => {
    const refused = busy(c)
    if (refused) return refused
    const id = c.req.param('id')
    if (!store.get(id)) return notFound(c)
    const { nodes, draftId } = store.tree()
    const byId = new Map(nodes.map((n) => [n.id, n]))
    const kids = new Map<string, string[]>()
    const live = new Map<string, number>()
    for (const n of nodes) {
      if (!n.parentId) continue
      kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n.id])
      if (!n.archived) live.set(n.parentId, (live.get(n.parentId) ?? 0) + 1)
    }
    const subtree: string[] = []
    for (const stack = [id]; stack.length > 0; ) {
      const cur = stack.pop()!
      subtree.push(cur)
      stack.push(...(kids.get(cur) ?? []))
    }
    if (draftId && subtree.includes(draftId)) return c.json({ error: 'draft_branch' }, 409)
    // Lo que archivaría `archiveBranch` con cada punta, antes de tocar nada.
    const tips = subtree.filter((n) => !byId.get(n)!.archived && (live.get(n) ?? 0) === 0)
    const gone = new Set<string>()
    for (const tip of tips) {
      for (let cur = byId.get(tip); cur && cur.id !== draftId && (live.get(cur.id) ?? 0) === 0 && !gone.has(cur.id); cur = cur.parentId ? byId.get(cur.parentId) : undefined) {
        gone.add(cur.id)
        if (cur.parentId && !cur.archived) live.set(cur.parentId, (live.get(cur.parentId) ?? 0) - 1)
      }
    }
    if (store.redoPath().some((r) => gone.has(r))) return c.json({ error: 'redo_path' }, 409)
    const before = new Set(nodes.filter((n) => n.archived).map((n) => n.id))
    deps.db.transaction(() => {
      for (const tip of tips) store.archiveBranch(tip)
    })()
    // Lo recién archivado, del más nuevo al más viejo (el árbol viene en orden de creación).
    const archived = store
      .tree()
      .nodes.filter((n) => n.archived && !before.has(n.id))
      .map((n) => n.id)
      .reverse()
    return c.json({ archived })
  })

  return routes
}
