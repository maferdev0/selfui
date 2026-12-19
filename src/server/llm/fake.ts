import type { LanguageModel } from 'ai'
import type { Provider } from './providers.js'

/** Interfaz de modelo de lenguaje que espera el `ai` instalado (especificación v4). */
type LanguageModelV4 = Extract<LanguageModel, { specificationVersion: 'v4' }>
type CallOptions = Parameters<LanguageModelV4['doStream']>[0]
type StreamResult = Awaited<ReturnType<LanguageModelV4['doStream']>>
type StreamPart = StreamResult['stream'] extends ReadableStream<infer P> ? P : never
type GenerateResult = Awaited<ReturnType<LanguageModelV4['doGenerate']>>

export type FakeStep = { text: string } | { tool: string; input: unknown } | { error: string }
export type FakeCall = CallOptions & { modelId: string }

const usage = (input: number, output: number) => ({
  inputTokens: { total: input, noCache: input, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: output, text: output, reasoning: undefined },
})

/**
 * Proveedor simulado para tests y para `SELFUI_FAKE_LLM=1`. Cada `script()` encola un turno.
 * Cada llamada al modelo consume pasos del turno en curso: texto hasta el primer `tool`
 * (las herramientas consecutivas salen juntas, como llamadas en paralelo); al ejecutarse las
 * herramientas, el AI SDK vuelve a llamar y sigue el mismo turno. Un paso `{ error }` hace
 * fallar el stream en ese punto.
 */
export class FakeProvider implements Provider {
  /** Opciones recibidas en cada llamada (prompt, herramientas, providerOptions…), en orden. */
  readonly calls: FakeCall[] = []
  private turns: { steps: FakeStep[]; delayMs: number }[] = []
  private toolSeq = 0

  constructor(private models: { id: string; label: string }[] = [{ id: 'basic', label: 'Modelo simulado' }]) {}

  /** Encola un turno. `delayMs`: espera entre partes del stream (para ver un turno largo en curso). */
  script(steps: FakeStep[], opts: { delayMs?: number } = {}): void {
    this.turns.push({ steps: [...steps], delayMs: opts.delayMs ?? 0 })
  }

  /** Descarta los turnos encolados que no se usaron. */
  reset(): void {
    this.turns = []
  }

  async listModels(): Promise<{ id: string; label: string }[]> {
    return this.models.map((m) => ({ ...m }))
  }

  webSearchTool(): null {
    return null
  }

  languageModel(id: string): LanguageModelV4 {
    return {
      specificationVersion: 'v4',
      provider: 'fake',
      modelId: id,
      supportedUrls: {},
      doGenerate: async (options) => this.generate(id, options),
      doStream: async (options) => this.stream(id, options),
    }
  }

  /** Pasos de la próxima respuesta del modelo: textos hasta herramientas o error, inclusive. */
  private nextResponse(modelId: string, options: CallOptions): { steps: FakeStep[]; delayMs: number } {
    this.calls.push({ ...options, modelId })
    const current = this.turns[0]
    if (!current) throw new Error('FakeProvider: no hay guion para esta llamada; usá script() antes')
    const turn = current.steps
    const out: FakeStep[] = []
    while (turn.length > 0) {
      const step = turn[0]!
      if ('tool' in step) {
        while (turn[0] && 'tool' in turn[0]) out.push(turn.shift()!)
        break
      }
      out.push(turn.shift()!)
      if ('error' in step) break
    }
    if (turn.length === 0) this.turns.shift()
    return { steps: out, delayMs: current.delayMs }
  }

  private toolCall(step: { tool: string; input: unknown }) {
    return { type: 'tool-call' as const, toolCallId: `fake-call-${++this.toolSeq}`, toolName: step.tool, input: JSON.stringify(step.input ?? {}) }
  }

  private generate(modelId: string, options: CallOptions): GenerateResult {
    const { steps } = this.nextResponse(modelId, options)
    const content: GenerateResult['content'] = []
    for (const step of steps) {
      if ('error' in step) throw new Error(step.error)
      if ('text' in step) content.push({ type: 'text', text: step.text })
      else content.push(this.toolCall(step))
    }
    const hasTools = steps.some((s) => 'tool' in s)
    return {
      content,
      finishReason: { unified: hasTools ? 'tool-calls' : 'stop', raw: undefined },
      usage: usage(JSON.stringify(options.prompt).length, content.length),
      warnings: [],
    }
  }

  private stream(modelId: string, options: CallOptions): StreamResult {
    const { steps, delayMs } = this.nextResponse(modelId, options)
    const parts: (StreamPart | { fail: string })[] = [{ type: 'stream-start', warnings: [] }]
    let textId = 0
    let output = 0
    for (const step of steps) {
      if ('error' in step) {
        parts.push({ fail: step.error })
        break
      }
      if ('text' in step) {
        const id = `fake-text-${++textId}`
        parts.push({ type: 'text-start', id })
        for (const delta of step.text.match(/\S+\s*|\s+/g) ?? []) {
          parts.push({ type: 'text-delta', id, delta })
          output++
        }
        parts.push({ type: 'text-end', id })
      } else {
        parts.push(this.toolCall(step))
        output++
      }
    }
    if (!steps.some((s) => 'error' in s)) {
      parts.push({
        type: 'finish',
        finishReason: { unified: steps.some((s) => 'tool' in s) ? 'tool-calls' : 'stop', raw: undefined },
        usage: usage(JSON.stringify(options.prompt).length, output),
      })
    }
    const signal = options.abortSignal
    let i = 0
    const stream = new ReadableStream<StreamPart>({
      async pull(controller) {
        // Una parte por vuelta del event loop (o cada `delayMs`), para que detener a mitad sea observable.
        await new Promise((resolve) => (delayMs > 0 ? setTimeout(resolve, delayMs) : setImmediate(resolve)))
        if (signal?.aborted) return controller.error(signal.reason ?? new Error('aborted'))
        const part = parts[i++]
        if (part === undefined) return controller.close()
        if ('fail' in part) return controller.error(new Error(part.fail))
        controller.enqueue(part)
      },
    })
    return { stream }
  }
}
