import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import type { Tool } from 'ai'
import { makeDeps } from '../helpers.js'
import { Conversation } from '../../src/server/chat/stages.js'
import { toolsFor, ToolError, type ToolCtx } from '../../src/server/chat/tools.js'
import type { ChatEvent } from '../../src/server/chat/messages.js'
import { Staging, activeStagings } from '../../src/server/tree/staging.js'
import type { Deps } from '../../src/server/app.js'
import { SITE } from '../site/util.js'

async function runTool(tools: Record<string, Tool>, name: string, input: unknown): Promise<unknown> {
  const t = tools[name]
  if (!t?.execute) throw new Error(`sin herramienta ${name}`)
  return await (t.execute as (i: unknown, o: unknown) => unknown)(input, { toolCallId: 'test', messages: [], context: {} })
}

let deps: Deps
let conv: Conversation
let staging: Staging
let events: ChatEvent[]
let ctx: ToolCtx

beforeEach(() => {
  deps = makeDeps()
  conv = new Conversation(deps.db)
  events = []
  staging = new Staging(deps.store, null)
  ctx = {
    staging,
    conversation: conv,
    emit: (e) => events.push(e),
    store: deps.store,
    site: SITE,
    proposals: deps.engine.proposals,
    attachments: deps.engine.attachments,
    fetchUrl: async () => {
      throw new Error('sin red en los tests')
    },
  }
})
afterEach(() => {
  for (const s of activeStagings()) s.discard()
})

function buildStage(styleGuide = true): Record<string, Tool> {
  conv.setStage('build')
  if (styleGuide) conv.saveStyleGuide('# Manual\n\nFraunces + Work Sans')
  return toolsFor('build', ctx)
}

describe('herramientas de lectura', () => {
  it('list_files y read_file leen el área del turno (base del borrador)', async () => {
    const node = deps.store.commit({
      parentId: null,
      manifest: { 'index.html': deps.store.putBlob(Buffer.from('<h1>Hola</h1>')), '_partials/pie.html': deps.store.putBlob(Buffer.from('pie')) },
      summary: 'base',
    })
    ctx.staging = new Staging(deps.store, node)
    const tools = toolsFor('brief', ctx)
    expect(await runTool(tools, 'list_files', {})).toEqual({ files: ['_partials/pie.html', 'index.html'] })
    expect(await runTool(tools, 'list_files', { prefix: '_partials' })).toEqual({ files: ['_partials/pie.html'] })
    expect(await runTool(tools, 'read_file', { path: 'index.html' })).toEqual({ path: 'index.html', content: '<h1>Hola</h1>' })
  })

  it('read_file de un archivo inexistente o ruta inválida → error', async () => {
    const tools = toolsFor('brief', ctx)
    await expect(runTool(tools, 'read_file', { path: 'nada.html' })).rejects.toThrow(ToolError)
    await expect(runTool(tools, 'read_file', { path: '../etc/passwd' })).rejects.toThrow(/sale del árbol/)
  })
})

describe('save_brief', () => {
  it('guarda pendiente y emite brief-pending sin cambiar la etapa', async () => {
    const tools = toolsFor('brief', ctx)
    const brief = { audience: 'Estudios de arquitectura chicos', goal: 'Mostrar obras y conseguir consultas', references: [], tone: 'sobrio' }
    const out = await runTool(tools, 'save_brief', brief)
    expect(out).toMatchObject({ saved: true })
    expect(events).toEqual([{ type: 'brief-pending', brief }])
    expect(conv.state()).toMatchObject({ stage: 'brief', briefConfirmed: false, brief })
  })

  it('con goal vacío devuelve error, no emite ni guarda', async () => {
    const tools = toolsFor('brief', ctx)
    await expect(runTool(tools, 'save_brief', { audience: 'Estudios de arquitectura', goal: '', references: [], tone: 'x' })).rejects.toThrow(ToolError)
    expect(events).toEqual([])
    expect(conv.state().brief).toBeNull()
  })
})

describe('herramientas de escritura', () => {
  it('build sin style_guide rechaza write_file, edit_file y delete_file', async () => {
    const tools = buildStage(false)
    await expect(runTool(tools, 'write_file', { path: 'index.html', content: 'x' })).rejects.toThrow('Primero llamá save_style_guide')
    await expect(runTool(tools, 'edit_file', { path: 'index.html', old: 'a', new: 'b' })).rejects.toThrow('Primero llamá save_style_guide')
    await expect(runTool(tools, 'delete_file', { path: 'index.html' })).rejects.toThrow('Primero llamá save_style_guide')
    expect(staging.dirty()).toBe(false)
  })

  it('save_style_guide habilita la escritura dentro del mismo turno', async () => {
    const tools = buildStage(false)
    expect(await runTool(tools, 'save_style_guide', { markdown: '# Manual' })).toMatchObject({ saved: true })
    await runTool(tools, 'write_file', { path: 'index.html', content: '<p>hola</p>' })
    expect(staging.read('index.html')!.toString()).toBe('<p>hola</p>')
  })

  it('write_file con ruta ../x devuelve error y staging queda limpio', async () => {
    const tools = buildStage()
    for (const path of ['../x', '/etc/passwd', 'a/../../b', 'a\0b', '_derived/site.css']) {
      await expect(runTool(tools, 'write_file', { path, content: 'x' })).rejects.toThrow(ToolError)
    }
    expect(staging.dirty()).toBe(false)
    expect(staging.list()).toEqual([])
  })

  it('write_file escribe y devuelve bytes', async () => {
    const tools = buildStage()
    expect(await runTool(tools, 'write_file', { path: 'sobre/index.html', content: 'ñ' })).toEqual({ path: 'sobre/index.html', bytes: 2 })
    expect(staging.dirty()).toBe(true)
  })

  it('edit_file reemplaza una aparición única', async () => {
    const tools = buildStage()
    await runTool(tools, 'write_file', { path: 'index.html', content: '<h1>Hola</h1><p>chau</p>' })
    await runTool(tools, 'edit_file', { path: 'index.html', old: 'Hola', new: 'Buen día' })
    expect(staging.read('index.html')!.toString()).toBe('<h1>Buen día</h1><p>chau</p>')
  })

  it('edit_file falla si old aparece 0 o 2 veces', async () => {
    const tools = buildStage()
    await runTool(tools, 'write_file', { path: 'index.html', content: '<p>a</p><p>a</p>' })
    await expect(runTool(tools, 'edit_file', { path: 'index.html', old: 'zzz', new: 'b' })).rejects.toThrow(/0 veces/)
    await expect(runTool(tools, 'edit_file', { path: 'index.html', old: '<p>a</p>', new: 'b' })).rejects.toThrow(/2 veces/)
    await expect(runTool(tools, 'edit_file', { path: 'index.html', old: '', new: 'b' })).rejects.toThrow(ToolError)
    await expect(runTool(tools, 'edit_file', { path: 'otro.html', old: 'a', new: 'b' })).rejects.toThrow(/no existe/)
    expect(staging.read('index.html')!.toString()).toBe('<p>a</p><p>a</p>')
  })

  it('delete_file borra y falla si no existe', async () => {
    const tools = buildStage()
    await runTool(tools, 'write_file', { path: 'a.html', content: 'a' })
    expect(await runTool(tools, 'delete_file', { path: 'a.html' })).toEqual({ path: 'a.html', deleted: true })
    expect(staging.list()).toEqual([])
    await expect(runTool(tools, 'delete_file', { path: 'a.html' })).rejects.toThrow(/no existe/)
  })
})
