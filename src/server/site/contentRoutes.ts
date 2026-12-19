import { Hono, type Context } from 'hono'
import { z } from 'zod'
import type { Deps } from '../app.js'
import { requireSession, type AuthEnv } from '../auth/routes.js'
import { draftView } from '../versions/draftView.js'
import { normalizePath, PathError } from '../tree/paths.js'
import { BranchLimitError, ForkDepthError, type Manifest, type VNode } from '../versions/store.js'
import { collectionDir, entryPath, loadCollections, SCHEMA_FILE, validateEntry, type Collection } from './collections.js'
import { manifestReader } from './render.js'
import { siteInfo } from './serve.js'
import { finalizeManifest } from './validate.js'

const dataBody = z.object({ data: z.record(z.string(), z.unknown()) })
const createBody = dataBody.extend({ id: z.string().max(200).optional() })

/** Ids nuevos: un nombre de archivo simple (el `.json` lo agrega el servidor). */
const NEW_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/

type Action = 'edit' | 'add' | 'delete'
const SUMMARY: Record<'es' | 'en', { prefix: string; action: Record<Action, string> }> = {
  es: { prefix: 'Contenido', action: { edit: 'editar', add: 'agregar', delete: 'borrar' } },
  en: { prefix: 'Content', action: { edit: 'edit', add: 'add', delete: 'delete' } },
}

/** Id derivado de un texto: minúsculas sin tildes, guiones en lugar de lo demás. */
function slugify(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '')
}

/** La ruta de la entrada si queda, ya normalizada, como archivo directo de `entries/`; si no, null. */
function safeEntryPath(collection: string, id: string): string | null {
  const p = entryPath(collection, id)
  try {
    return !id.includes('/') && normalizePath(p) === p ? p : null
  } catch (e) {
    if (e instanceof PathError) return null
    throw e
  }
}

function safeCollection(name: string): boolean {
  const p = collectionDir(name) + SCHEMA_FILE
  try {
    return !name.includes('/') && normalizePath(p) === p
  } catch (e) {
    if (e instanceof PathError) return false
    throw e
  }
}

const collectionsOf = (node: VNode, deps: Pick<Deps, 'store'>, warn?: (m: string) => void): Record<string, Collection> => {
  const { read, list } = manifestReader(node.manifest, deps.store)
  return loadCollections(read, list, warn)
}

const toJson = (value: unknown) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`)

/**
 * Edición de colecciones desde la consola. Cada cambio carga el borrador, cambia el archivo de la
 * entrada, pasa por `finalizeManifest` y confirma un nodo hijo del borrador (deshacer lo revierte).
 * 409 `busy` mientras corre un turno, también si arranca mientras se valida; los límites de ramas y
 * de bifurcación responden como en el chat (`branch_limit`, `fork_depth`).
 */
export function createContentRoutes(deps: Pick<Deps, 'db' | 'engine' | 'store' | 'settings' | 'config'>): Hono<AuthEnv> {
  const { store, engine, settings } = deps
  const routes = new Hono<AuthEnv>()
  routes.use('/api/content', requireSession(deps))
  routes.use('/api/content/*', requireSession(deps))

  // Un cambio de contenido a la vez: dos pedidos simultáneos no parten del mismo borrador.
  let queue: Promise<unknown> = Promise.resolve()
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn, fn)
    queue = run.catch(() => undefined)
    return run
  }

  const busy = (c: Context) => c.json({ error: 'busy' }, 409)

  routes.get('/api/content', (c) => {
    const draft = store.draft()
    if (!draft) return c.json({ draftId: null, collections: [], warnings: [] })
    const warnings: string[] = []
    const cols = collectionsOf(draft, deps, (w) => warnings.push(w))
    return c.json({
      draftId: draft.id,
      collections: Object.entries(cols).map(([name, col]) => ({ name, label: col.schema.label, fields: col.schema.fields, entries: col.entries })),
      warnings,
    })
  })

  /**
   * Prepara el cambio sobre el borrador (`change` devuelve el manifiesto nuevo, o una respuesta) y
   * lo confirma como un nodo, con los controles de turno y de límites.
   */
  const apply = (
    c: Context,
    collection: string,
    action: Action,
    change: (draft: VNode, col: Collection) => { manifest: Manifest; id: string; entry?: Record<string, unknown> } | Response,
    status: 200 | 201 = 200,
  ): Promise<Response> =>
    serial(async () => {
      if (engine.isRunning()) return busy(c)
      if (!safeCollection(collection)) return c.json({ error: 'invalid_path' }, 400)
      const draft = store.draft()
      if (!draft) return c.json({ error: 'not_found' }, 404)
      const col = collectionsOf(draft, deps)[collection]
      if (!col) return c.json({ error: 'not_found' }, 404)
      // Los límites del árbol antes de validar y renderizar; `commit` los vuelve a comprobar.
      const checked = limits(c, () => store.assertCanCommit(draft.id))
      if (checked instanceof Response) return checked
      const prepared = change(draft, col)
      if (prepared instanceof Response) return prepared
      const fin = await finalizeManifest(store, prepared.manifest, siteInfo(deps))
      // Un turno que arrancó mientras se validaba trabaja sobre este borrador: no se lo mueve.
      if (engine.isRunning()) return busy(c)
      const t = SUMMARY[settings.get('locale') === 'en' ? 'en' : 'es']
      const label = col.schema.label.trim() || collection
      const node = limits(c, () =>
        deps.db.transaction(() => {
          if (store.draft()?.id !== draft.id) return null
          return store.commit({ parentId: draft.id, manifest: fin.manifest, summary: `${t.prefix}: ${label} · ${t.action[action]} ${prepared.id}`, errors: fin.errors })
        })(),
      )
      if (node instanceof Response) return node
      if (!node) return c.json({ error: 'draft_moved' }, 409)
      return c.json({ draft: draftView(node), ...(prepared.entry ? { entry: prepared.entry } : {}) }, status)
    })

  /** Corre `fn`; los límites del árbol salen como 409 con el mismo código que en el chat. */
  const limits = <T>(c: Context, fn: () => T): T | Response => {
    try {
      return fn()
    } catch (e) {
      if (e instanceof BranchLimitError) return c.json({ error: 'branch_limit' }, 409)
      if (e instanceof ForkDepthError) return c.json({ error: 'fork_depth' }, 409)
      throw e
    }
  }

  const invalid = (c: Context, fields: Record<string, string>) => c.json({ error: 'invalid', fields }, 422)

  routes.put('/api/content/:collection/:entryId', async (c) => {
    const body = dataBody.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: 'invalid input' }, 400)
    const collection = c.req.param('collection')
    const id = c.req.param('entryId')
    return apply(c, collection, 'edit', (draft, col) => {
      const path = safeEntryPath(collection, id)
      if (!path) return c.json({ error: 'invalid_path' }, 400)
      const current = col.entries.find((e) => e.id === id)
      const hash = draft.manifest[path]
      if (!current || !hash) return c.json({ error: 'not_found' }, 404)
      const merged: Record<string, unknown> = {}
      for (const f of col.schema.fields) merged[f.name] = current[f.name]
      const v = validateEntry(col.schema, { ...merged, ...body.data.data })
      if ('fields' in v) return invalid(c, v.fields)
      // Lo que el archivo tenía fuera del esquema se conserva.
      const raw = JSON.parse(store.getBlob(hash).toString('utf8')) as Record<string, unknown>
      return { manifest: { ...draft.manifest, [path]: store.putBlob(toJson({ ...raw, ...v.values })) }, id, entry: { id, ...v.values } }
    })
  })

  routes.post('/api/content/:collection', async (c) => {
    const body = createBody.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: 'invalid input' }, 400)
    const collection = c.req.param('collection')
    return apply(
      c,
      collection,
      'add',
      (draft, col) => {
        const v = validateEntry(col.schema, body.data.data)
        if ('fields' in v) return invalid(c, v.fields)
        let id: string
        if (body.data.id !== undefined) {
          id = body.data.id
          if (!NEW_ID.test(id) || !safeEntryPath(collection, id)) return c.json({ error: 'invalid_path' }, 400)
          if (entryPath(collection, id) in draft.manifest) return c.json({ error: 'exists' }, 409)
        } else {
          const firstText = col.schema.fields.find((f) => f.type === 'text')
          const base = (firstText && slugify(String(v.values[firstText.name] ?? ''))) || 'entrada'
          id = base
          for (let n = 2; entryPath(collection, id) in draft.manifest; n++) id = `${base}-${n}`
        }
        const path = safeEntryPath(collection, id)
        if (!path) return c.json({ error: 'invalid_path' }, 400)
        return { manifest: { ...draft.manifest, [path]: store.putBlob(toJson(v.values)) }, id, entry: { id, ...v.values } }
      },
      201,
    )
  })

  routes.delete('/api/content/:collection/:entryId', (c) => {
    const collection = c.req.param('collection')
    const id = c.req.param('entryId')
    return apply(c, collection, 'delete', (draft, col) => {
      const path = safeEntryPath(collection, id)
      if (!path) return c.json({ error: 'invalid_path' }, 400)
      if (!col.entries.some((e) => e.id === id) || !(path in draft.manifest)) return c.json({ error: 'not_found' }, 404)
      const manifest = { ...draft.manifest }
      delete manifest[path]
      return { manifest, id }
    })
  })

  return routes
}
