import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createApp, type Deps } from '../src/server/app.js'
import type { ChatEvent } from '../src/server/chat/messages.js'
import { buildSystemPrompt } from '../src/server/chat/prompt.js'
import type { FakeProvider } from '../src/server/llm/fake.js'
import { ProposalStore, MAX_PROPOSALS } from '../src/server/proposals/store.js'
import { createPreviewToken } from '../src/server/site/previewToken.js'
import { activeStagings, Staging } from '../src/server/tree/staging.js'
import { prune, liveExtraManifests } from '../src/server/versions/prune.js'
import { makeDeps, loginAs } from './helpers.js'
import { commitSite } from './site/util.js'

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
const get = (path: string, withCookie = true) => call('GET', path, undefined, withCookie)

function parseSse(raw: string): ChatEvent[] {
  return raw
    .split('\n\n')
    .filter((chunk) => chunk.startsWith('data: '))
    .map((chunk) => JSON.parse(chunk.slice(6)) as ChatEvent)
}

async function collect(events: AsyncIterable<ChatEvent>): Promise<ChatEvent[]> {
  const out: ChatEvent[] = []
  for await (const e of events) out.push(e)
  return out
}

const toolEnds = (events: ChatEvent[]) => events.filter((e): e is Extract<ChatEvent, { type: 'tool-end' }> => e.type === 'tool-end')
const toolNames = (i: number) => (fake.calls[i]!.tools ?? []).map((t) => t.name).sort()
const promptOf = (i: number) => JSON.stringify(fake.calls[i]!.prompt)

const axes = (n: string) => ({ typography: `tipografía ${n}`, structure: `estructura ${n}`, color: `color ${n}`, tone: `tono ${n}` })
function proposal(title: string, files: Record<string, string> = { 'index.html': `<h1>${title}</h1>` }) {
  return { title, rationale: `Porque el brief pide ${title}`, axes: axes(title), files: Object.entries(files).map(([path, content]) => ({ path, content })) }
}

/** Un turno en la etapa actual en el que el modelo llama `create_proposal` con cada entrada. */
async function proposalsTurn(inputs: unknown[], text = 'Mostrame propuestas'): Promise<ChatEvent[]> {
  fake.script([...inputs.map((input) => ({ tool: 'create_proposal', input })), { text: 'Ahí van.' }])
  return collect(deps.engine.send({ text, attachmentIds: [] }))
}

function toProposals() {
  deps.engine.conversation.setStage('proposals')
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

describe('create_proposal', () => {
  it('solo existe en la etapa proposals', async () => {
    fake.script([{ tool: 'create_proposal', input: proposal('A') }, { text: 'No pude.' }])
    const briefEvents = await collect(deps.engine.send({ text: 'propuestas ya', attachmentIds: [] }))
    expect(toolNames(0)).not.toContain('create_proposal')
    expect(toolEnds(briefEvents)[0]!.error).toContain('create_proposal')

    toProposals()
    fake.script([{ text: 'Ok.' }])
    await collect(deps.engine.send({ text: 'hola', attachmentIds: [] }))
    expect(toolNames(fake.calls.length - 1)).toEqual(['create_proposal', 'list_files', 'read_file'])

    deps.engine.conversation.setStage('build')
    fake.script([{ text: 'Ok.' }])
    await collect(deps.engine.send({ text: 'hola', attachmentIds: [] }))
    expect(toolNames(fake.calls.length - 1)).not.toContain('create_proposal')
    expect(deps.engine.proposals.list()).toEqual([])
  })

  it('guarda la propuesta finalizada en la ronda actual sin crear nodos', async () => {
    toProposals()
    const events = await proposalsTurn([proposal('Editorial', { 'index.html': '<link rel="stylesheet" href="/assets/site.css"><h1>Hola</h1>', 'styles.css': '@import "tailwindcss";' })])
    const [p] = deps.engine.proposals.list()
    expect(p).toMatchObject({ round: 1, title: 'Editorial', rationale: 'Porque el brief pide Editorial', axes: axes('Editorial'), errors: [], used: false })
    expect(Object.keys(p!.manifest)).toEqual(['_derived/site.css', 'index.html', 'styles.css'])
    expect(deps.store.getBlob(p!.manifest['index.html']!).toString()).toContain('<h1>Hola</h1>')
    expect(toolEnds(events)[0]).toMatchObject({ output: { id: p!.id, round: 1, errors: [] } })
    expect(toolEnds(events)[0]!.error).toBeUndefined()
    expect(events).toContainEqual({ type: 'proposal', proposal: expect.objectContaining({ id: p!.id, title: 'Editorial' }) })
    expect(deps.store.tree().nodes).toEqual([])
    expect(events.at(-1)!.type).toBe('done')
  })

  it('sin index.html → error y no guarda nada', async () => {
    toProposals()
    const events = await proposalsTurn([proposal('Sin portada', { 'about.html': '<p>x</p>' })])
    expect(toolEnds(events)[0]!.error).toMatch(/index\.html/)
    expect(deps.engine.proposals.list()).toEqual([])
  })

  it('rutas inválidas, duplicadas o archivos demasiado grandes → error sin guardar', async () => {
    toProposals()
    const big = 'é'.repeat(1_100_000)
    const events = await proposalsTurn([
      proposal('Escape', { 'index.html': 'x', '../fuera.html': 'x' }),
      proposal('Reservada', { 'index.html': 'x', '_derived/site.css': 'x' }),
      { ...proposal('Duplicada'), files: [{ path: 'index.html', content: 'a' }, { path: './index.html', content: 'b' }] },
      proposal('Pesada', { 'index.html': big }),
    ])
    const ends = toolEnds(events)
    expect(ends.map((e) => e.error)).toEqual([
      expect.stringMatching(/sale del árbol/),
      expect.stringMatching(/reservado/),
      expect.stringMatching(/repetid/),
      expect.stringMatching(/bytes/),
    ])
    expect(deps.engine.proposals.list()).toEqual([])
  })

  it('con errores de plantilla se guarda con sus errores y el modelo los recibe', async () => {
    toProposals()
    const events = await proposalsTurn([proposal('Rota', { 'index.html': '{% if %}' })])
    const [p] = deps.engine.proposals.list()
    expect(p!.errors.length).toBeGreaterThan(0)
    const out = toolEnds(events)[0]!.output as { id: string; errors: string[]; note: string }
    expect(out.id).toBe(p!.id)
    expect(out.errors).toEqual(p!.errors)
    expect(out.note).toMatch(/errores/)
    // El modelo la ve como resultado de herramienta en la llamada siguiente del mismo turno.
    expect(promptOf(1)).toContain(p!.errors[0]!.slice(0, 15))
  })
})

describe('API de propuestas', () => {
  it('exigen sesión y solo existen en el host de admin', async () => {
    for (const [m, p] of [
      ['GET', '/api/proposals'],
      ['POST', '/api/proposals/x/use'],
      ['POST', '/api/proposals/more'],
      ['POST', '/api/chat/redesign'],
    ] as const) {
      expect((await call(m, p, m === 'POST' ? {} : undefined, false)).status, p).toBe(401)
    }
    expect((await app.request('/api/proposals', { headers: { host: 'mafer.dev', cookie } })).status).toBe(404)
  })

  it('GET /api/proposals agrupa por ronda', async () => {
    toProposals()
    await proposalsTurn([proposal('A'), proposal('B')])
    deps.engine.proposals.newRound()
    await proposalsTurn([proposal('C')])
    const body = (await (await get('/api/proposals')).json()) as {
      round: number
      rounds: { round: number; proposals: { id: string; round: number; title: string; rationale: string; axes: unknown; errors: string[]; used: boolean; createdAt: number }[] }[]
    }
    expect(body.round).toBe(2)
    expect(body.rounds.map((r) => [r.round, r.proposals.map((p) => p.title)])).toEqual([
      [1, ['A', 'B']],
      [2, ['C']],
    ])
    expect(body.rounds[0]!.proposals[0]).toEqual({
      id: expect.any(String),
      round: 1,
      title: 'A',
      rationale: 'Porque el brief pide A',
      axes: axes('A'),
      errors: [],
      used: false,
      createdAt: expect.any(Number),
    })
  })

  it('vista previa con token propio de la propuesta, en sandbox y sin sesión', async () => {
    toProposals()
    await proposalsTurn([proposal('A', { 'index.html': '<a href="/b">b</a>', 'b.html': 'B', '_partials/x.html': 'p' })])
    const [p] = deps.engine.proposals.list()
    expect((await get(`/api/preview-token?proposal=${p!.id}`, false)).status).toBe(401)
    expect((await get('/api/preview-token?proposal=nada')).status).toBe(400)
    expect((await get(`/api/preview-token?proposal=${p!.id}&node=${p!.id}`)).status).toBe(400)
    const r = await get(`/api/preview-token?proposal=${p!.id}`)
    expect(r.status).toBe(200)
    expect(r.headers.get('cache-control')).toBe('no-store')
    const { token } = (await r.json()) as { token: string }
    const prefix = `/proposal/${token}/${p!.id}`
    const page = await app.request(`${prefix}/`, { headers: { host: ADMIN } })
    expect(page.status).toBe(200)
    expect(await page.text()).toBe(`<a href="${prefix}/b">b</a>`)
    expect(page.headers.get('content-security-policy')).toMatch(/^sandbox allow-scripts allow-forms;/)
    expect(page.headers.get('set-cookie')).toBeNull()
    expect(await (await app.request(`${prefix}/b`, { headers: { host: ADMIN } })).text()).toBe('B')
    expect((await app.request(`${prefix}/_partials/x.html`, { headers: { host: ADMIN } })).status).toBe(404)
    expect((await app.request(`${prefix}/`, { headers: { host: 'mafer.dev' } })).status).toBe(404)
  })

  it('un token de nodo no abre una propuesta ni al revés; token vencido → 404', async () => {
    const node = await commitSite(deps.store, { 'index.html': 'nodo' })
    toProposals()
    await proposalsTurn([proposal('A')])
    const [p] = deps.engine.proposals.list()
    const nodeTokenForP = createPreviewToken(deps.masterKey, { kind: 'node', id: p!.id }).token
    const propTokenForNode = createPreviewToken(deps.masterKey, { kind: 'proposal', id: node.id }).token
    const expired = createPreviewToken(deps.masterKey, { kind: 'proposal', id: p!.id }, Date.now() - 2 * 60 * 60 * 1000).token
    for (const url of [`/proposal/${nodeTokenForP}/${p!.id}/`, `/preview/${propTokenForNode}/${node.id}/`, `/proposal/${expired}/${p!.id}/`, `/proposal/x/${p!.id}/`]) {
      expect((await app.request(url, { headers: { host: ADMIN, cookie } })).status, url).toBe(404)
    }
    const ok = createPreviewToken(deps.masterKey, { kind: 'proposal', id: p!.id }).token
    expect((await app.request(`/proposal/${ok}/${p!.id}/`, { headers: { host: ADMIN } })).status).toBe(200)
  })

  it('use crea el nodo, pasa a build, deja el manual nulo y transmite el turno de save_style_guide', async () => {
    toProposals()
    await proposalsTurn([proposal('Editorial'), proposal('Brutalista')])
    const [, p] = deps.engine.proposals.list()
    const calls = fake.calls.length
    fake.script([{ text: 'Primero el manual.' }])
    const res = await call('POST', `/api/proposals/${p!.id}/use`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toMatch(/^text\/event-stream/)
    const events = parseSse(await res.text())
    const node = deps.store.draft()!
    expect(node).toMatchObject({ parentId: null, summary: 'Propuesta: Brutalista', hasErrors: false })
    expect(node.manifest).toEqual(p!.manifest)
    expect(events[0]).toMatchObject({ type: 'node', node: { id: node.id } })
    expect(events).toContainEqual({ type: 'stage', stage: 'build' })
    expect(events.at(-1)!.type).toBe('done')
    expect(deps.engine.state()).toMatchObject({ stage: 'build', styleGuide: null })
    expect(deps.engine.proposals.get(p!.id)!.used).toBe(true)
    // El turno lo dispara una nota de sistema, no un mensaje del usuario.
    const msgs = deps.engine.messages.active()
    expect(msgs.slice(-2).map((m) => m.role)).toEqual(['system', 'assistant'])
    expect(JSON.stringify(msgs.at(-2)!.parts)).toContain('save_style_guide')
    expect(toolNames(calls)).toContain('save_style_guide')
    expect(promptOf(calls)).toContain('primera acción es `save_style_guide`')
    expect(promptOf(calls)).toContain('Brutalista')
    expect(deps.store.tree().nodes).toHaveLength(1)
  })

  it('el turno tras use guarda el manual con save_style_guide', async () => {
    toProposals()
    await proposalsTurn([proposal('A')])
    const [p] = deps.engine.proposals.list()
    fake.script([{ tool: 'save_style_guide', input: { markdown: '# Manual\n\nSerif de transición.' } }, { text: 'Listo el manual.' }])
    await (await call('POST', `/api/proposals/${p!.id}/use`)).text()
    expect(deps.engine.state().styleGuide).toBe('# Manual\n\nSerif de transición.')
  })

  it('use: 404 si no existe, 409 con errores, fuera de etapa o sin modelo; nada cambia', async () => {
    expect((await call('POST', '/api/proposals/nada/use')).status).toBe(404)
    toProposals()
    await proposalsTurn([proposal('Rota', { 'index.html': '{% if %}' }), proposal('Sana')])
    const [rota, sana] = deps.engine.proposals.list()
    const bad = await call('POST', `/api/proposals/${rota!.id}/use`)
    expect(bad.status).toBe(409)
    expect(await bad.json()).toEqual({ error: 'has_errors' })
    deps.settings.set('currentModel', null)
    const noModel = await call('POST', `/api/proposals/${sana!.id}/use`)
    expect(await noModel.json()).toEqual({ error: 'no_model' })
    deps.settings.set('currentModel', 'fake:basic')
    deps.engine.conversation.setStage('build')
    const wrong = await call('POST', `/api/proposals/${sana!.id}/use`)
    expect(wrong.status).toBe(409)
    expect(await wrong.json()).toEqual({ error: 'wrong_stage' })
    expect(deps.store.tree().nodes).toEqual([])
    expect(deps.engine.proposals.get(sana!.id)!.used).toBe(false)
  })

  it('more conserva las anteriores, sube la ronda y el prompt exige diferir de las existentes', async () => {
    toProposals()
    await proposalsTurn([proposal('Editorial'), proposal('Brutalista')])
    const calls = fake.calls.length
    fake.script([{ tool: 'create_proposal', input: proposal('Suiza') }, { text: 'Otra más.' }])
    const res = await call('POST', '/api/proposals/more', { note: 'algo más cálido' })
    expect(res.status).toBe(200)
    expect(parseSse(await res.text()).at(-1)!.type).toBe('done')
    const list = deps.engine.proposals.list()
    expect(list.map((p) => [p.round, p.title])).toEqual([
      [1, 'Editorial'],
      [1, 'Brutalista'],
      [2, 'Suiza'],
    ])
    expect(deps.engine.proposals.currentRound()).toBe(2)
    const prompt = promptOf(calls)
    for (const s of ['Editorial', 'Brutalista', 'tipografía Editorial', 'estructura Brutalista', 'color Editorial', 'tono Brutalista']) expect(prompt).toContain(s)
    expect(prompt).toMatch(/diferir/)
    expect(prompt).toContain('algo más cálido')
    expect(toolNames(calls)).toContain('create_proposal')
    expect((await call('POST', '/api/proposals/more', { note: 5 })).status).toBe(400)
  })

  it('more fuera de la etapa proposals → 409', async () => {
    const r = await call('POST', '/api/proposals/more', {})
    expect(r.status).toBe(409)
    expect(await r.json()).toEqual({ error: 'wrong_stage' })
  })

  it('redesign desde brief → 409; desde build vuelve a proposals conservando sitio y manual', async () => {
    const r = await call('POST', '/api/chat/redesign')
    expect(r.status).toBe(409)
    expect(await r.json()).toEqual({ error: 'wrong_stage' })
    const n1 = await commitSite(deps.store, { 'index.html': 'sitio' })
    deps.engine.conversation.setStage('build')
    deps.engine.conversation.saveStyleGuide('# Viejo')
    const ok = await call('POST', '/api/chat/redesign')
    expect(ok.status).toBe(200)
    expect(await ok.json()).toMatchObject({ stage: 'proposals' })
    expect(deps.engine.state()).toMatchObject({ stage: 'proposals', styleGuide: '# Viejo' })
    expect(deps.store.draft()!.id).toBe(n1.id)
  })

  it('use tras rediseño cuelga del borrador, abre rama y reemplaza el manual', async () => {
    const n1 = await commitSite(deps.store, { 'index.html': 'uno' })
    const n2 = await commitSite(deps.store, { 'index.html': 'dos' })
    deps.engine.conversation.setStage('build')
    deps.engine.conversation.saveStyleGuide('# Viejo')
    await (await call('POST', '/api/chat/redesign')).json()
    await proposalsTurn([proposal('Nueva')])
    const [p] = deps.engine.proposals.list()
    deps.store.goto(n1.id)
    expect(deps.store.tips().map((t) => t.id)).toEqual([n2.id])
    fake.script([{ text: 'Manual nuevo enseguida.' }])
    await (await call('POST', `/api/proposals/${p!.id}/use`)).text()
    const node = deps.store.draft()!
    expect(node.parentId).toBe(n1.id)
    expect(deps.store.tips().map((t) => t.id).sort()).toEqual([n2.id, node.id].sort())
    expect(deps.engine.state()).toMatchObject({ stage: 'build', styleGuide: null })
  })

  it('use que excede el límite de ramas o de bifurcación → 409 con código y sin cambios', async () => {
    const n1 = await commitSite(deps.store, { 'index.html': 'uno' })
    await commitSite(deps.store, { 'index.html': 'dos' })
    deps.engine.conversation.setStage('build')
    await (await call('POST', '/api/chat/redesign')).json()
    await proposalsTurn([proposal('Nueva')])
    const [p] = deps.engine.proposals.list()
    deps.store.goto(n1.id)
    deps.settings.set('maxBranches', 1)
    const limit = await call('POST', `/api/proposals/${p!.id}/use`)
    expect(limit.status).toBe(409)
    expect(await limit.json()).toEqual({ error: 'branch_limit' })
    deps.settings.set('maxBranches', 20)
    deps.settings.set('maxForkDepth', 0)
    const depth = await call('POST', `/api/proposals/${p!.id}/use`)
    expect(depth.status).toBe(409)
    expect(await depth.json()).toEqual({ error: 'fork_depth' })
    expect(deps.store.tree().nodes).toHaveLength(2)
    expect(deps.engine.state().stage).toBe('proposals')
    expect(deps.engine.isRunning()).toBe(false)
  })

  it('use, more y redesign → 409 busy mientras corre un turno', async () => {
    toProposals()
    await proposalsTurn([proposal('A')])
    const [p] = deps.engine.proposals.list()
    fake.script([{ text: Array.from({ length: 400 }, (_, i) => `palabra${i}`).join(' ') }])
    const running = await call('POST', '/api/chat/send', { text: 'hola' })
    for (const path of [`/api/proposals/${p!.id}/use`, '/api/proposals/more', '/api/chat/redesign']) {
      const r = await call('POST', path, {})
      expect(r.status, path).toBe(409)
      expect(await r.json()).toEqual({ error: 'busy' })
    }
    deps.engine.stop()
    await running.text()
    expect(deps.store.tree().nodes).toEqual([])
  })
})

describe('poda y límite de propuestas', () => {
  it('los blobs de propuestas y de áreas temporales sobreviven a prune', async () => {
    toProposals()
    await proposalsTurn([proposal('A', { 'index.html': '<p>solo en la propuesta</p>' })])
    const [p] = deps.engine.proposals.list()
    const staging = new Staging(deps.store, null)
    staging.write('pendiente.html', Buffer.from('solo en el área temporal'))
    const pending = staging.manifest()['pendiente.html']!
    const r = prune(deps.store, 10, liveExtraManifests(deps))
    expect(r.removedBlobs).toBe(0)
    for (const h of [...Object.values(p!.manifest), pending]) expect(deps.store.listBlobs()).toContain(h)
    staging.discard()
    deps.engine.proposals.delete(p!.id)
    expect(prune(deps.store, 10, liveExtraManifests(deps)).removedBlobs).toBeGreaterThan(0)
    expect(deps.store.listBlobs()).not.toContain(p!.manifest['index.html'])
  })

  it(`guarda como máximo ${MAX_PROPOSALS}: borra las más viejas sin usar de rondas anteriores`, () => {
    const store = new ProposalStore(deps.db)
    const make = (title: string) => store.create({ title, rationale: 'r', axes: axes(title), manifest: {}, errors: [] })
    const first = Array.from({ length: 12 }, (_, i) => make(`r1-${i}`))
    store.markUsed(first[0]!.id)
    store.newRound()
    const second = Array.from({ length: 3 }, (_, i) => make(`r2-${i}`))
    const titles = store.list().map((p) => p.title)
    expect(titles).toHaveLength(12)
    expect(titles).toEqual(['r1-0', ...first.slice(4).map((p) => p.title), ...second.map((p) => p.title)])
    // Si todas las anteriores están usadas o son de la ronda actual, no se borra nada más.
    for (let i = 0; i < 12; i++) make(`r2-extra-${i}`)
    expect(store.list().filter((p) => p.round === 2)).toHaveLength(15)
    expect(store.list().map((p) => p.title)).toContain('r1-0')
  })

  it('newRound no deja rondas vacías', () => {
    const store = new ProposalStore(deps.db)
    expect(store.currentRound()).toBe(1)
    store.newRound()
    expect(store.currentRound()).toBe(1)
    store.create({ title: 'a', rationale: 'r', axes: axes('a'), manifest: {}, errors: [] })
    store.newRound()
    store.newRound()
    expect(store.currentRound()).toBe(2)
  })
})

describe('prompt de la etapa proposals', () => {
  const base = { stage: 'proposals' as const, brief: null, styleGuide: null, fileList: [], draftId: null }
  it('lista las propuestas existentes con sus ejes y exige que las nuevas difieran', () => {
    const p = buildSystemPrompt({ ...base, locale: 'es', proposals: [{ round: 1, title: 'Editorial', axes: axes('Editorial') }] })
    expect(p).toContain('Editorial')
    expect(p).toContain('tipografía Editorial')
    expect(p).toMatch(/difer/)
    expect(p).toContain('index.html')
    const en = buildSystemPrompt({ ...base, locale: 'en', proposals: [{ round: 1, title: 'Editorial', axes: axes('Editorial') }] })
    expect(en).toMatch(/differ/)
    expect(buildSystemPrompt({ ...base, locale: 'es', proposals: [] })).not.toContain('Propuestas existentes')
  })
})
