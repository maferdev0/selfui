import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { tool } from 'ai'
import { z } from 'zod'
import { makeDeps } from '../helpers.js'
import { commitSite } from '../site/util.js'
import type { Deps } from '../../src/server/app.js'
import { Engine, BusyError, NoModelError, ConflictError } from '../../src/server/chat/engine.js'
import type { ChatEvent } from '../../src/server/chat/messages.js'
import { buildSystemPrompt } from '../../src/server/chat/prompt.js'
import { FakeProvider } from '../../src/server/llm/fake.js'
import { activeStagings, Staging } from '../../src/server/tree/staging.js'
import { BranchLimitError, ForkDepthError } from '../../src/server/versions/store.js'

let deps: Deps
let engine: Engine
let fake: FakeProvider

beforeEach(() => {
  deps = makeDeps()
  engine = deps.engine
  fake = deps.llm.fake!
  deps.settings.set('currentModel', 'fake:basic')
})
afterEach(async () => {
  engine.stop()
  await engine.idle()
  for (const s of activeStagings()) s.discard()
})

async function collect(events: AsyncIterable<ChatEvent>): Promise<ChatEvent[]> {
  const out: ChatEvent[] = []
  for await (const e of events) out.push(e)
  return out
}

const text = (events: ChatEvent[]) =>
  events
    .filter((e): e is Extract<ChatEvent, { type: 'text-delta' }> => e.type === 'text-delta')
    .map((e) => e.text)
    .join('')
const lastAssistant = () => engine.messages.active().filter((m) => m.role === 'assistant').at(-1)!
const promptOf = (i: number) => JSON.stringify(fake.calls[i]!.prompt)
/** Prompt de la última llamada del turno (la del resumen no lleva herramientas). */
const lastPrompt = () => {
  for (let i = fake.calls.length - 1; i >= 0; i--) if (fake.calls[i]!.tools?.length) return promptOf(i)
  throw new Error('sin llamadas con herramientas')
}

function toBuild(styleGuide = '# Manual\n\nFraunces y Work Sans; nada de violeta.') {
  engine.conversation.setStage('build')
  if (styleGuide) engine.conversation.saveStyleGuide(styleGuide)
}

/** Un turno de desarrollo que escribe `files` y cierra con un resumen guionado. */
async function buildTurn(files: Record<string, string>, summary = 'Cambios de prueba', userText = 'Hacé cambios') {
  fake.script([...Object.entries(files).map(([path, content]) => ({ tool: 'write_file', input: { path, content } })), { text: 'Listo.' }])
  fake.script([{ text: summary }])
  return collect(engine.send({ text: userText, attachmentIds: [] }))
}

describe('start', () => {
  it('produce el primer mensaje del asistente en etapa brief', async () => {
    fake.script([{ text: 'Hola. ¿Para quién es el sitio?' }])
    const events = await collect(engine.start())
    expect(text(events)).toBe('Hola. ¿Para quién es el sitio?')
    const done = events.at(-1)!
    expect(done.type).toBe('done')
    const msgs = engine.messages.active()
    expect(msgs.map((m) => m.role)).toEqual(['system', 'assistant'])
    expect(msgs[1]).toMatchObject({ status: 'complete', model: 'fake:basic', parts: [{ type: 'text', text: 'Hola. ¿Para quién es el sitio?' }] })
    expect(done).toEqual({ type: 'done', messageId: msgs[1]!.id })
    expect(fake.calls[0]!.tools?.map((t) => t.name).sort()).toEqual(['fetch_url', 'list_files', 'read_file', 'save_brief'])
    expect(promptOf(0)).toContain('Etapa actual: brief')
    expect(fake.calls[0]!.providerOptions).toMatchObject({ fake: { effort: 'medium' } })
    expect(engine.running).toBeNull()
  })

  it('no actúa si ya hay mensajes', async () => {
    fake.script([{ text: 'Hola.' }])
    await collect(engine.start())
    expect(() => engine.start()).toThrow(ConflictError)
  })

  it('sin modelo elegido o sin clave del proveedor → NoModelError', () => {
    deps.settings.set('currentModel', null)
    expect(() => engine.start()).toThrow(NoModelError)
    deps.settings.set('currentModel', 'openai:gpt-5.5')
    expect(() => engine.send({ text: 'hola', attachmentIds: [] })).toThrow(NoModelError)
    expect(engine.messages.active()).toEqual([])
  })
})

describe('brief', () => {
  it('save_brief emite brief-pending y la etapa cambia solo con confirmBrief', async () => {
    const brief = { audience: 'Familias que buscan colegio', goal: 'Que agenden una visita', references: [], tone: 'cercano' }
    fake.script([{ tool: 'save_brief', input: brief }, { text: '¿Lo confirmás?' }])
    const events = await collect(engine.send({ text: 'Eso es todo', attachmentIds: [] }))
    expect(events).toContainEqual({ type: 'brief-pending', brief })
    expect(events).toContainEqual(expect.objectContaining({ type: 'tool-end', output: expect.objectContaining({ saved: true }) }))
    expect(engine.conversation.state()).toMatchObject({ stage: 'brief', briefConfirmed: false })
    engine.confirmBrief()
    expect(engine.conversation.state()).toMatchObject({ stage: 'proposals', briefConfirmed: true })
  })

  it('el modelo no puede escribir archivos en etapa brief', async () => {
    fake.script([{ tool: 'write_file', input: { path: 'index.html', content: 'x' } }, { text: 'No pude.' }])
    const events = await collect(engine.send({ text: 'Escribí el sitio ya', attachmentIds: [] }))
    expect(events).toContainEqual(expect.objectContaining({ type: 'tool-end', error: expect.stringContaining('write_file') }))
    expect(events.some((e) => e.type === 'node')).toBe(false)
    expect(deps.store.tree().nodes).toEqual([])
  })
})

describe('turnos de desarrollo', () => {
  it('turno que escribe archivos cierra exactamente un nodo', async () => {
    toBuild()
    const events = await buildTurn({ 'index.html': '<h1>Hola</h1>', 'styles.css': '@import "tailwindcss";' }, 'Portada con saludo')
    const nodes = events.filter((e) => e.type === 'node')
    expect(nodes).toHaveLength(1)
    const tree = deps.store.tree()
    expect(tree.nodes).toHaveLength(1)
    const node = tree.nodes[0]!
    expect(tree.draftId).toBe(node.id)
    expect(node).toMatchObject({ parentId: null, summary: 'Portada con saludo', hasErrors: false })
    expect(Object.keys(node.manifest)).toEqual(['_derived/site.css', 'index.html', 'styles.css'])
    const msg = engine.messages.active().at(-1)!
    expect(node.messageId).toBe(msg.id)
    expect(msg).toMatchObject({ role: 'assistant', status: 'complete', nodeId: node.id })
    expect(msg.parts).toEqual([
      { type: 'tool', id: expect.any(String), name: 'write_file', input: { path: 'index.html', content: '<h1>Hola</h1>' }, output: { path: 'index.html', bytes: 13 } },
      { type: 'tool', id: expect.any(String), name: 'write_file', input: { path: 'styles.css', content: '@import "tailwindcss";' }, output: expect.any(Object) },
      { type: 'text', text: 'Listo.' },
    ])
    expect(events.map((e) => e.type)).toEqual(expect.arrayContaining(['tool-start', 'tool-end', 'node', 'done']))
    expect(events.findIndex((e) => e.type === 'node')).toBeLessThan(events.findIndex((e) => e.type === 'done'))
    expect(activeStagings()).toEqual([])
  })

  it('el resumen se recorta a 80 caracteres y una línea', async () => {
    toBuild()
    await buildTurn({ 'index.html': '<p>a</p>' }, `"${'x'.repeat(120)}"\nsegunda línea`)
    const summary = deps.store.draft()!.summary
    expect(summary.length).toBeLessThanOrEqual(80)
    expect(summary).not.toContain('\n')
    expect(summary.startsWith('xxx')).toBe(true)
  })

  it('si el resumen falla, se deriva de los archivos cambiados', async () => {
    toBuild()
    fake.script([{ tool: 'write_file', input: { path: 'contacto.html', content: '<p>c</p>' } }, { text: 'Listo.' }])
    const events = await collect(engine.send({ text: 'Agregá contacto', attachmentIds: [] }))
    expect(events.at(-1)!.type).toBe('done')
    expect(deps.store.draft()!.summary).toContain('contacto.html')
  })

  it('turno sin escrituras no crea nodo', async () => {
    toBuild()
    fake.script([{ tool: 'list_files', input: {} }, { text: 'No hay archivos todavía.' }])
    const events = await collect(engine.send({ text: '¿Qué hay?', attachmentIds: [] }))
    expect(events.some((e) => e.type === 'node')).toBe(false)
    expect(deps.store.tree().nodes).toEqual([])
    expect(fake.calls).toHaveLength(2) // sin llamada de resumen
    expect(engine.messages.active().at(-1)).toMatchObject({ status: 'complete', nodeId: null })
  })

  it('sin manual de estilo la escritura falla y no hay nodo', async () => {
    toBuild('')
    fake.script([{ tool: 'write_file', input: { path: 'index.html', content: 'x' } }, { text: 'Primero el manual.' }])
    const events = await collect(engine.send({ text: 'Dale', attachmentIds: [] }))
    expect(events).toContainEqual(expect.objectContaining({ type: 'tool-end', error: 'Primero llamá save_style_guide' }))
    expect(deps.store.tree().nodes).toEqual([])
    expect(promptOf(0)).toContain('save_style_guide')
  })

  it('error del proveedor a mitad: sin nodo, mensaje error, borrador intacto', async () => {
    toBuild()
    const base = await commitSite(deps.store, { 'index.html': '<p>base</p>' })
    engine.conversation.setLastDraft(base.id)
    fake.script([{ tool: 'write_file', input: { path: 'index.html', content: '<p>roto</p>' } }, { text: 'Sigo ' }, { error: 'proveedor caído' }])
    const events = await collect(engine.send({ text: 'Cambiá la portada', attachmentIds: [] }))
    expect(events.at(-1)).toEqual({ type: 'error', message: 'proveedor caído' })
    expect(deps.store.tree().nodes.map((n) => n.id)).toEqual([base.id])
    expect(deps.store.draft()!.id).toBe(base.id)
    expect(deps.store.getBlob(deps.store.draft()!.manifest['index.html']!).toString()).toBe('<p>base</p>')
    const msg = lastAssistant()
    expect(msg).toMatchObject({ role: 'assistant', status: 'error', nodeId: null })
    expect(msg.parts).toContainEqual({ type: 'text', text: 'Sigo ' })
    expect(engine.running).toBeNull()
    expect(engine.conversation.state().runningMessageId).toBeNull()
    expect(activeStagings()).toEqual([])
  })

  it('stop a mitad: sin nodo, mensaje aborted', async () => {
    toBuild()
    fake.script([{ tool: 'write_file', input: { path: 'index.html', content: '<p>x</p>' } }, { text: 'una respuesta larga con muchas palabras para poder cortarla a mitad' }])
    const events: ChatEvent[] = []
    for await (const e of engine.send({ text: 'Hacelo', attachmentIds: [] })) {
      events.push(e)
      if (e.type === 'text-delta') expect(engine.stop()).toBe(true)
    }
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'aborted' })
    expect(deps.store.tree().nodes).toEqual([])
    expect(lastAssistant()).toMatchObject({ status: 'aborted', nodeId: null })
    expect(engine.running).toBeNull()
    expect(activeStagings()).toEqual([])
    expect(engine.stop()).toBe(false)
  })

  it('el turno sigue aunque el cliente deje de leer', async () => {
    toBuild()
    fake.script([{ tool: 'write_file', input: { path: 'index.html', content: '<p>x</p>' } }, { text: 'Listo, quedó.' }])
    fake.script([{ text: 'Portada' }])
    for await (const e of engine.send({ text: 'Hacelo', attachmentIds: [] })) {
      if (e.type === 'tool-start') break
    }
    await engine.idle()
    expect(deps.store.tree().nodes).toHaveLength(1)
    expect(engine.messages.active().at(-1)).toMatchObject({ status: 'complete', parts: expect.arrayContaining([{ type: 'text', text: 'Listo, quedó.' }]) })
  })

  it('subscribe se engancha a un turno en curso con resync primero', async () => {
    fake.script([{ text: 'una respuesta con varias palabras para que dure un poco' }])
    const first = engine.send({ text: 'hola', attachmentIds: [] })
    const late = engine.subscribe()
    expect(late).not.toBeNull()
    const [a, b] = await Promise.all([collect(first), collect(late!)])
    expect(b[0]).toEqual({ type: 'resync' })
    expect(b.at(-1)).toEqual(a.at(-1))
    expect(engine.subscribe()).toBeNull()
  })

  it('arranque con running colgado lo marca aborted', () => {
    const m = engine.messages.insert({ role: 'assistant', parts: [{ type: 'text', text: 'a medias' }], status: 'streaming', model: 'fake:basic' })
    engine.conversation.setRunning(m.id)
    const fresh = new Engine(deps)
    expect(fresh.running).toBeNull()
    expect(fresh.conversation.state().runningMessageId).toBeNull()
    expect(fresh.messages.get(m.id)).toMatchObject({ status: 'aborted', parts: [{ type: 'text', text: 'a medias' }] })
  })

  it('segundo send durante un turno → BusyError', async () => {
    fake.script([{ text: 'una respuesta con varias palabras para que dure un poco' }])
    const first = engine.send({ text: 'hola', attachmentIds: [] })
    expect(engine.running).not.toBeNull()
    expect(() => engine.send({ text: 'otra', attachmentIds: [] })).toThrow(BusyError)
    expect(() => engine.regenerate('x')).toThrow(BusyError)
    await collect(first)
    expect(engine.messages.active().filter((m) => m.role === 'user')).toHaveLength(1)
  })

  it('la historia llega al modelo: mensajes previos y resultados de herramientas', async () => {
    toBuild()
    await buildTurn({ 'index.html': '<p>uno</p>' }, 'Uno', 'primer pedido')
    fake.script([{ text: 'ok' }])
    await collect(engine.send({ text: 'segundo pedido', attachmentIds: [] }))
    const p = lastPrompt()
    expect(p).toContain('primer pedido')
    expect(p).toContain('tool-result')
    expect(p).toContain('segundo pedido')
    expect(p).toContain('index.html')
  })
})

describe('regenerar, editar y notas de sistema', () => {
  it('regenerate de un mensaje con nodo abre rama desde su padre', async () => {
    toBuild()
    await buildTurn({ 'a.html': 'a' }, 'A')
    const n1 = deps.store.draft()!
    await buildTurn({ 'b.html': 'b' }, 'B', 'agregá b')
    const n2 = deps.store.draft()!
    const m2 = engine.messages.active().at(-1)!
    expect(m2.nodeId).toBe(n2.id)

    fake.script([{ tool: 'write_file', input: { path: 'c.html', content: 'c' } }, { text: 'Otra versión.' }])
    fake.script([{ text: 'C' }])
    const events = await collect(engine.regenerate(m2.id))
    const n3 = (events.find((e) => e.type === 'node') as Extract<ChatEvent, { type: 'node' }>).node
    expect(n3.parentId).toBe(n1.id)
    expect(Object.keys(n3.manifest)).toContain('a.html')
    expect(Object.keys(n3.manifest)).not.toContain('b.html')
    expect(deps.store.tips().map((n) => n.id).sort()).toEqual([n2.id, n3.id].sort())
    expect(engine.messages.get(m2.id)!.superseded).toBe(true)
    const active = engine.messages.active()
    expect(active.filter((m) => m.role === 'user').map((m) => m.parts)).toEqual([
      [{ type: 'text', text: 'Hacé cambios' }],
      [{ type: 'text', text: 'agregá b' }],
    ])
    expect(lastPrompt()).toContain('agregá b')
    expect(lastPrompt()).not.toContain('b.html')
    expect(lastPrompt()).not.toContain('El borrador ahora está')
  })

  it('editAndResend reemplaza el pedido y también abre rama', async () => {
    toBuild()
    await buildTurn({ 'a.html': 'a' }, 'A')
    const n1 = deps.store.draft()!
    await buildTurn({ 'b.html': 'b' }, 'B', 'agregá b')
    const u2 = engine.messages.active().filter((m) => m.role === 'user').at(-1)!

    fake.script([{ tool: 'write_file', input: { path: 'd.html', content: 'd' } }, { text: 'Hecho.' }])
    fake.script([{ text: 'D' }])
    const events = await collect(engine.editAndResend(u2.id, 'mejor agregá d'))
    const node = (events.find((e) => e.type === 'node') as Extract<ChatEvent, { type: 'node' }>).node
    expect(node.parentId).toBe(n1.id)
    expect(engine.messages.get(u2.id)!.superseded).toBe(true)
    const users = engine.messages.active().filter((m) => m.role === 'user')
    expect(users.at(-1)!.parts).toEqual([{ type: 'text', text: 'mejor agregá d' }])
    expect(lastPrompt()).not.toContain('agregá b')
  })

  it('editAndResend solo sobre mensajes del usuario; ids inexistentes → ConflictError', () => {
    expect(() => engine.editAndResend('nada', 'x')).toThrow(ConflictError)
    expect(() => engine.regenerate('nada')).toThrow(ConflictError)
    const a = engine.messages.insert({ role: 'assistant', parts: [], status: 'complete', model: null })
    expect(() => engine.editAndResend(a.id, 'x')).toThrow(ConflictError)
  })

  it('tras undo externo el siguiente turno recibe la nota de sistema', async () => {
    toBuild()
    await buildTurn({ 'a.html': 'a' }, 'A')
    const n1 = deps.store.draft()!
    await buildTurn({ 'b.html': 'b' }, 'B')
    deps.store.undo()
    fake.script([{ text: 'Releo.' }])
    await collect(engine.send({ text: 'seguimos', attachmentIds: [] }))
    expect(lastPrompt()).toContain(`El borrador ahora está en el nodo ${n1.id}. Archivos distintos: b.html. Releé antes de editar.`)
    const note = engine.messages.active().filter((m) => m.role === 'system').at(-1)!
    expect(note.parts[0]).toMatchObject({ type: 'text', text: expect.stringContaining(n1.id) })
    // Ya avisado: el turno siguiente no repite la nota.
    fake.script([{ text: 'ok' }])
    await collect(engine.send({ text: 'otra cosa', attachmentIds: [] }))
    const notes = engine.messages.active().filter((m) => m.role === 'system')
    expect(notes.filter((m) => JSON.stringify(m.parts).includes('El borrador ahora está'))).toHaveLength(1)
  })

  it('nodo con error de plantilla se crea con hasErrors y el evento lo informa', async () => {
    toBuild()
    const events = await buildTurn({ 'index.html': '{% if %}roto' }, 'Portada rota')
    const node = (events.find((e) => e.type === 'node') as Extract<ChatEvent, { type: 'node' }>).node
    expect(node.hasErrors).toBe(true)
    expect(node.errors[0]).toMatch(/index\.html/)
    expect(deps.store.draft()!.id).toBe(node.id)
    expect(events.at(-1)!.type).toBe('done')
    fake.script([{ text: 'Lo arreglo.' }])
    await collect(engine.send({ text: 'seguí', attachmentIds: [] }))
    expect(lastPrompt()).toContain(`La versión ${node.id} tiene errores`)
    expect(lastPrompt()).toContain(node.errors[0]!.slice(0, 20))
  })

  it('límite de ramas: el turno se rechaza antes de llamar al modelo y nada cambia', async () => {
    toBuild()
    deps.settings.set('maxBranches', 1)
    await buildTurn({ 'a.html': 'a' }, 'A')
    const n1 = deps.store.draft()!
    await buildTurn({ 'b.html': 'b' }, 'B')
    deps.store.goto(n1.id)
    const calls = fake.calls.length
    const messages = engine.messages.active().length
    expect(() => engine.send({ text: 'otra rama', attachmentIds: [] })).toThrow(BranchLimitError)
    expect(fake.calls).toHaveLength(calls)
    expect(engine.messages.active()).toHaveLength(messages)
    expect(engine.isRunning()).toBe(false)
    expect(deps.store.tree().nodes).toHaveLength(2)
    expect(activeStagings()).toEqual([])
  })

  it('límite de bifurcación: regenerar o editar que bifurcaría de más se rechaza antes del modelo', async () => {
    toBuild()
    await buildTurn({ 'a.html': 'a' }, 'A')
    const n1 = deps.store.draft()!
    await buildTurn({ 'b.html': 'b' }, 'B')
    deps.settings.set('maxForkDepth', 0)
    const lastUser = engine.messages.active().filter((m) => m.role === 'user').at(-1)!
    const calls = fake.calls.length
    // Editar el último mensaje vuelve a n1, que ya tiene un hijo vivo: B quedaría en el nivel 1.
    expect(() => engine.editAndResend(lastUser.id, 'otra cosa')).toThrow(ForkDepthError)
    expect(fake.calls).toHaveLength(calls)
    expect(deps.store.draft()!.parentId).toBe(n1.id) // el borrador no se movió
    expect(engine.messages.get(lastUser.id)!.superseded).toBe(false)
    // Fuera de `build` no se escribe el sitio: no hay nada que comprobar.
    deps.store.goto(n1.id)
    engine.conversation.setStage('proposals')
    fake.script([{ text: 'Hola' }])
    expect((await collect(engine.send({ text: 'charla', attachmentIds: [] }))).at(-1)).toMatchObject({ type: 'done' })
  })

  it('el límite se vuelve a comprobar al confirmar: si cambió durante el turno, código branch_limit y sin nodo', async () => {
    toBuild()
    await buildTurn({ 'a.html': 'a' }, 'A')
    const n1 = deps.store.draft()!
    await buildTurn({ 'b.html': 'b' }, 'B')
    deps.store.goto(n1.id)
    fake.script([{ tool: 'write_file', input: { path: 'c.html', content: 'c' } }, { text: 'ok' }])
    fake.script([{ text: 'C' }])
    const events = engine.send({ text: 'otra rama', attachmentIds: [] })
    deps.settings.set('maxBranches', 1)
    const out = await collect(events)
    expect(out.at(-1)).toMatchObject({ type: 'error', code: 'branch_limit' })
    expect(deps.store.tree().nodes).toHaveLength(2)
    expect(lastAssistant()).toMatchObject({ status: 'error', nodeId: null })
    expect(activeStagings()).toEqual([])
  })

  it('el límite de bifurcación también al confirmar: código fork_depth', async () => {
    toBuild()
    await buildTurn({ 'a.html': 'a' }, 'A')
    const n1 = deps.store.draft()!
    await buildTurn({ 'b.html': 'b' }, 'B')
    deps.store.goto(n1.id)
    fake.script([{ tool: 'write_file', input: { path: 'c.html', content: 'c' } }, { text: 'ok' }])
    fake.script([{ text: 'C' }])
    const events = engine.send({ text: 'otra rama', attachmentIds: [] })
    deps.settings.set('maxForkDepth', 0)
    expect((await collect(events)).at(-1)).toMatchObject({ type: 'error', code: 'fork_depth' })
  })
})

describe('buildSystemPrompt', () => {
  const base = { stage: 'build' as const, brief: null, styleGuide: '# M', fileList: ['index.html', '_partials/pie.html'], draftId: 'n1' }

  it('incluye convenciones del árbol, escape de Liquid, rutas privadas y patrones a evitar', () => {
    const p = buildSystemPrompt({ ...base, locale: 'es' })
    expect(p).toContain('_partials/<nombre>.html')
    expect(p).toContain('{{ x | raw }}')
    expect(p).toMatch(/escapa la salida por defecto/)
    expect(p).toMatch(/empieza con `_` es privada/)
    expect(p).toContain('/preview/<token>/<nodeId>/')
    expect(p).toMatch(/Gradientes violetas/)
    expect(p).toMatch(/tres columnas con íconos/)
    expect(p).toMatch(/Inter/)
    expect(p).toContain('index.html')
    expect(p).toContain('n1')
  })

  it('brief: guía con público, objetivo, referencias y tono antes de save_brief', () => {
    const p = buildSystemPrompt({ ...base, stage: 'brief', styleGuide: null, locale: 'es' })
    for (const w of ['público', 'objetivo', 'referencias', 'tono', 'save_brief']) expect(p).toContain(w)
  })

  it('regla responsiva estructural en todas las etapas y ambos idiomas, sin empujar a una plantilla', () => {
    for (const stage of ['brief', 'proposals', 'build'] as const) {
      const es = buildSystemPrompt({ ...base, stage, locale: 'es' })
      expect(es).toContain('## Sitio responsivo')
      expect(es).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">')
      for (const w of ['mobile-first', '320 px', '44 px', 'hover', 'max-width: 100%', 'tablas']) expect(es, w).toContain(w)
      const en = buildSystemPrompt({ ...base, stage, locale: 'en' })
      expect(en).toContain('## Responsive site')
      expect(en).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">')
      for (const w of ['mobile-first', '320 px', '44 px', 'hover', 'max-width: 100%', 'tables']) expect(en, w).toContain(w)
    }
    // Es una restricción, no un estilo: lo dice explícitamente.
    expect(buildSystemPrompt({ ...base, locale: 'es' })).toMatch(/restricción, no un estilo/)
    expect(buildSystemPrompt({ ...base, locale: 'en' })).toMatch(/constraint, not a style/)
  })

  it('build sin manual pide save_style_guide primero; inglés disponible', () => {
    expect(buildSystemPrompt({ ...base, styleGuide: null, locale: 'es' })).toMatch(/primera acción es `save_style_guide`/)
    const en = buildSystemPrompt({ ...base, styleGuide: null, locale: 'en' })
    expect(en).toMatch(/first action is `save_style_guide`/)
    expect(en).toMatch(/escapes output by default/)
  })
})

describe('ronda de correcciones', () => {
  const systemTexts = () => engine.messages.active().filter((m) => m.role === 'system').map((m) => JSON.stringify(m.parts))

  it('cambios descartados por un error: el turno siguiente recibe la corrección', async () => {
    toBuild()
    fake.script([{ tool: 'write_file', input: { path: 'index.html', content: '<p>x</p>' } }, { text: 'Sigo ' }, { error: 'proveedor caído' }])
    await collect(engine.send({ text: 'Hacé la portada', attachmentIds: [] }))
    fake.script([{ text: 'ok' }])
    await collect(engine.send({ text: '¿y?', attachmentIds: [] }))
    expect(lastPrompt()).toContain('El turno anterior se interrumpió; sus cambios no se guardaron: index.html')
  })

  it('cambios descartados por detener: también se avisa', async () => {
    toBuild()
    fake.script([{ tool: 'write_file', input: { path: 'a.html', content: 'a' } }, { text: 'una respuesta larga con muchas palabras para cortarla' }])
    for await (const e of engine.send({ text: 'Hacelo', attachmentIds: [] })) if (e.type === 'text-delta') engine.stop()
    expect(systemTexts().some((t) => t.includes('sus cambios no se guardaron: a.html'))).toBe(true)
  })

  it('regenerar un nodo cuyo padre fue podado → invalid_target y no cambia nada', async () => {
    toBuild()
    await buildTurn({ 'a.html': 'a' }, 'A')
    const n1 = deps.store.draft()!
    await buildTurn({ 'b.html': 'b' }, 'B')
    const m2 = engine.messages.active().at(-1)!
    await buildTurn({ 'c.html': 'c' }, 'C')
    const n3 = deps.store.draft()!
    deps.store.removeNodes([n1.id])
    expect(deps.store.get(m2.nodeId!)!.parentPruned).toBe(true)
    const before = engine.messages.active().length
    expect(() => engine.regenerate(m2.id)).toThrow(expect.objectContaining({ code: 'invalid_target' }))
    expect(engine.messages.active()).toHaveLength(before)
    expect(engine.messages.get(m2.id)!.superseded).toBe(false)
    expect(deps.store.draft()!.id).toBe(n3.id)
    expect(engine.running).toBeNull()
  })

  it('borrador movido durante el turno: el resultado sigue desde la base sin hablar de rama y se avisa', async () => {
    toBuild()
    await buildTurn({ 'a.html': 'a' }, 'A')
    const n1 = deps.store.draft()!
    await buildTurn({ 'b.html': 'b' }, 'B')
    const n2 = deps.store.draft()!
    fake.script([{ tool: 'write_file', input: { path: 'c.html', content: 'c' } }, { text: 'Listo.' }])
    fake.script([{ text: 'C' }])
    let node: Extract<ChatEvent, { type: 'node' }>['node'] | null = null
    for await (const e of engine.send({ text: 'agregá c', attachmentIds: [] })) {
      if (e.type === 'tool-end') {
        expect(engine.isRunning()).toBe(true)
        deps.store.goto(n1.id)
      }
      if (e.type === 'node') node = e.node
    }
    expect(engine.isRunning()).toBe(false)
    expect(node!.parentId).toBe(n2.id)
    expect(deps.store.draft()!.id).toBe(n1.id)
    const note = `El resultado de este turno sigue desde el nodo ${n2.id} (versión ${node!.id}); el borrador queda en el nodo ${n1.id}, donde el usuario lo movió durante el turno.`
    expect(systemTexts().some((t) => t.includes(note))).toBe(true)
    expect(systemTexts().some((t) => t.includes('rama'))).toBe(false)
    fake.script([{ text: 'ok' }])
    await collect(engine.send({ text: 'seguimos', attachmentIds: [] }))
    expect(lastPrompt()).toContain(note)
    expect(lastPrompt()).not.toContain('El borrador ahora está')
  })

  it('borrador movido durante el turno desde una base que ya tenía hijos: se avisa como rama', async () => {
    toBuild()
    await buildTurn({ 'a.html': 'a' }, 'A')
    const n1 = deps.store.draft()!
    await buildTurn({ 'b.html': 'b' }, 'B')
    const n2 = deps.store.draft()!
    deps.store.goto(n1.id)
    fake.script([{ tool: 'write_file', input: { path: 'c.html', content: 'c' } }, { text: 'Listo.' }])
    fake.script([{ text: 'C' }])
    let node: Extract<ChatEvent, { type: 'node' }>['node'] | null = null
    for await (const e of engine.send({ text: 'agregá c', attachmentIds: [] })) {
      if (e.type === 'tool-end') deps.store.goto(n2.id)
      if (e.type === 'node') node = e.node
    }
    expect(node!.parentId).toBe(n1.id)
    expect(deps.store.draft()!.id).toBe(n2.id)
    expect(systemTexts().some((t) => t.includes(`se guardó como una rama desde el nodo ${n1.id} (versión ${node!.id})`))).toBe(true)
  })

  it('si calcular los cambios descartados falla, el turno igual se cierra y libera el área', async () => {
    toBuild()
    const spy = vi.spyOn(Staging.prototype, 'manifest').mockImplementation(() => {
      throw new Error('manifiesto roto')
    })
    try {
      fake.script([{ tool: 'write_file', input: { path: 'a.html', content: 'a' } }, { text: 'Listo.' }])
      const events = await collect(engine.send({ text: 'agregá a', attachmentIds: [] }))
      expect(events.at(-1)).toMatchObject({ type: 'error', message: 'manifiesto roto' })
    } finally {
      spy.mockRestore()
    }
    expect(engine.isRunning()).toBe(false)
    expect(engine.conversation.state().runningMessageId).toBeNull()
    expect(lastAssistant()).toMatchObject({ status: 'error', nodeId: null })
    expect(activeStagings()).toEqual([])
    expect(deps.store.tree().nodes).toEqual([])
  })

  it('tras regenerar no aparece una nota de movimiento con un nodo viejo', async () => {
    toBuild()
    await buildTurn({ 'a.html': 'a' }, 'A')
    const n1 = deps.store.draft()!
    await buildTurn({ 'b.html': 'b' }, 'B')
    await buildTurn({ 'c.html': 'c' }, 'C')
    const m3 = engine.messages.active().at(-1)!
    deps.store.goto(n1.id)
    fake.script([{ text: 'Otra.' }])
    await collect(engine.regenerate(m3.id))
    expect(lastPrompt()).not.toContain('El borrador ahora está')
  })

  it('la nota de errores de una misma versión no se repite en turnos seguidos', async () => {
    toBuild()
    await buildTurn({ 'index.html': '{% if %}roto' }, 'Rota')
    for (const t of ['uno', 'dos']) {
      fake.script([{ text: 'ok' }])
      await collect(engine.send({ text: t, attachmentIds: [] }))
    }
    expect(systemTexts().filter((t) => t.includes('tiene errores'))).toHaveLength(1)
  })

  it('un turno hace como máximo 40 llamadas al modelo', async () => {
    const steps = Array.from({ length: 50 }, () => [{ tool: 'list_files', input: {} }, { text: '.' }]).flat()
    fake.script(steps)
    const events = await collect(engine.send({ text: 'listá', attachmentIds: [] }))
    expect(fake.calls).toHaveLength(40)
    expect(events.at(-1)!.type).toBe('done')
  })

  it('save_brief y save_style_guide persisten aunque el turno se detenga (a propósito)', async () => {
    const brief = { audience: 'Familias que buscan colegio', goal: 'Que agenden una visita', references: [], tone: 'cercano' }
    fake.script([{ tool: 'save_brief', input: brief }, { text: 'una respuesta larga con muchas palabras para cortarla' }])
    for await (const e of engine.send({ text: 'listo', attachmentIds: [] })) if (e.type === 'text-delta') engine.stop()
    expect(engine.messages.active().at(-1)!.status).toBe('aborted')
    expect(engine.conversation.state()).toMatchObject({ stage: 'brief', brief, briefConfirmed: false })

    engine.conversation.setStage('build')
    fake.script([{ tool: 'save_style_guide', input: { markdown: '# Manual' } }, { text: 'una respuesta larga con muchas palabras para cortarla' }])
    for await (const e of engine.send({ text: 'seguí', attachmentIds: [] })) if (e.type === 'text-delta') engine.stop()
    expect(engine.conversation.state().styleGuide).toBe('# Manual')
  })
})

describe('búsqueda web: siempre, si el modelo la tiene', () => {
  const webTool = tool({ description: 'buscar', inputSchema: z.object({ query: z.string() }), execute: async () => ({ results: [] }) })

  it('con un modelo que la tiene, la herramienta nativa viaja en cada turno (no hay ajuste que la apague)', async () => {
    deps.settings.set('modelOverrides', { 'fake:basic': { webSearch: true } })
    const spy = vi.spyOn(fake, 'webSearchTool').mockReturnValue(webTool as never)
    fake.script([{ text: 'Hola.' }])
    await collect(engine.start())
    expect(spy).toHaveBeenCalledWith('basic')
    expect(fake.calls[0]!.tools?.map((t) => t.name)).toContain('web_search')
  })

  it('con un modelo que no la tiene, no se manda aunque el proveedor la ofrezca', async () => {
    vi.spyOn(fake, 'webSearchTool').mockReturnValue(webTool as never)
    fake.script([{ text: 'Hola.' }])
    await collect(engine.start())
    expect(fake.calls[0]!.tools?.map((t) => t.name)).not.toContain('web_search')
  })
})

describe('caché de prompt: el prefijo estable va primero y marcado', () => {
  type SystemMsg = { role: string; content: string; providerOptions?: Record<string, unknown> }
  const systemOf = (i: number) => (fake.calls[i]!.prompt as SystemMsg[]).filter((m) => m.role === 'system')

  it('dos mensajes de sistema: el estable (con punto de caché) y el de la etapa y el estado', async () => {
    fake.script([{ text: 'Hola.' }])
    await collect(engine.start())
    const [stable, dynamic] = systemOf(0)
    expect(stable!.providerOptions).toEqual({ anthropic: { cacheControl: { type: 'ephemeral' } } })
    expect(stable!.content).toContain('## Sitio responsivo')
    expect(stable!.content).not.toContain('Etapa actual')
    expect(stable!.content).not.toContain('Brief:')
    expect(dynamic!.providerOptions).toBeUndefined()
    expect(dynamic!.content).toContain('Etapa actual: brief')
  })

  it('el prefijo estable es idéntico byte a byte entre etapas y turnos (si no, la caché no sirve)', async () => {
    fake.script([{ text: 'Hola.' }])
    await collect(engine.start())
    toBuild()
    await buildTurn({ 'index.html': '<h1>x</h1>' })
    const first = systemOf(0)[0]!.content
    const last = systemOf(fake.calls.length - 2)[0]!.content
    expect(last).toBe(first)
  })

  it('la llamada del turno lleva las opciones de caché del proveedor; el resumen de una línea no', async () => {
    toBuild()
    await buildTurn({ 'index.html': '<h1>x</h1>' })
    // fake: sin caché propia, solo el esfuerzo.
    expect(fake.calls[0]!.providerOptions).toEqual({ fake: { effort: 'medium' } })
  })
})
