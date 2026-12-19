import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createApp } from '../../src/server/app.js'
import type { Deps } from '../../src/server/app.js'
import type { ChatEvent, Message, Part } from '../../src/server/chat/messages.js'
import { estimateTokens, needsCompaction, compact, contextFor, type CompactionDeps } from '../../src/server/chat/compaction.js'
import type { FakeProvider } from '../../src/server/llm/fake.js'
import { activeStagings } from '../../src/server/tree/staging.js'
import { makeDeps, loginAs } from '../helpers.js'

let deps: Deps
let fake: FakeProvider

beforeEach(() => {
  deps = makeDeps()
  fake = deps.llm.fake!
  deps.settings.set('currentModel', 'fake:basic')
})
afterEach(async () => {
  deps.engine.stop()
  await deps.engine.idle()
  for (const s of activeStagings()) s.discard()
  vi.restoreAllMocks()
})

const engine = () => deps.engine
const say = (role: 'user' | 'assistant' | 'system', text: string) =>
  engine().messages.insert({ role, parts: [{ type: 'text', text }], status: 'complete' })
/** n pares usuario/asistente: seq 1..2n. */
function seed(n: number, size = 10) {
  for (let i = 1; i <= n; i++) {
    say('user', `pregunta ${i} ${'x'.repeat(size)}`)
    say('assistant', `respuesta ${i} ${'y'.repeat(size)}`)
  }
}
const cdeps = (): CompactionDeps => ({
  messages: engine().messages,
  conversation: engine().conversation,
  model: deps.llm.fake!.languageModel('basic'),
  providerOptions: {},
  locale: 'es',
})
const promptJson = (i: number) => JSON.stringify(fake.calls[i]!.prompt)
async function collect(events: AsyncIterable<ChatEvent>) {
  const out: ChatEvent[] = []
  for await (const e of events) out.push(e)
  return out
}
const textOf = (m: { content: unknown }) => JSON.stringify(m.content)

describe('estimateTokens / needsCompaction', () => {
  it('caracteres / 3.5 más 1500 por imagen', () => {
    const msg = (parts: Part[]): Message => ({ id: 'a', seq: 1, role: 'user', parts, status: 'complete', nodeId: null, model: null, createdAt: 0, superseded: false })
    expect(estimateTokens([msg([{ type: 'text', text: 'x'.repeat(350) }])])).toBe(100)
    expect(estimateTokens([msg([{ type: 'text', text: 'x'.repeat(350) }, { type: 'attachment', id: 'i' }])])).toBe(1600)
    expect(estimateTokens([])).toBe(0)
  })
  it('un adjunto de texto cuenta por lo que se incrusta (hasta 200 KB), no 1500 fijos', () => {
    const msg = (parts: Part[]): Message => ({ id: 'a', seq: 1, role: 'user', parts, status: 'complete', nodeId: null, model: null, createdAt: 0, superseded: false })
    const info = (id: string) =>
      id === 'txt' ? { kind: 'text' as const, size: 35_000 } : id === 'enorme' ? { kind: 'text' as const, size: 10 * 1024 * 1024 } : id === 'img' ? { kind: 'image' as const, size: 9_000_000 } : null
    expect(estimateTokens([msg([{ type: 'attachment', id: 'txt' }])], info)).toBe(10_000)
    expect(estimateTokens([msg([{ type: 'attachment', id: 'enorme' }])], info)).toBe(Math.ceil((200 * 1024) / 3.5))
    expect(estimateTokens([msg([{ type: 'attachment', id: 'img' }])], info)).toBe(1500)
    expect(estimateTokens([msg([{ type: 'attachment', id: 'borrado' }])], info)).toBe(1500)
  })
  it('umbral del 70 %', () => {
    expect(needsCompaction(699, 1000)).toBe(false)
    expect(needsCompaction(700, 1000)).toBe(false)
    expect(needsCompaction(701, 1000)).toBe(true)
  })
})

describe('compact / contextFor', () => {
  it('sin resumen, el contexto son los mensajes vigentes', () => {
    seed(2)
    const ctx = contextFor(cdeps())
    expect(ctx).toHaveLength(4)
    expect(textOf(ctx[0]!)).toContain('pregunta 1')
  })

  it('resume todo menos los últimos 12 y el contexto empieza con el resumen', async () => {
    seed(10) // 20 mensajes
    fake.script([{ text: 'RESUMEN UNO' }])
    await compact(cdeps())
    const st = engine().conversation.state()
    expect(st.summary).toBe('RESUMEN UNO')
    expect(st.summaryUptoSeq).toBe(8)
    const ctx = contextFor(cdeps())
    expect(ctx).toHaveLength(13)
    expect(ctx[0]).toMatchObject({ role: 'user' })
    expect(textOf(ctx[0]!)).toContain('RESUMEN UNO')
    expect(textOf(ctx[1]!)).toContain('pregunta 5')
    expect(promptJson(0)).toContain('pregunta 1 ')
    expect(promptJson(0)).not.toContain('pregunta 5 ')
    expect(engine().messages.count()).toBe(20)
  })

  it('con 12 o menos mensajes no hace nada (sin llamar al modelo)', async () => {
    seed(6)
    await compact(cdeps())
    expect(fake.calls).toHaveLength(0)
    expect(engine().conversation.state().summary).toBeNull()
  })

  it('no incluye mensajes reemplazados ni resume los no vigentes', async () => {
    seed(8)
    engine().messages.supersedeFrom(15)
    seed(4)
    fake.script([{ text: 'R' }])
    await compact(cdeps())
    expect(promptJson(0)).not.toContain('pregunta 8 ')
    const ctx = JSON.stringify(contextFor(cdeps()))
    expect(ctx).not.toContain('pregunta 8 ')
  })

  it('las notas de sistema se resumen o se conservan por seq como cualquier mensaje', async () => {
    say('system', 'NOTA ANTIGUA')
    seed(8)
    say('system', 'NOTA RECIENTE')
    fake.script([{ text: 'R' }])
    await compact(cdeps())
    expect(promptJson(0)).toContain('NOTA ANTIGUA')
    const ctx = JSON.stringify(contextFor(cdeps()))
    expect(ctx).not.toContain('NOTA ANTIGUA')
    expect(ctx).toContain('NOTA RECIENTE')
  })

  it('nunca separa una llamada a herramienta de su resultado', async () => {
    seed(7) // 14
    engine().messages.insert({
      role: 'assistant',
      status: 'complete',
      parts: [{ type: 'tool', id: 't1', name: 'read_file', input: { path: 'a' }, output: { content: 'CUERPO' } }, { type: 'text', text: 'fin' }],
    })
    seed(5) // 25 mensajes en total
    fake.script([{ text: 'R' }])
    await compact(cdeps())
    const ctx = contextFor(cdeps())
    const calls = ctx.flatMap((m) => (m.role === 'assistant' && Array.isArray(m.content) ? m.content.filter((c) => c.type === 'tool-call') : []))
    const results = ctx.flatMap((m) => (m.role === 'tool' ? m.content : []))
    expect(calls.length).toBe(1)
    expect(results.length).toBe(1)
    expect(engine().conversation.state().summaryUptoSeq).toBe(13)
  })

  it('segunda compactación resume el resumen anterior más el tramo nuevo', async () => {
    seed(10)
    fake.script([{ text: 'RESUMEN UNO' }])
    await compact(cdeps())
    seed(6) // 12 más
    fake.script([{ text: 'RESUMEN DOS' }])
    await compact(cdeps())
    expect(promptJson(1)).toContain('RESUMEN UNO')
    expect(promptJson(1)).toContain('pregunta 5 ')
    const st = engine().conversation.state()
    expect(st.summary).toBe('RESUMEN DOS')
    expect(st.summaryUptoSeq).toBe(20)
    expect(contextFor(cdeps())).toHaveLength(13)
  })

  it('el prompt de resumen pide conservar lo importante y acota la longitud', async () => {
    seed(10)
    fake.script([{ text: 'R' }])
    await compact(cdeps())
    const p = promptJson(0)
    for (const w of ['decisiones', 'preferencias', 'pendientes', 'archivos', 'errores', '1500']) expect(p).toContain(w)
  })

  it('variante en inglés', async () => {
    seed(10)
    fake.script([{ text: 'R' }])
    await compact({ ...cdeps(), locale: 'en' })
    const p = promptJson(0)
    for (const w of ['decisions', 'preferences', 'pending', 'files', 'errors', '1500']) expect(p).toContain(w)
  })
})

describe('compactación automática en el motor', () => {
  const small = () => deps.settings.set('modelOverrides', { 'fake:basic': { contextWindow: 8000 } })

  it('por debajo del umbral no compacta', async () => {
    small()
    seed(10)
    fake.script([{ text: 'hola' }])
    const events = await collect(engine().send({ text: 'seguimos', attachmentIds: [] }))
    expect(events.some((e) => e.type === 'compacted')).toBe(false)
    expect(fake.calls).toHaveLength(1)
  })

  it('por encima: compacta antes del modelo, emite compacted y el prompt lleva el resumen, brief y manual', async () => {
    small()
    engine().conversation.saveBrief({ audience: 'Familias del barrio', goal: 'Que agenden una visita', references: [], tone: 'cercano' })
    seed(10, 1200)
    fake.script([{ text: 'RESUMEN AUTO' }])
    fake.script([{ text: 'hola' }])
    const events = await collect(engine().send({ text: 'seguimos', attachmentIds: [] }))
    const i = events.findIndex((e) => e.type === 'compacted')
    expect(i).toBeGreaterThanOrEqual(0)
    expect(events[i]).toEqual({ type: 'compacted', uptoSeq: engine().conversation.state().summaryUptoSeq })
    expect(events.at(-1)!.type).toBe('done')
    expect(fake.calls).toHaveLength(2)
    expect(promptJson(1)).toContain('RESUMEN AUTO')
    expect(promptJson(1)).toContain('Familias del barrio')
    expect(promptJson(1)).not.toContain('pregunta 1 ')
    expect(promptJson(1)).toContain('seguimos')
    expect(engine().messages.page({ limit: 200 }).messages.length).toBe(22)
  })

  it('si el resumen falla, el turno sigue sin compactar y se avisa en el log', async () => {
    small()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    seed(10, 1200)
    fake.script([{ error: 'sin cupo' }])
    fake.script([{ text: 'hola igual' }])
    const events = await collect(engine().send({ text: 'seguimos', attachmentIds: [] }))
    expect(events.some((e) => e.type === 'compacted')).toBe(false)
    expect(events.at(-1)!.type).toBe('done')
    expect(engine().conversation.state().summary).toBeNull()
    expect(promptJson(1)).toContain('pregunta 1 ')
    expect(warn).toHaveBeenCalledTimes(1)
  })
})

describe('POST /api/chat/compact', () => {
  const ADMIN = 'admin.mafer.dev'
  let app: ReturnType<typeof createApp>
  let cookie: string
  beforeEach(async () => {
    app = createApp(deps)
    cookie = await loginAs(app, deps)
  })
  const post = (withCookie = true) => app.request('/api/chat/compact', { method: 'POST', headers: { host: ADMIN, ...(withCookie ? { cookie } : {}) } })

  it('exige sesión', async () => {
    expect((await post(false)).status).toBe(401)
  })

  it('compacta a pedido y devuelve uptoSeq; GET messages sigue devolviendo todo', async () => {
    seed(10)
    fake.script([{ text: 'MANUAL' }])
    const res = await post()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ uptoSeq: 8 })
    const msgs = await app.request('/api/chat/messages?limit=200', { headers: { host: ADMIN, cookie } })
    expect(((await msgs.json()) as { messages: unknown[] }).messages).toHaveLength(20)
  })

  it('sin nada que compactar → 200 con el valor sin cambios', async () => {
    seed(3)
    const res = await post()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ uptoSeq: 0 })
    expect(fake.calls).toHaveLength(0)
  })

  it('409 mientras corre un turno', async () => {
    fake.script([{ text: 'hola' }])
    const events = engine().start()
    expect((await post()).status).toBe(409)
    await collect(events)
  })

  it('si el resumen falla manualmente → 502 y nada cambia', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    seed(10)
    fake.script([{ error: 'caído' }])
    const res = await post()
    expect(res.status).toBe(502)
    expect(engine().conversation.state().summary).toBeNull()
  })
})

describe('reemplazo de historial resumido', () => {
  /** 15 pares compactados: resumen hasta el seq 18; luego un turno más (seq 31-32). */
  async function compacted() {
    seed(15)
    fake.script([{ text: 'RESUMEN VIEJO' }])
    await compact(cdeps())
    expect(engine().conversation.state().summaryUptoSeq).toBe(18)
  }
  const lastCall = () => promptJson(fake.calls.length - 1)

  it('editar un mensaje dentro del tramo resumido descarta el resumen', async () => {
    await compacted()
    const target = engine().messages.active().find((m) => m.seq === 9)!
    fake.script([{ text: 'ok' }])
    await collect(engine().editAndResend(target.id, 'texto editado'))
    expect(engine().conversation.state()).toMatchObject({ summary: null, summaryUptoSeq: 0 })
    expect(lastCall()).not.toContain('RESUMEN VIEJO')
    expect(lastCall()).toContain('pregunta 1 ')
    expect(lastCall()).toContain('texto editado')
  })

  it('regenerar una respuesta dentro del tramo resumido descarta el resumen', async () => {
    await compacted()
    const target = engine().messages.active().find((m) => m.seq === 10)!
    fake.script([{ text: 'otra' }])
    await collect(engine().regenerate(target.id))
    expect(engine().conversation.state().summary).toBeNull()
    expect(lastCall()).not.toContain('RESUMEN VIEJO')
    expect(lastCall()).toContain('pregunta 5 ')
  })

  it('un reemplazo posterior al corte deja el resumen intacto', async () => {
    await compacted()
    const target = engine().messages.active().find((m) => m.seq === 30)!
    fake.script([{ text: 'otra' }])
    await collect(engine().regenerate(target.id))
    expect(engine().conversation.state()).toMatchObject({ summary: 'RESUMEN VIEJO', summaryUptoSeq: 18 })
    expect(lastCall()).toContain('RESUMEN VIEJO')
  })
})
