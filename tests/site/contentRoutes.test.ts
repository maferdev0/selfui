import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createApp, type Deps } from '../../src/server/app.js'
import type { VNode } from '../../src/server/versions/store.js'
import { makeDeps, loginAs } from '../helpers.js'
import { commitSite } from './util.js'

const ADMIN = 'admin.mafer.dev'

let deps: Deps
let app: ReturnType<typeof createApp>
let cookie: string

const call = (method: string, path: string, body?: unknown, extra: Record<string, string> = {}) =>
  app.request(path, {
    method,
    headers: { host: ADMIN, 'content-type': 'application/json', cookie, ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const json = async (res: Response | Promise<Response>) => (await res).json() as Promise<Record<string, unknown>>

const SCHEMA = {
  label: 'Proyectos',
  fields: [
    { name: 'titulo', type: 'text', required: true },
    { name: 'cuerpo', type: 'richtext' },
    { name: 'anio', type: 'number' },
    { name: 'fecha', type: 'date' },
    { name: 'foto', type: 'image' },
    { name: 'enlace', type: 'url' },
    { name: 'destacado', type: 'boolean' },
  ],
}

/** Un sitio con la colección `proyectos` (una entrada) y una portada que la lista. */
async function seed(): Promise<VNode> {
  return commitSite(deps.store, {
    'index.html': '<ul>{% for p in collections.proyectos.entries %}<li>{{ p.titulo }}</li>{% endfor %}</ul>',
    '_collections/proyectos/schema.json': JSON.stringify(SCHEMA),
    '_collections/proyectos/entries/casa-roja.json': JSON.stringify({ titulo: 'Casa roja', anio: 2021, extra: 'se conserva' }),
  })
}

const entryFile = (node: VNode, id: string) => {
  const h = node.manifest[`_collections/proyectos/entries/${id}.json`]
  return h ? (JSON.parse(deps.store.getBlob(h).toString('utf8')) as Record<string, unknown>) : undefined
}
const preview = async (node: VNode) => {
  const { renderPage } = await import('../../src/server/site/render.js')
  return String((await renderPage(node, deps.store, '/', { name: '', url: '' })).body)
}

beforeEach(async () => {
  deps = makeDeps()
  app = createApp(deps)
  cookie = await loginAs(app, deps)
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('GET /api/content', () => {
  it('devuelve las colecciones del borrador con su esquema y sus entradas', async () => {
    const node = await seed()
    const body = await json(call('GET', '/api/content'))
    expect(body.draftId).toBe(node.id)
    expect(body.collections).toEqual([
      {
        name: 'proyectos',
        label: 'Proyectos',
        fields: SCHEMA.fields,
        entries: [{ id: 'casa-roja', titulo: 'Casa roja', cuerpo: '', anio: 2021, fecha: '', foto: '', enlace: '', destacado: null }],
      },
    ])
  })
  it('sin borrador: lista vacía', async () => {
    expect(await json(call('GET', '/api/content'))).toMatchObject({ draftId: null, collections: [] })
  })
  it('exige sesión y no existe en el host público', async () => {
    await seed()
    expect((await call('GET', '/api/content', undefined, { cookie: '' })).status).toBe(401)
    expect((await call('PUT', '/api/content/proyectos/casa-roja', { data: { titulo: 'x' } }, { cookie: '' })).status).toBe(401)
    expect((await call('GET', '/api/content', undefined, { host: 'mafer.dev' })).status).toBe(404)
  })
})

describe('editar una entrada', () => {
  it('crea exactamente un nodo hijo del borrador, con resumen, y deshacer lo revierte', async () => {
    const base = await seed()
    const before = deps.store.tree().nodes.length
    const res = await call('PUT', '/api/content/proyectos/casa-roja', { data: { titulo: 'Casa azul', anio: 2022 } })
    expect(res.status).toBe(200)
    const body = await json(res)
    const after = deps.store.tree().nodes
    expect(after.length).toBe(before + 1)
    const node = deps.store.draft()!
    expect(node.parentId).toBe(base.id)
    expect(node.summary).toBe('Contenido: Proyectos · editar casa-roja')
    expect((body.draft as { id: string }).id).toBe(node.id)
    // Los campos que no vinieron quedan como estaban; lo que no es del esquema no se pierde.
    expect(entryFile(node, 'casa-roja')).toMatchObject({ titulo: 'Casa azul', anio: 2022, extra: 'se conserva' })
    expect(await preview(node)).toContain('<li>Casa azul</li>')

    expect((await call('POST', '/api/versions/undo')).status).toBe(200)
    expect(deps.store.draft()!.id).toBe(base.id)
    expect(await preview(deps.store.draft()!)).toContain('<li>Casa roja</li>')
  })

  it('campo requerido vacío → 422 con el campo, sin nodo nuevo', async () => {
    const base = await seed()
    const res = await call('PUT', '/api/content/proyectos/casa-roja', { data: { titulo: '   ' } })
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'invalid', fields: { titulo: 'required' } })
    expect(deps.store.tree().nodes.length).toBe(1)
    expect(deps.store.draft()!.id).toBe(base.id)
  })

  it('valida cada tipo de campo y rechaza campos ajenos', async () => {
    await seed()
    const bad = async (data: Record<string, unknown>) => {
      const res = await call('PUT', '/api/content/proyectos/casa-roja', { data })
      expect(res.status).toBe(422)
      return ((await res.json()) as { fields: Record<string, string> }).fields
    }
    expect(await bad({ anio: 'dos mil' })).toEqual({ anio: 'invalid' })
    expect(await bad({ fecha: '2021-13-40' })).toEqual({ fecha: 'invalid' })
    expect(await bad({ enlace: 'javascript:alert(1)' })).toEqual({ enlace: 'invalid' })
    expect(await bad({ foto: 'data:image/svg+xml,<svg/>' })).toEqual({ foto: 'invalid' })
    expect(await bad({ destacado: 'sí' })).toEqual({ destacado: 'invalid' })
    expect(await bad({ cuerpo: 5 })).toEqual({ cuerpo: 'invalid' })
    expect(await bad({ otro: 'x' })).toEqual({ otro: 'unknown' })
    const ok = await call('PUT', '/api/content/proyectos/casa-roja', {
      data: { fecha: '2021-05-04', enlace: 'https://ejemplo.com/a', foto: '/img/casa.jpg', destacado: true, anio: null, cuerpo: '<p>hola</p>' },
    })
    expect([ok.status, ok.status === 200 ? null : await ok.json()]).toEqual([200, null])
  })

  it('entrada o colección inexistente → 404', async () => {
    await seed()
    expect((await call('PUT', '/api/content/proyectos/no-existe', { data: { titulo: 'x' } })).status).toBe(404)
    expect((await call('PUT', '/api/content/nada/casa-roja', { data: { titulo: 'x' } })).status).toBe(404)
    expect((await call('POST', '/api/content/nada', { data: { titulo: 'x' } })).status).toBe(404)
    expect((await call('DELETE', '/api/content/proyectos/no-existe')).status).toBe(404)
  })

  it('ids y colecciones que salen del directorio de la colección → 400 o 404, y no escriben nada', async () => {
    const base = await seed()
    const attempts: [string, string, unknown?][] = [
      ['PUT', '/api/content/proyectos/..%2F..%2Fschema', { data: { titulo: 'x' } }],
      ['PUT', '/api/content/proyectos/%2E%2E', { data: { titulo: 'x' } }],
      ['DELETE', '/api/content/proyectos/..%2Fschema'],
      ['DELETE', '/api/content/..%2F..%2Findex.html%23/x'],
      ['POST', '/api/content/proyectos', { id: '../../index', data: { titulo: 'x' } }],
      ['POST', '/api/content/proyectos', { id: '/etc/passwd', data: { titulo: 'x' } }],
      ['POST', '/api/content/proyectos', { id: 'a/b', data: { titulo: 'x' } }],
      ['POST', '/api/content/proyectos', { id: 'nul\u0000', data: { titulo: 'x' } }],
      ['POST', '/api/content/..%2F_partials', { data: { titulo: 'x' } }],
    ]
    for (const [m, p, b] of attempts) {
      const status = (await call(m, p, b)).status
      expect([m, p, [400, 404].includes(status)]).toEqual([m, p, true])
    }
    expect(deps.store.tree().nodes.length).toBe(1)
    expect(deps.store.draft()!.id).toBe(base.id)
  })

  it('mientras corre un turno → 409 busy y no cambia nada', async () => {
    const base = await seed()
    vi.spyOn(deps.engine, 'isRunning').mockReturnValue(true)
    for (const [m, p, b] of [
      ['PUT', '/api/content/proyectos/casa-roja', { data: { titulo: 'x' } }],
      ['POST', '/api/content/proyectos', { data: { titulo: 'x' } }],
      ['DELETE', '/api/content/proyectos/casa-roja'],
    ] as const) {
      const res = await call(m, p, b)
      expect([p, res.status, await res.json()]).toEqual([p, 409, { error: 'busy' }])
    }
    expect(deps.store.tree().nodes.length).toBe(1)
    expect(deps.store.draft()!.id).toBe(base.id)
  })

  it('si un turno arranca mientras se valida, no confirma el nodo', async () => {
    const base = await seed()
    const spy = vi.spyOn(deps.engine, 'isRunning').mockReturnValueOnce(false).mockReturnValue(true)
    const res = await call('PUT', '/api/content/proyectos/casa-roja', { data: { titulo: 'x' } })
    expect(res.status).toBe(409)
    expect(spy).toHaveBeenCalledTimes(2)
    expect(deps.store.draft()!.id).toBe(base.id)
    expect(deps.store.tree().nodes.length).toBe(1)
  })

  it('desde un borrador que no es punta abre una rama; al máximo de ramas → 409 branch_limit', async () => {
    const base = await seed()
    await call('PUT', '/api/content/proyectos/casa-roja', { data: { titulo: 'Uno' } })
    deps.store.goto(base.id)
    deps.settings.set('maxBranches', 1)
    const res = await call('PUT', '/api/content/proyectos/casa-roja', { data: { titulo: 'Dos' } })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'branch_limit' })
    expect(deps.store.draft()!.id).toBe(base.id)
  })

  it('más allá del máximo de bifurcación → 409 fork_depth', async () => {
    const base = await seed()
    await call('PUT', '/api/content/proyectos/casa-roja', { data: { titulo: 'Uno' } })
    deps.store.goto(base.id)
    deps.settings.set('maxForkDepth', 0)
    const res = await call('PUT', '/api/content/proyectos/casa-roja', { data: { titulo: 'Dos' } })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'fork_depth' })
  })

  it('los límites se comprueban antes de validar la entrada y de renderizar', async () => {
    const base = await seed()
    await call('PUT', '/api/content/proyectos/casa-roja', { data: { titulo: 'Uno' } })
    deps.store.goto(base.id)
    expect((await call('PUT', '/api/content/proyectos/casa-roja', { data: { titulo: 12 } })).status).toBe(422)
    deps.settings.set('maxForkDepth', 0)
    const blobs = deps.store.listBlobs().length
    // Un dato inválido daría 422; con el límite alcanzado ni se mira.
    const res = await call('PUT', '/api/content/proyectos/casa-roja', { data: { titulo: 12 } })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'fork_depth' })
    expect(deps.store.listBlobs()).toHaveLength(blobs)
  })
})

describe('agregar y borrar', () => {
  it('POST agrega una entrada con id elegido o derivado del primer campo de texto', async () => {
    await seed()
    const res = await call('POST', '/api/content/proyectos', { data: { titulo: 'Galpón Ñandú', anio: 2019 } })
    expect(res.status).toBe(201)
    expect(await json(res)).toMatchObject({ entry: { id: 'galpon-nandu', titulo: 'Galpón Ñandú', anio: 2019 } })
    const node = deps.store.draft()!
    expect(node.summary).toBe('Contenido: Proyectos · agregar galpon-nandu')
    expect(entryFile(node, 'galpon-nandu')).toEqual({ titulo: 'Galpón Ñandú', cuerpo: '', anio: 2019, fecha: '', foto: '', enlace: '', destacado: null })
    // Mismo título: el id no pisa al existente.
    const again = await json(call('POST', '/api/content/proyectos', { data: { titulo: 'Galpón Ñandú' } }))
    expect((again.entry as { id: string }).id).toBe('galpon-nandu-2')
    const chosen = await call('POST', '/api/content/proyectos', { id: 'mi-id', data: { titulo: 'Otro' } })
    expect(chosen.status).toBe(201)
    expect((await call('POST', '/api/content/proyectos', { id: 'mi-id', data: { titulo: 'Otro' } })).status).toBe(409)
  })

  it('POST con requerido faltante → 422', async () => {
    await seed()
    const res = await call('POST', '/api/content/proyectos', { data: { anio: 2019 } })
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'invalid', fields: { titulo: 'required' } })
  })

  it('DELETE quita la entrada en un nodo nuevo', async () => {
    const base = await seed()
    const res = await call('DELETE', '/api/content/proyectos/casa-roja')
    expect(res.status).toBe(200)
    const node = deps.store.draft()!
    expect(node.parentId).toBe(base.id)
    expect(node.summary).toBe('Contenido: Proyectos · borrar casa-roja')
    expect(entryFile(node, 'casa-roja')).toBeUndefined()
    expect(await preview(node)).toBe('<ul></ul>')
  })

  it('el resumen sigue el idioma de los ajustes', async () => {
    await seed()
    deps.settings.set('locale', 'en')
    await call('DELETE', '/api/content/proyectos/casa-roja')
    expect(deps.store.draft()!.summary).toBe('Content: Proyectos · delete casa-roja')
  })
})
