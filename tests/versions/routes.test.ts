import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createApp, type Deps } from '../../src/server/app.js'
import { ProposalStore } from '../../src/server/proposals/store.js'
import type { VNode } from '../../src/server/versions/store.js'
import { makeDeps, loginAs } from '../helpers.js'
import { commitSite } from '../site/util.js'

const ADMIN = 'admin.mafer.dev'

let deps: Deps
let app: ReturnType<typeof createApp>
let cookie: string

const call = (method: string, path: string, body?: unknown, withCookie = true) =>
  app.request(path, {
    method,
    headers: { host: ADMIN, 'content-type': 'application/json', ...(withCookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const json = async (res: Response | Promise<Response>) => (await res).json() as Promise<Record<string, unknown>>

/** Página con contenido propio. */
const site = (text: string) => ({ 'index.html': `<h1>${text}</h1>` })

/** Tres versiones en línea: a → b → c (borrador en c). */
async function linear(): Promise<[VNode, VNode, VNode]> {
  const a = await commitSite(deps.store, site('a'), null)
  const b = await commitSite(deps.store, { ...site('b'), 'about.html': '<p>sobre</p>' }, a.id)
  const c = await commitSite(deps.store, site('c'), b.id)
  return [a, b, c]
}

beforeEach(async () => {
  deps = makeDeps()
  app = createApp(deps)
  cookie = await loginAs(app, deps)
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('rutas de versiones: sesión', () => {
  it('sin sesión todas responden 401', async () => {
    const [a] = await linear()
    const routes: [string, string][] = [
      ['GET', '/api/versions'],
      ['GET', `/api/versions/${a.id}`],
      ['POST', '/api/versions/undo'],
      ['POST', '/api/versions/redo'],
      ['POST', `/api/versions/${a.id}/goto`],
      ['POST', `/api/versions/${a.id}/publish`],
      ['POST', `/api/versions/${a.id}/pin`],
      ['POST', `/api/versions/${a.id}/archive`],
      ['GET', `/api/versions/diff?a=${a.id}&b=${a.id}`],
      ['GET', '/api/versions/prune-preview'],
      ['POST', '/api/versions/prune'],
    ]
    for (const [m, p] of routes) expect([m, p, (await call(m, p, m === 'POST' ? {} : undefined, false)).status]).toEqual([m, p, 401])
  })
})

describe('GET /api/versions', () => {
  it('devuelve nodos sin manifiesto, punteros, línea principal y camino de rehacer', async () => {
    const [a, b, c] = await linear()
    deps.store.publish(b.id)
    deps.store.pin(a.id, true)
    deps.store.undo()
    const body = await json(call('GET', '/api/versions'))
    expect(body).toMatchObject({ draftId: b.id, publishedId: b.id, mainLine: [a.id, b.id], redoPath: [c.id] })
    const nodes = body.nodes as Record<string, unknown>[]
    expect(nodes.map((n) => n.id)).toEqual([a.id, b.id, c.id])
    expect(nodes[0]).toMatchObject({ id: a.id, parentId: null, pinned: true, archived: false, hasErrors: false, parentPruned: false, forkDepth: 0, childCount: 1, summary: 'test' })
    expect(typeof nodes[0]!.createdAt).toBe('number')
    expect(nodes[1]).toMatchObject({ fileCount: 2 })
    expect(nodes[0]).not.toHaveProperty('manifest')
    expect(body.limits).toEqual({ historyDepth: 10, maxForkDepth: 10, maxBranches: 20 })
  })

  it('el nivel de bifurcación se mide contra la línea principal actual; la cantidad de hijos sale del almacén', async () => {
    const [a, b] = await linear()
    const fork = await commitSite(deps.store, site('rama'), a.id)
    const levels = async () => {
      const nodes = (await json(call('GET', '/api/versions'))).nodes as Record<string, unknown>[]
      return new Map(nodes.map((n) => [n.id, n]))
    }
    // El borrador está en la rama nueva: ella es el tronco y la continuación vieja pasa a nivel 1.
    let byId = await levels()
    expect(byId.get(a.id)).toMatchObject({ childCount: 2, forkDepth: 0 })
    expect(byId.get(b.id)).toMatchObject({ forkDepth: 1 })
    expect(byId.get(fork.id)).toMatchObject({ forkDepth: 0, childCount: 0 })
    expect(await json(call('GET', `/api/versions/${b.id}`))).toMatchObject({ forkDepth: 1 })
    await call('POST', `/api/versions/${b.id}/goto`)
    byId = await levels()
    expect(byId.get(b.id)).toMatchObject({ forkDepth: 0 })
    expect(byId.get(fork.id)).toMatchObject({ forkDepth: 1 })
  })
})

describe('GET /api/versions/:id', () => {
  it('un nodo con su lista de archivos, páginas y errores', async () => {
    const [, b] = await linear()
    const body = await json(call('GET', `/api/versions/${b.id}`))
    expect(body).toMatchObject({ id: b.id, fileCount: 2, errors: [], pages: ['/', '/about'] })
    expect(body.files).toEqual(['about.html', 'index.html'])
    expect(body).not.toHaveProperty('manifest')
  })
  it('id desconocido → 404', async () => {
    expect((await call('GET', '/api/versions/nada')).status).toBe(404)
  })
})

describe('deshacer, rehacer, ir a', () => {
  it('undo y redo mueven el borrador y devuelven el nuevo', async () => {
    const [, b, c] = await linear()
    const u = await call('POST', '/api/versions/undo')
    expect(u.status).toBe(200)
    expect(await u.json()).toMatchObject({ draft: { id: b.id } })
    expect(deps.store.draft()!.id).toBe(b.id)
    const r = await json(call('POST', '/api/versions/redo'))
    expect(r).toMatchObject({ draft: { id: c.id } })
    expect(deps.store.draft()!.id).toBe(c.id)
  })
  it('ir a una versión archivada → 409 archived; rehacer hacia una → 409 nothing_to_redo', async () => {
    const [, b, c] = await linear()
    await call('POST', '/api/versions/undo')
    expect((await call('POST', `/api/versions/${c.id}/archive`)).status).toBe(409) // lo deshecho no se archiva
    deps.db.prepare('UPDATE version_nodes SET redo_child_id = NULL WHERE id = ?').run(b.id)
    expect((await call('POST', `/api/versions/${c.id}/archive`)).status).toBe(200)
    const go = await call('POST', `/api/versions/${c.id}/goto`)
    expect(go.status).toBe(409)
    expect(await go.json()).toEqual({ error: 'archived' })
    expect(deps.store.draft()!.id).toBe(b.id)
    // Un puntero de rehacer viejo hacia lo archivado no se ofrece ni se sigue.
    deps.db.prepare('UPDATE version_nodes SET redo_child_id = ? WHERE id = ?').run(c.id, b.id)
    expect((await json(call('GET', '/api/versions'))).redoPath).toEqual([])
    expect(await json(call('POST', '/api/versions/redo'))).toEqual({ error: 'nothing_to_redo' })
    expect(deps.store.draft()!.id).toBe(b.id)
  })
  it('sin nada que deshacer o rehacer → 409', async () => {
    const [a] = await linear()
    expect(await json(call('POST', '/api/versions/redo'))).toEqual({ error: 'nothing_to_redo' })
    deps.store.goto(a.id)
    const res = await call('POST', '/api/versions/undo')
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'nothing_to_undo' })
  })
  it('goto mueve el borrador; id desconocido → 404', async () => {
    const [a] = await linear()
    expect(await json(call('POST', `/api/versions/${a.id}/goto`))).toMatchObject({ draft: { id: a.id } })
    expect(deps.store.draft()!.id).toBe(a.id)
    expect((await call('POST', '/api/versions/nada/goto')).status).toBe(404)
  })
})

describe('mientras corre un turno', () => {
  it('lo que mueve el borrador, publica, archiva o poda responde 409 busy y no cambia nada', async () => {
    const [a, b, c] = await linear()
    const fork = await commitSite(deps.store, site('rama'), a.id)
    deps.store.goto(c.id)
    vi.spyOn(deps.engine, 'isRunning').mockReturnValue(true)
    for (const [m, p] of [
      ['POST', '/api/versions/undo'],
      ['POST', '/api/versions/redo'],
      ['POST', `/api/versions/${a.id}/goto`],
      ['POST', `/api/versions/${b.id}/publish`],
      ['POST', `/api/versions/${fork.id}/archive`],
      ['POST', '/api/versions/prune'],
    ] as const) {
      const res = await call(m, p, {})
      expect([p, res.status, await res.json()]).toEqual([p, 409, { error: 'busy' }])
    }
    expect(deps.store.draft()!.id).toBe(c.id)
    expect(deps.store.published()).toBeNull()
    expect(deps.store.get(fork.id)!.archived).toBe(false)
  })
  it('leer, fijar y comparar siguen andando', async () => {
    const [a, b] = await linear()
    vi.spyOn(deps.engine, 'isRunning').mockReturnValue(true)
    expect((await call('GET', '/api/versions')).status).toBe(200)
    expect((await call('POST', `/api/versions/${a.id}/pin`, { on: true })).status).toBe(200)
    expect((await call('GET', `/api/versions/diff?a=${a.id}&b=${b.id}`)).status).toBe(200)
    expect((await call('GET', '/api/versions/prune-preview')).status).toBe(200)
  })
})

describe('publicar', () => {
  it('publica el nodo pedido y el sitio público lo sirve', async () => {
    const [, b] = await linear()
    const res = await call('POST', `/api/versions/${b.id}/publish`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ publishedId: b.id })
    const pub = await app.request('/', { headers: { host: 'mafer.dev' } })
    expect(await pub.text()).toContain('<h1>b</h1>')
  })
  it('un nodo con errores → 409 has_errors y el publicado no cambia', async () => {
    const [a] = await linear()
    deps.store.publish(a.id)
    const broken = await commitSite(deps.store, { 'index.html': '{% if %}roto' })
    expect(broken.hasErrors).toBe(true)
    const res = await call('POST', `/api/versions/${broken.id}/publish`)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'has_errors' })
    expect(deps.store.published()!.id).toBe(a.id)
  })
  it('con `construction` cambia el modo y publica a la vez; sin él, el modo queda como estaba', async () => {
    const [a, b] = await linear()
    expect((await call('POST', `/api/versions/${a.id}/publish`, { construction: true })).status).toBe(200)
    expect([deps.store.published()!.id, deps.settings.get('construction')]).toEqual([a.id, true])
    expect((await call('POST', `/api/versions/${b.id}/publish`)).status).toBe(200)
    expect([deps.store.published()!.id, deps.settings.get('construction')]).toEqual([b.id, true])
    expect((await call('POST', `/api/versions/${a.id}/publish`, { construction: false })).status).toBe(200)
    expect([deps.store.published()!.id, deps.settings.get('construction')]).toEqual([a.id, false])
  })
  it('todo o nada: si algo falla, ni se publica ni cambia el modo', async () => {
    const [a, b] = await linear()
    deps.store.publish(a.id)
    const same = () => expect([deps.store.published()!.id, deps.settings.get('construction')]).toEqual([a.id, false])
    for (const bad of [{ construction: 'no' }, { construction: true, otro: 1 }, []]) {
      expect((await call('POST', `/api/versions/${b.id}/publish`, bad)).status).toBe(400)
      same()
    }
    const broken = await commitSite(deps.store, { 'index.html': '{% if %}roto' })
    expect((await call('POST', `/api/versions/${broken.id}/publish`, { construction: true })).status).toBe(409)
    expect((await call('POST', '/api/versions/nada/publish', { construction: true })).status).toBe(404)
    same()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    // Falla después de haber hecho la otra mitad: el modo, y después publicar.
    for (const half of ['mode', 'publish'] as const) {
      const publish = deps.store.publish.bind(deps.store)
      const set = deps.settings.set.bind(deps.settings)
      const spy =
        half === 'mode'
          ? vi.spyOn(deps.settings, 'set').mockImplementation((...args) => { set(...args); throw new Error('disco') })
          : vi.spyOn(deps.store, 'publish').mockImplementation((id) => { publish(id); throw new Error('disco') })
      expect((await call('POST', `/api/versions/${b.id}/publish`, { construction: true })).status).toBe(500)
      spy.mockRestore()
      same()
    }
  })
  it('id desconocido → 404', async () => {
    expect((await call('POST', '/api/versions/nada/publish')).status).toBe(404)
  })
})

describe('fijar', () => {
  it('fija y desfija', async () => {
    const [a] = await linear()
    expect(await json(call('POST', `/api/versions/${a.id}/pin`, { on: true }))).toEqual({ id: a.id, pinned: true })
    expect(deps.store.get(a.id)!.pinned).toBe(true)
    await call('POST', `/api/versions/${a.id}/pin`, { on: false })
    expect(deps.store.get(a.id)!.pinned).toBe(false)
  })
  it('cuerpo inválido → 400; id desconocido → 404', async () => {
    const [a] = await linear()
    expect((await call('POST', `/api/versions/${a.id}/pin`, { on: 'sí' })).status).toBe(400)
    expect((await call('POST', '/api/versions/nada/pin', { on: true })).status).toBe(404)
  })
})

describe('archivar rama', () => {
  it('desde cualquier nodo de la rama archiva la rama entera hasta su origen', async () => {
    const [a, , c] = await linear()
    const r1 = await commitSite(deps.store, site('r1'), a.id)
    const r2 = await commitSite(deps.store, site('r2'), r1.id)
    deps.store.goto(c.id)
    const res = await call('POST', `/api/versions/${r1.id}/archive`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ archived: [r2.id, r1.id] })
    expect(deps.store.get(r1.id)!.archived).toBe(true)
    expect(deps.store.get(r2.id)!.archived).toBe(true)
    expect(deps.store.get(a.id)!.archived).toBe(false)
  })
  it('la rama del borrador no se archiva: 409 draft_branch', async () => {
    const [a, b] = await linear()
    for (const id of [a.id, b.id]) {
      const res = await call('POST', `/api/versions/${id}/archive`)
      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({ error: 'draft_branch' })
    }
  })
  it('lo deshecho (camino de rehacer) no se archiva: 409 redo_path y nada cambia', async () => {
    const [a, b, c] = await linear()
    deps.store.goto(a.id)
    // Desde a: rehacer lleva a b → c. Ni c (punta) ni b se pueden archivar.
    expect(deps.store.redoPath()).toEqual([b.id, c.id])
    for (const id of [b.id, c.id]) {
      const res = await call('POST', `/api/versions/${id}/archive`)
      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({ error: 'redo_path' })
    }
    expect(deps.store.tree().nodes.some((n) => n.archived)).toBe(false)
    // Una rama que sale de lo deshecho sin tocarlo sí.
    const side = await commitSite(deps.store, site('lado'), b.id)
    // Volver a c y deshacer dos veces deja otra vez rehacer = b → c.
    deps.store.goto(c.id)
    deps.store.undo()
    deps.store.undo()
    expect(deps.store.redoPath()).toEqual([b.id, c.id])
    expect(await json(call('POST', `/api/versions/${side.id}/archive`))).toEqual({ archived: [side.id] })
  })
  it('id desconocido → 404', async () => {
    expect((await call('POST', '/api/versions/nada/archive')).status).toBe(404)
  })
})

describe('comparar', () => {
  it('archivos agregados, quitados y cambiados de a a b', async () => {
    const [a, b] = await linear()
    expect(await json(call('GET', `/api/versions/diff?a=${a.id}&b=${b.id}`))).toEqual({ added: ['about.html'], removed: [], changed: ['index.html'] })
  })
  it('faltan ids → 400; id desconocido → 404', async () => {
    const [a] = await linear()
    expect((await call('GET', `/api/versions/diff?a=${a.id}`)).status).toBe(400)
    expect((await call('GET', `/api/versions/diff?a=${a.id}&b=nada`)).status).toBe(404)
  })
})

describe('poda', () => {
  /** Cadena de `n` versiones desde la raíz. */
  async function chain(n: number): Promise<VNode[]> {
    const out: VNode[] = []
    for (let i = 0; i < n; i++) out.push(await commitSite(deps.store, site(`v${i}`), out.at(-1)?.id ?? null))
    return out
  }

  it('prune-preview cuenta con historyDepth o con ?depth=', async () => {
    await chain(6)
    deps.settings.set('historyDepth', 3)
    expect(await json(call('GET', '/api/versions/prune-preview'))).toMatchObject({ depth: 3, count: 2 })
    const custom = await json(call('GET', '/api/versions/prune-preview?depth=1'))
    expect(custom).toMatchObject({ depth: 1, count: 4 })
    expect((custom.ids as string[]).length).toBe(4)
  })
  it('?depth= fuera de 1–100 → 400', async () => {
    for (const d of ['0', '101', 'x', '2.5']) expect((await call('GET', `/api/versions/prune-preview?depth=${d}`)).status).toBe(400)
  })
  it('prune borra lo que anunció la vista previa y respeta los manifiestos vivos de propuestas', async () => {
    const nodes = await chain(6)
    deps.settings.set('historyDepth', 3)
    // Una propuesta guardada referencia el blob de la versión más vieja: no se puede borrar.
    new ProposalStore(deps.db).create({ title: 'P', rationale: 'r', axes: { typography: 't', structure: 's', color: 'c', tone: 't' }, manifest: { 'index.html': nodes[0]!.manifest['index.html']! }, errors: [] })
    const res = await json(call('POST', '/api/versions/prune'))
    expect(res).toMatchObject({ removedNodes: 2 })
    expect(deps.store.get(nodes[0]!.id)).toBeNull()
    expect(deps.store.getBlob(nodes[0]!.manifest['index.html']!).toString()).toContain('v0')
  })
})
