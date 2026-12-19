import { tool, type Tool } from 'ai'
import { z } from 'zod'
import { PathError } from '../tree/paths.js'
import { LimitError, type Staging } from '../tree/staging.js'
import type { ChatEvent } from './messages.js'
import { briefSchema, StageError, type Conversation, type Stage } from './stages.js'

/** Error de una herramienta: el AI SDK se lo devuelve al modelo como resultado fallido. */
export class ToolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ToolError'
  }
}

export interface ToolCtx {
  /** Área temporal del turno: parte del borrador; en brief y propuestas solo se lee. */
  staging: Staging
  conversation: Conversation
  emit: (event: ChatEvent) => void
}

interface ToolDef {
  name: string
  stages: readonly Stage[]
  create: (ctx: ToolCtx) => Tool
}

const ALL: readonly Stage[] = ['brief', 'proposals', 'build']
const MAX_READ_CHARS = 100_000
const MAX_CONTENT = 2 * 1024 * 1024
export const STYLE_GUIDE_FIRST = 'Primero llamá save_style_guide'

/** Ejecuta `fn` traduciendo errores esperables (ruta, límite, etapa) a `ToolError`. */
function guard<T>(fn: () => T): T {
  try {
    return fn()
  } catch (e) {
    if (e instanceof PathError || e instanceof LimitError || e instanceof StageError) throw new ToolError(e.message)
    throw e
  }
}

function requireStyleGuide(ctx: ToolCtx): void {
  if (ctx.conversation.state().styleGuide === null) throw new ToolError(STYLE_GUIDE_FIRST)
}

function decodeText(data: Buffer): string | null {
  if (data.includes(0)) return null
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    return null
  }
}

/**
 * Registro de herramientas: cada una declara en qué etapas existe. Las próximas
 * (`create_proposal`, `use_attachment`, `fetch_url`, búsqueda web) se suman acá.
 */
const REGISTRY: ToolDef[] = [
  {
    name: 'list_files',
    stages: ALL,
    create: (ctx) =>
      tool({
        description: 'Lista los archivos del borrador. `prefix` filtra por carpeta (por ejemplo "_partials").',
        inputSchema: z.object({ prefix: z.string().max(200).optional() }),
        execute: async ({ prefix }) => guard(() => ({ files: ctx.staging.list(prefix) })),
      }),
  },
  {
    name: 'read_file',
    stages: ALL,
    create: (ctx) =>
      tool({
        description: 'Lee un archivo de texto del borrador.',
        inputSchema: z.object({ path: z.string().max(300) }),
        execute: async ({ path }) =>
          guard(() => {
            const data = ctx.staging.read(path)
            if (data === null) throw new ToolError(`${path} no existe`)
            const text = decodeText(data)
            if (text === null) return { path, binary: true, bytes: data.length }
            if (text.length > MAX_READ_CHARS) return { path, content: text.slice(0, MAX_READ_CHARS), truncated: true }
            return { path, content: text }
          }),
      }),
  },
  {
    name: 'save_brief',
    stages: ['brief'],
    create: (ctx) =>
      tool({
        description:
          'Guarda el brief del sitio cuando ya conversaste público, objetivo, referencias y tono. El usuario lo ve como tarjeta y debe confirmarlo; la etapa no cambia hasta entonces.',
        inputSchema: briefSchema,
        execute: async (input) => {
          const brief = guard(() => ctx.conversation.saveBrief(input))
          ctx.emit({ type: 'brief-pending', brief })
          return { saved: true, note: 'Brief guardado. Esperá a que el usuario lo confirme o pida cambios.' }
        },
      }),
  },
  {
    name: 'save_style_guide',
    stages: ['build'],
    create: (ctx) =>
      tool({
        description: 'Guarda el manual de estilo (Markdown): fuentes, paleta, espaciado, tono y lo que no se hace. Reemplaza el anterior.',
        inputSchema: z.object({ markdown: z.string().min(1).max(50_000) }),
        execute: async ({ markdown }) => {
          guard(() => ctx.conversation.saveStyleGuide(markdown))
          return { saved: true }
        },
      }),
  },
  {
    name: 'write_file',
    stages: ['build'],
    create: (ctx) =>
      tool({
        description: 'Crea o reemplaza un archivo de texto del sitio.',
        inputSchema: z.object({ path: z.string().max(300), content: z.string().max(MAX_CONTENT) }),
        execute: async ({ path, content }) => {
          requireStyleGuide(ctx)
          const data = Buffer.from(content, 'utf8')
          return guard(() => {
            ctx.staging.write(path, data)
            return { path, bytes: data.length }
          })
        },
      }),
  },
  {
    name: 'edit_file',
    stages: ['build'],
    create: (ctx) =>
      tool({
        description: 'Reemplaza en un archivo el texto `old` por `new`. `old` debe aparecer exactamente una vez.',
        inputSchema: z.object({ path: z.string().max(300), old: z.string().max(MAX_CONTENT), new: z.string().max(MAX_CONTENT) }),
        execute: async (input) => {
          requireStyleGuide(ctx)
          return guard(() => {
            if (input.old === '') throw new ToolError('`old` no puede estar vacío')
            const data = ctx.staging.read(input.path)
            if (data === null) throw new ToolError(`${input.path} no existe`)
            const text = decodeText(data)
            if (text === null) throw new ToolError(`${input.path} no es un archivo de texto`)
            const count = text.split(input.old).length - 1
            if (count !== 1) throw new ToolError(`\`old\` aparece ${count} veces en ${input.path}; tiene que aparecer exactamente una`)
            const i = text.indexOf(input.old)
            ctx.staging.write(input.path, Buffer.from(text.slice(0, i) + input.new + text.slice(i + input.old.length), 'utf8'))
            return { path: input.path }
          })
        },
      }),
  },
  {
    name: 'delete_file',
    stages: ['build'],
    create: (ctx) =>
      tool({
        description: 'Borra un archivo del sitio.',
        inputSchema: z.object({ path: z.string().max(300) }),
        execute: async ({ path }) => {
          requireStyleGuide(ctx)
          return guard(() => {
            if (!ctx.staging.remove(path)) throw new ToolError(`${path} no existe`)
            return { path, deleted: true }
          })
        },
      }),
  },
]

/** Herramientas que recibe el modelo en `stage`: el orden de etapas no se puede saltear. */
export function toolsFor(stage: Stage, ctx: ToolCtx): Record<string, Tool> {
  const out: Record<string, Tool> = {}
  for (const def of REGISTRY) if (def.stages.includes(stage)) out[def.name] = def.create(ctx)
  return out
}
