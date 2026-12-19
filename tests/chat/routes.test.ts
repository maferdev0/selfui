import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createApp } from '../../src/server/app.js'
import type { Deps } from '../../src/server/app.js'
import { sseResponse } from '../../src/server/chat/routes.js'
import type { ChatEvent } from '../../src/server/chat/messages.js'
import type { FakeProvider } from '../../src/server/llm/fake.js'
import { activeStagings } from '../../src/server/tree/staging.js'
import { makeDeps, loginAs } from '../helpers.js'
import { commitSite } from '../site/util.js'

const ADMIN = 'admin.mafer.dev'

let deps: Deps
let fake: FakeProvider
let app: ReturnType<typeof createApp>
let cookie: string

const call = (method: string, path: string, body?: unknown, withCookie = true) =>
  app.request(path, {
    method,
    headers: { host: ADMIN, 'content-type': 'application/json', ...(withCookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

function parseSse(raw: string): ChatEvent[] {
  return raw
    .split('\n\n')
    .filter((chunk) => chunk.startsWith('data: '))
    .map((chunk) => JSON.parse(chunk.slice(6)) as ChatEvent)
}

beforeEach(async () => {
  deps = makeDeps()
  fake = deps.llm.fake!
  app = createApp(deps)
  cookie = await loginAs(app, deps)
  deps.settings.set('currentModel', 'fake:basic')
})
afterEach(async () => {
  deps.engine.stop()
  await deps.engine.idle()
  for (const s of activeStagings()) s.discard()
})

describe('rutas del chat', () => {
  it('exigen sesión y solo existen en el host de admin', async () => {
    for (const [m, p] of [
      ['POST', '/api/chat/send'],
      ['POST', '/api/chat/start'],
      ['POST', '/api/chat/stop'],
      ['POST', '/api/chat/regenerate/x'],
      ['POST', '/api/chat/edit/x'],
      ['POST', '/api/chat/brief/confirm'],
      ['GET', '/api/chat/state'],
      ['GET', '/api/chat/messages'],
      ['GET', '/api/chat/stream'],
    ] as const) {
      expect((await call(m, p, m === 'POST' ? { text: 'x' } : undefined, false)).status).toBe(401)
    }
    const pub = await app.request('/api/chat/state', { headers: { host: 'mafer.dev', cookie } })
    expect(pub.status).toBe(404)
  })

  it('start transmite SSE y deja el primer mensaje; un segundo start → 409', async () => {
    fake.script([{ text: 'Hola, ¿para quién es el sitio?' }])
    const res = await call('POST', '/api/chat/start')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toMatch(/^text\/event-stream/)
    const events = parseSse(await res.text())
    expect(events.filter((e) => e.type === 'text-delta').map((e) => (e as { text: string }).text).join('')).toBe('Hola, ¿para quién es el sitio?')
    expect(events.at(-1)!.type).toBe('done')
    const again = await call('POST', '/api/chat/start')
    expect(again.status).toBe(409)
    expect(await again.json()).toEqual({ error: 'already_started' })
  })

  it('send valida el cuerpo', async () => {
    expect((await call('POST', '/api/chat/send', { text: '   ' })).status).toBe(400)
    expect((await call('POST', '/api/chat/send', { nada: 1 })).status).toBe(400)
  })

  it('send sin modelo → 409 no_model antes de abrir el stream', async () => {
    deps.settings.set('currentModel', null)
    const res = await call('POST', '/api/chat/send', { text: 'hola' })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'no_model' })
    deps.settings.set('currentModel', 'anthropic:claude-opus-5-5')
    expect(await (await call('POST', '/api/chat/send', { text: 'hola' })).json()).toEqual({ error: 'no_model' })
    expect(deps.engine.messages.count()).toBe(0)
  })

  it('tras ir muy atrás, un send que bifurcaría de más → 409 fork_depth sin llamar al modelo; archivando, pasa', async () => {
    deps.engine.conversation.setStage('build')
    const st = deps.store
    const a = await commitSite(st, { 'index.html': 'a' }, null)
    const b = await commitSite(st, { 'index.html': 'b' }, a.id)
    const b1 = await commitSite(st, { 'index.html': 'b1' }, b.id)
    const x = await commitSite(st, { 'index.html': 'x' }, a.id)
    await commitSite(st, { 'index.html': 'x2' }, x.id)
    st.goto(b1.id)
    st.goto(b.id)
    await commitSite(st, { 'index.html': 'nb' }, b.id) // b1 pasa a rama de nivel 1
    deps.settings.set('maxForkDepth', 1)
    expect((await call('POST', `/api/versions/${a.id}/goto`)).status).toBe(200)
    // Un cambio desde a dejaría b1 anidada a 2 niveles.
    const calls = fake.calls.length
    const refused = await call('POST', '/api/chat/send', { text: 'cambiá el título' })
    expect(refused.status).toBe(409)
    expect(await refused.json()).toEqual({ error: 'fork_depth' })
    expect(fake.calls).toHaveLength(calls)
    expect(deps.engine.isRunning()).toBe(false)
    expect((await call('POST', `/api/versions/${b1.id}/archive`)).status).toBe(200)
    fake.script([{ text: 'Listo.' }])
    const ok = await call('POST', '/api/chat/send', { text: 'cambiá el título' })
    expect(ok.status).toBe(200)
    expect(parseSse(await ok.text()).at(-1)).toMatchObject({ type: 'done' })
    expect(fake.calls.length).toBeGreaterThan(calls)
  })

  it('segundo send durante un turno → 409 busy; stop lo corta', async () => {
    fake.script([{ text: Array.from({ length: 400 }, (_, i) => `palabra${i}`).join(' ') }])
    const first = await call('POST', '/api/chat/send', { text: 'hola', attachmentIds: [] })
    expect(first.status).toBe(200)
    const busy = await call('POST', '/api/chat/send', { text: 'otra' })
    expect(busy.status).toBe(409)
    expect(await busy.json()).toEqual({ error: 'busy' })
    expect(await (await call('GET', '/api/chat/state')).json()).toMatchObject({ running: deps.engine.running })
    expect(await (await call('POST', '/api/chat/stop')).json()).toEqual({ stopped: true })
    const events = parseSse(await first.text())
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'aborted' })
    expect(await (await call('POST', '/api/chat/stop')).json()).toEqual({ stopped: false })
  })

  it('el turno termina aunque el cliente se desconecte', async () => {
    deps.engine.conversation.setStage('build')
    deps.engine.conversation.saveStyleGuide('# Manual')
    fake.script([{ tool: 'write_file', input: { path: 'index.html', content: '<p>hola</p>' } }, { text: 'Listo.' }])
    fake.script([{ text: 'Portada' }])
    const res = await call('POST', '/api/chat/send', { text: 'hacé la portada' })
    const reader = res.body!.getReader()
    await reader.read()
    await reader.cancel()
    await deps.engine.idle()
    expect(deps.store.tree().nodes).toHaveLength(1)
    expect(deps.engine.messages.active().at(-1)).toMatchObject({ status: 'complete' })
  })

  it('GET /api/chat/stream: 204 sin turno; con turno, resync y los eventos siguientes', async () => {
    expect((await call('GET', '/api/chat/stream')).status).toBe(204)
    fake.script([{ text: 'una respuesta con varias palabras para engancharse a mitad' }])
    const first = await call('POST', '/api/chat/send', { text: 'hola' })
    const attached = await call('GET', '/api/chat/stream')
    expect(attached.status).toBe(200)
    const [a, b] = await Promise.all([first.text(), attached.text()])
    const late = parseSse(b)
    expect(late[0]).toEqual({ type: 'resync' })
    expect(late.at(-1)).toEqual(parseSse(a).at(-1))
  })

  it('brief: confirmar sin brief → 409; con brief pasa a propuestas', async () => {
    const no = await call('POST', '/api/chat/brief/confirm')
    expect(no.status).toBe(409)
    deps.engine.conversation.saveBrief({ audience: 'Restaurantes de barrio', goal: 'Reservas por teléfono', references: [], tone: 'simple' })
    expect(await (await call('GET', '/api/chat/state')).json()).toEqual({
      stage: 'brief',
      brief: { audience: 'Restaurantes de barrio', goal: 'Reservas por teléfono', references: [], tone: 'simple' },
      briefConfirmed: false,
      styleGuide: null,
      running: null,
      draft: null,
    })
    const ok = await call('POST', '/api/chat/brief/confirm')
    expect(ok.status).toBe(200)
    expect(await ok.json()).toMatchObject({ stage: 'proposals', briefConfirmed: true })
  })

  it('messages pagina con before y limit, e incluye los reemplazados marcados', async () => {
    const ids = Array.from({ length: 5 }, (_, i) => deps.engine.messages.insert({ role: 'user', parts: [{ type: 'text', text: `m${i}` }], status: 'complete' }))
    deps.engine.messages.supersedeFrom(ids[4]!.seq)
    const page1 = (await (await call('GET', '/api/chat/messages?limit=2')).json()) as { messages: { id: string; seq: number; superseded: boolean }[]; hasMore: boolean }
    expect(page1.messages.map((m) => m.id)).toEqual([ids[3]!.id, ids[4]!.id])
    expect(page1.messages[1]!.superseded).toBe(true)
    expect(page1.hasMore).toBe(true)
    const page2 = (await (await call('GET', `/api/chat/messages?limit=10&before=${page1.messages[0]!.seq}`)).json()) as { messages: { id: string }[]; hasMore: boolean }
    expect(page2.messages.map((m) => m.id)).toEqual(ids.slice(0, 3).map((m) => m.id))
    expect(page2.hasMore).toBe(false)
    expect((await call('GET', '/api/chat/messages?limit=0')).status).toBe(400)
    expect((await call('GET', '/api/chat/messages?before=abc')).status).toBe(400)
  })

  it('regenerate y edit: 404 con id inexistente, 409 con destino inválido', async () => {
    expect((await call('POST', '/api/chat/regenerate/nada')).status).toBe(404)
    expect((await call('POST', '/api/chat/edit/nada', { text: 'x' })).status).toBe(404)
    const u = deps.engine.messages.insert({ role: 'user', parts: [{ type: 'text', text: 'hola' }], status: 'complete' })
    expect((await call('POST', `/api/chat/regenerate/${u.id}`)).status).toBe(409)
    expect((await call('POST', `/api/chat/edit/${u.id}`, { text: '' })).status).toBe(400)
    fake.script([{ text: 'Otra respuesta.' }])
    const res = await call('POST', `/api/chat/edit/${u.id}`, { text: 'hola de nuevo' })
    expect(res.status).toBe(200)
    expect(parseSse(await res.text()).at(-1)!.type).toBe('done')
    const a = deps.engine.messages.active().at(-1)!
    fake.script([{ text: 'Y otra.' }])
    const regen = await call('POST', `/api/chat/regenerate/${a.id}`)
    expect(regen.status).toBe(200)
    expect(parseSse(await regen.text()).at(-1)!.type).toBe('done')
  })
})

describe('sseResponse', () => {
  it('un evento por bloque data y comentarios ping mientras espera', async () => {
    async function* slow(): AsyncGenerator<ChatEvent> {
      yield { type: 'text-delta', text: 'a' }
      await new Promise((r) => setTimeout(r, 60))
      yield { type: 'done', messageId: 'm' }
    }
    const raw = await sseResponse(slow(), 10).text()
    expect(raw.startsWith('data: {"type":"text-delta","text":"a"}\n\n')).toBe(true)
    expect(raw).toContain(': ping\n\n')
    expect(raw.endsWith('data: {"type":"done","messageId":"m"}\n\n')).toBe(true)
  })

})

describe('estado de la conversación', () => {
  it('state informa el borrador: id, resumen, errores y páginas', async () => {
    const blob = (text: string) => deps.store.putBlob(Buffer.from(text))
    const node = deps.store.commit({
      parentId: null,
      manifest: { 'index.html': blob('<h1>Hola</h1>'), 'contacto/index.html': blob('<h1>C</h1>'), 'sobre.html': blob('<h1>S</h1>'), '_partials/x.liquid': blob('x'), 'styles.css': blob('') },
      summary: 'Primera versión',
      errors: ['index.html: falta algo'],
    })
    const state = (await (await call('GET', '/api/chat/state')).json()) as { draft: unknown }
    expect(state.draft).toEqual({
      id: node.id,
      summary: 'Primera versión',
      createdAt: node.createdAt,
      hasErrors: true,
      errors: ['index.html: falta algo'],
      pages: ['/', '/contacto', '/sobre'],
    })
  })
})
