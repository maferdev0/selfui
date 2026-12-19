import { generateText, isStepCount, streamText, type LanguageModel, type Tool } from 'ai'
import type { Deps } from '../app.js'
import { getProvider } from '../llm/providers.js'
import { capabilitiesFor, parseModelRef, type ModelRef } from '../llm/capabilities.js'
import { effortOptions } from '../llm/effort.js'
import { finalizeManifest } from '../site/validate.js'
import { siteInfo } from '../site/serve.js'
import { ProposalStore } from '../proposals/store.js'
import { AttachmentStore, attachmentRenderer, checkAttachments, UnknownAttachmentError, UnsupportedAttachmentsError } from '../attachments/store.js'
import { fetchUrl } from '../web/fetchUrl.js'
import { Staging } from '../tree/staging.js'
import { BranchLimitError, ForkDepthError, type Manifest, type VNode } from '../versions/store.js'
import { Channel } from './channel.js'
import { MessageStore, type ChatEvent, type MessageStatus, type Part } from './messages.js'
import { compact, contextFor, estimateTokens, needsCompaction, pending, textTokens, type CompactionDeps } from './compaction.js'
import { buildSystemPrompt, type Locale } from './prompt.js'
import { Conversation, type ConversationState, type Stage } from './stages.js'
import { toolsFor } from './tools.js'

/** Ya hay un turno en curso (las rutas responden 409). */
export class BusyError extends Error {
  constructor() {
    super('ya hay un turno en curso')
    this.name = 'BusyError'
  }
}

/** No hay modelo elegido o su proveedor no tiene clave (409 `no_model`). */
export class NoModelError extends Error {
  constructor() {
    super('no hay un modelo disponible: elegí uno en Ajustes y cargá la clave de su proveedor')
    this.name = 'NoModelError'
  }
}

/** Pedido que no corresponde al estado de la conversación; `code` lo distingue para la API. */
export class ConflictError extends Error {
  constructor(
    readonly code: 'already_started' | 'not_found' | 'invalid_target' | 'wrong_stage' | 'has_errors' | 'used',
    message: string,
  ) {
    super(message)
    this.name = 'ConflictError'
  }
}

export type EngineDeps = Pick<Deps, 'db' | 'config' | 'settings' | 'store' | 'keys' | 'llm'>

/** Máximo de pasos (llamadas al modelo con herramientas) por turno. */
export const MAX_STEPS = 40
const SUMMARY_MAX = 80
const MAX_NOTE_FILES = 50

interface ResolvedModel {
  ref: ModelRef
  model: LanguageModel
  providerOptions: Record<string, unknown>
  /** Búsqueda web nativa del proveedor, si está activada en Ajustes y el proveedor la tiene. */
  webSearch: Tool | null
}

interface Turn {
  messageId: string
  /** Borrador al empezar el turno: si cambia antes del cierre, el resultado se guarda como rama. */
  startDraftId: string | null
  controller: AbortController
  channel: Channel
  done: Promise<void>
}

interface TurnSpec {
  /** Mensajes desde este `seq` quedan reemplazados; el borrador vuelve al padre del primer nodo que produjeron. */
  rollbackFromSeq?: number
  /** Mensaje del usuario que abre el turno: adjuntos y texto. */
  userParts?: Part[]
  opening?: boolean
  /**
   * Cambios de estado que abren el turno, dentro de la misma transacción (si fallan, no queda nada).
   * Devuelve la nota de sistema que dispara el turno (si no la insertó él mismo) y eventos para el principio del stream.
   */
  prepare?: () => { note?: string; events?: ChatEvent[] }
}

interface NoteTexts {
  moved: (id: string, files: string) => string
  errors: (id: string, errors: string[]) => string
  discarded: (files: string) => string
  branched: (base: string, node: string, draft: string) => string
  continued: (base: string, node: string, draft: string) => string
  root: string
  opening: string
  none: string
  more: (n: number) => string
  summary: string
  changes: (files: string) => string
  stopped: string
  proposalSummary: (title: string) => string
  useProposal: (title: string, node: string) => string
  moreProposals: (round: number, note?: string) => string
}

const NOTES: Record<Locale, NoteTexts> = {
  es: {
    moved: (id, files) => `El borrador ahora está en el nodo ${id}. Archivos distintos: ${files}. Releé antes de editar.`,
    errors: (id, errors) => `La versión ${id} tiene errores y no se puede publicar:\n${errors.map((e) => `- ${e}`).join('\n')}\nCorregilos antes de seguir.`,
    discarded: (files) => `El turno anterior se interrumpió; sus cambios no se guardaron: ${files}. El borrador no los tiene.`,
    branched: (base, node, draft) =>
      `El resultado de este turno se guardó como una rama desde el nodo ${base} (versión ${node}) porque el borrador se movió durante el turno; el borrador sigue en el nodo ${draft}.`,
    continued: (base, node, draft) =>
      `El resultado de este turno sigue desde el nodo ${base} (versión ${node}); el borrador queda en el nodo ${draft}, donde el usuario lo movió durante el turno.`,
    root: 'inicial',
    opening:
      'La conversación empieza ahora. Escribí vos el primer mensaje: presentate en una línea y empezá el brief con la primera pregunta.',
    none: 'ninguno',
    more: (n) => `y ${n} más`,
    summary:
      'Resumí en una sola línea de no más de 80 caracteres, en español, qué cambió en el sitio. Solo la línea: sin comillas, sin punto final, sin Markdown.',
    changes: (files) => `Cambios en ${files}`,
    stopped: 'Turno detenido',
    proposalSummary: (title) => `Propuesta: ${title}`,
    useProposal: (title, node) =>
      `El usuario eligió la propuesta «${title}»: sus archivos son ahora el borrador (versión ${node}) y la etapa pasó a desarrollo. Tu primera acción es llamar save_style_guide con el manual de estilo derivado de esta propuesta y del brief; después contale en pocas líneas qué sigue.`,
    moreProposals: (round, note) =>
      `El usuario pidió más propuestas (ronda ${round}). Las anteriores siguen en la galería: creá nuevas que difieran de todas en tipografía, estructura, color y tono.${note ? `\nNota del usuario: ${note}` : ''}`,
  },
  en: {
    moved: (id, files) => `The draft is now at node ${id}. Changed files: ${files}. Re-read before editing.`,
    errors: (id, errors) => `Version ${id} has errors and cannot be published:\n${errors.map((e) => `- ${e}`).join('\n')}\nFix them before going on.`,
    discarded: (files) => `The previous turn was interrupted; its changes were not saved: ${files}. The draft does not have them.`,
    branched: (base, node, draft) =>
      `This turn's result was saved as a branch from node ${base} (version ${node}) because the draft moved during the turn; the draft stays at node ${draft}.`,
    continued: (base, node, draft) =>
      `This turn's result continues from node ${base} (version ${node}); the draft stays at node ${draft}, where the user moved it during the turn.`,
    root: 'initial',
    opening: 'The conversation starts now. You write the first message: introduce yourself in one line and start the brief with the first question.',
    none: 'none',
    more: (n) => `and ${n} more`,
    summary: 'Summarize in a single line of at most 80 characters, in English, what changed on the site. Only the line: no quotes, no final period, no Markdown.',
    changes: (files) => `Changes to ${files}`,
    stopped: 'Turn stopped',
    proposalSummary: (title) => `Proposal: ${title}`,
    useProposal: (title, node) =>
      `The user chose the proposal "${title}": its files are now the draft (version ${node}) and the stage moved to build. Your first action is to call save_style_guide with the style guide derived from this proposal and the brief; then say briefly what comes next.`,
    moreProposals: (round, note) =>
      `The user asked for more proposals (round ${round}). The earlier ones stay in the gallery: create new ones that differ from all of them in typography, structure, color and tone.${note ? `\nUser note: ${note}` : ''}`,
  },
}

const isDerived = (p: string) => p === '_derived' || p.startsWith('_derived/')

function changedFiles(before: Manifest, after: Manifest): string[] {
  const out = new Set<string>()
  for (const [p, h] of Object.entries(after)) if (before[p] !== h) out.add(p)
  for (const p of Object.keys(before)) if (!(p in after)) out.add(p)
  return [...out].filter((p) => !isDerived(p)).sort()
}

function clip(s: string, max = SUMMARY_MAX): string {
  return s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`
}

function oneLine(text: string): string {
  const line = text.split('\n').map((l) => l.trim()).find((l) => l !== '') ?? ''
  return clip(line.replace(/^["'«“`*#>\-\s]+/, '').replace(/["'»”`*\s.]+$/, ''))
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/**
 * Motor de la única conversación: un turno a la vez, herramientas según la etapa, cambios en un
 * área temporal que se confirma como un nodo solo si el turno termina bien.
 */
export class Engine {
  readonly messages: MessageStore
  readonly conversation: Conversation
  readonly proposals: ProposalStore
  readonly attachments: AttachmentStore
  private turn: Turn | null = null
  private compacting = false

  constructor(private deps: EngineDeps) {
    this.messages = new MessageStore(deps.db)
    this.conversation = new Conversation(deps.db)
    this.proposals = new ProposalStore(deps.db)
    this.attachments = new AttachmentStore(deps.db, deps.config.dataDir)
    // Un turno que quedó colgado por un reinicio no se retoma: queda detenido.
    this.messages.abortStreaming()
    this.conversation.setRunning(null)
  }

  /** Id del mensaje del asistente que se está generando, o null. */
  get running(): string | null {
    return this.turn?.messageId ?? null
  }

  isRunning(): boolean {
    return this.turn !== null || this.compacting
  }

  state(): ConversationState {
    return this.conversation.state()
  }

  private get locale(): Locale {
    return this.deps.settings.get('locale') === 'en' ? 'en' : 'es'
  }

  start(): AsyncIterable<ChatEvent> {
    this.ensureIdle()
    if (this.messages.count() > 0) throw new ConflictError('already_started', 'la conversación ya empezó')
    return this.begin(this.resolveModel(), { opening: true })
  }

  /**
   * Mensaje del usuario con adjuntos opcionales. Antes de abrir el turno: un id inexistente lanza
   * `UnknownAttachmentError` y un tipo que el modelo no lee, `UnsupportedAttachmentsError`.
   */
  send(input: { text: string; attachmentIds: string[] }): AsyncIterable<ChatEvent> {
    this.ensureIdle()
    const attachments = [...new Set(input.attachmentIds)].map((id) => {
      const a = this.attachments.get(id)
      if (!a) throw new UnknownAttachmentError(id)
      return a
    })
    const model = this.resolveModel()
    const kinds = attachments.map((a) => a.kind)
    const check = checkAttachments(kinds, capabilitiesFor(model.ref, this.deps.settings.get('modelOverrides')))
    if (!check.ok) throw new UnsupportedAttachmentsError(check.unsupported as typeof kinds, [...new Set(kinds)])
    const parts: Part[] = attachments.map((a) => ({ type: 'attachment', id: a.id }))
    if (input.text !== '') parts.push({ type: 'text', text: input.text })
    return this.begin(model, { userParts: parts })
  }

  regenerate(messageId: string): AsyncIterable<ChatEvent> {
    this.ensureIdle()
    const target = this.messages.get(messageId)
    if (!target || target.superseded) throw new ConflictError('not_found', 'mensaje inexistente')
    if (target.role !== 'assistant') throw new ConflictError('invalid_target', 'solo se regeneran respuestas del asistente')
    return this.begin(this.resolveModel(), { rollbackFromSeq: target.seq })
  }

  editAndResend(messageId: string, text: string): AsyncIterable<ChatEvent> {
    this.ensureIdle()
    const target = this.messages.get(messageId)
    if (!target || target.superseded) throw new ConflictError('not_found', 'mensaje inexistente')
    if (target.role !== 'user') throw new ConflictError('invalid_target', 'solo se editan mensajes del usuario')
    // Se edita el texto; los adjuntos del mensaje se conservan.
    const kept = target.parts.filter((p) => p.type === 'attachment')
    return this.begin(this.resolveModel(), { rollbackFromSeq: target.seq, userParts: [...kept, { type: 'text', text }] })
  }

  /**
   * "Usar esta": la propuesta pasa a ser un nodo hijo del borrador (o la primera raíz), la etapa
   * pasa a `build` sin manual de estilo y arranca un turno que debe llamar `save_style_guide`.
   * Todo en una transacción: si el árbol rechaza el nodo (ramas, bifurcación), nada cambia.
   */
  useProposal(id: string): AsyncIterable<ChatEvent> {
    this.ensureIdle()
    const proposal = this.proposals.get(id)
    if (!proposal) throw new ConflictError('not_found', 'propuesta inexistente')
    if (proposal.errors.length > 0) throw new ConflictError('has_errors', 'la propuesta tiene errores')
    this.ensureStage('proposals')
    const model = this.resolveModel()
    const t = NOTES[this.locale]
    return this.begin(model, {
      prepare: () => {
        const { store } = this.deps
        // La nota que abre el turno es el mensaje del nodo: marca el punto que editar o regenerar no puede cruzar.
        const note = this.messages.insert({ role: 'system', parts: [], status: 'complete' })
        const node = store.commit({ parentId: store.draft()?.id ?? null, manifest: proposal.manifest, summary: t.proposalSummary(proposal.title), messageId: note.id })
        this.messages.update(note.id, { parts: [{ type: 'text', text: t.useProposal(proposal.title, node.id) }], nodeId: node.id })
        this.conversation.setStage('build')
        this.conversation.clearStyleGuide()
        this.conversation.setLastDraft(node.id)
        this.proposals.markUsed(proposal.id)
        return { events: [{ type: 'node', node }, { type: 'stage', stage: 'build' }] }
      },
    })
  }

  /** El usuario descarta una propuesta de la galería; una ya usada queda como registro. */
  discardProposal(id: string): void {
    this.ensureIdle()
    const proposal = this.proposals.get(id)
    if (!proposal) throw new ConflictError('not_found', 'propuesta inexistente')
    if (proposal.used) throw new ConflictError('used', 'esa propuesta ya se usó')
    this.proposals.delete(id)
  }

  /** "Generar más": nueva ronda y un turno de propuestas que tiene que diferir de las existentes. */
  moreProposals(note?: string): AsyncIterable<ChatEvent> {
    this.ensureIdle()
    this.ensureStage('proposals')
    const model = this.resolveModel()
    return this.begin(model, { prepare: () => ({ note: NOTES[this.locale].moreProposals(this.proposals.newRound(), note) }) })
  }

  /** "Nuevas propuestas": de `build` vuelve a `proposals` sin tocar el sitio ni el manual. */
  redesign(): ConversationState {
    this.ensureIdle()
    this.ensureStage('build')
    this.deps.db.transaction(() => {
      this.conversation.setStage('proposals')
      this.proposals.newRound()
    })()
    return this.conversation.state()
  }

  /** Compactación a pedido; devuelve el `seq` hasta el que se resumió (sin cambios si no había nada). */
  async compact(): Promise<number> {
    this.ensureIdle()
    const model = this.resolveModel()
    this.compacting = true
    try {
      return await compact(this.compactionDeps(model))
    } finally {
      this.compacting = false
    }
  }

  private compactionDeps(model: ResolvedModel, excludeId?: string, signal?: AbortSignal): CompactionDeps {
    const caps = capabilitiesFor(model.ref, this.deps.settings.get('modelOverrides'))
    const render = attachmentRenderer(this.attachments, caps, this.locale)
    return {
      messages: this.messages,
      conversation: this.conversation,
      model: model.model,
      providerOptions: model.providerOptions,
      locale: this.locale,
      excludeId,
      signal,
      attachmentParts: render,
    }
  }

  /** Detiene el turno en curso; true si había uno. */
  stop(): boolean {
    if (!this.turn) return false
    this.turn.controller.abort()
    return true
  }

  /** Eventos siguientes del turno en curso, precedidos de `resync`; null si no hay turno. */
  subscribe(): AsyncIterable<ChatEvent> | null {
    return this.turn ? this.turn.channel.subscribe([{ type: 'resync' }]) : null
  }

  /** Espera a que termine el turno en curso, si lo hay. */
  async idle(): Promise<void> {
    await this.turn?.done
  }

  confirmBrief(): ConversationState {
    this.conversation.confirmBrief()
    return this.conversation.state()
  }

  private ensureIdle(): void {
    if (this.turn || this.compacting) throw new BusyError()
  }

  private ensureStage(stage: Stage): void {
    if (this.conversation.state().stage !== stage) throw new ConflictError('wrong_stage', `solo se puede en la etapa ${stage}`)
  }

  private resolveModel(): ResolvedModel {
    const ref = this.deps.settings.get('currentModel')
    const parsed = ref ? parseModelRef(ref) : null
    const provider = parsed ? getProvider(this.deps, parsed.provider) : null
    if (!ref || !parsed || !provider) throw new NoModelError()
    return {
      ref: ref as ModelRef,
      model: provider.languageModel(parsed.id),
      providerOptions: effortOptions(ref as ModelRef, this.deps.settings.get('currentEffort'), this.deps.settings.get('modelOverrides')),
      webSearch: this.deps.settings.get('webSearch') ? provider.webSearchTool(parsed.id) : null,
    }
  }

  private fileList(files: string[]): string {
    const t = NOTES[this.locale]
    const shown = files.slice(0, MAX_NOTE_FILES).join(', ')
    return files.length === 0 ? t.none : files.length > MAX_NOTE_FILES ? `${shown} ${t.more(files.length - MAX_NOTE_FILES)}` : shown
  }

  /** Nota si el borrador cambió por fuera del chat desde el último turno. */
  private movedNote(draft: VNode | null, lastDraftId: string | null): string | null {
    if (!draft || draft.id === lastDraftId) return null
    const last = lastDraftId ? this.deps.store.get(lastDraftId) : null
    const files = last ? changedFiles(last.manifest, draft.manifest) : Object.keys(draft.manifest).filter((p) => !isDerived(p)).sort()
    return NOTES[this.locale].moved(draft.id, this.fileList(files))
  }

  /** Una nota de sistema idéntica ya está en el historial vigente. */
  private hasNote(text: string): boolean {
    return this.messages.active().some((m) => m.role === 'system' && m.parts.some((p) => p.type === 'text' && p.text === text))
  }

  /** Prepara el turno en una transacción (mensajes, rama, turno en curso) y lo lanza en segundo plano. */
  private begin(model: ResolvedModel, spec: TurnSpec): AsyncIterable<ChatEvent> {
    const { store, db } = this.deps
    const t = NOTES[this.locale]
    const prepared = db.transaction(() => {
      const opened = spec.prepare?.()
      const state = this.conversation.state()
      const notes: string[] = []
      let base = store.draft()
      let rolledBack = false
      if (spec.rollbackFromSeq !== undefined) {
        const replaced = this.messages.supersedeFrom(spec.rollbackFromSeq)
        // Un resumen que incluye mensajes reemplazados ya no es válido: se reenvía el historial vigente y se recompacta si hace falta.
        if (spec.rollbackFromSeq <= state.summaryUptoSeq) this.conversation.clearSummary()
        // Una nota de sistema con nodo es la de "Usar esta": la etapa y el manual no se pueden deshacer.
        if (replaced.some((m) => m.role === 'system' && m.nodeId !== null)) {
          throw new ConflictError('invalid_target', 'ese mensaje es anterior a la propuesta elegida; no se puede volver antes de ella')
        }
        const first = replaced.find((m) => m.nodeId !== null)
        const node = first?.nodeId ? store.get(first.nodeId) : null
        if (node) {
          // Sin el padre (podado) no hay de dónde ramificar: arrancar de cero perdería el sitio.
          if (node.parentPruned) throw new ConflictError('invalid_target', 'la versión de ese mensaje perdió su historial anterior por la poda')
          base = node.parentId ? store.goto(node.parentId) : null
          rolledBack = true
        }
      }
      // Tras volver atrás, el borrador lo movió el propio chat: no hay nada que avisar.
      const moved = rolledBack ? null : this.movedNote(store.draft(), state.lastDraftId)
      if (moved) notes.push(moved)
      if (base?.hasErrors) {
        const note = t.errors(base.id, base.errors)
        if (!this.hasNote(note)) notes.push(note)
      }
      if (spec.opening) notes.push(t.opening)
      if (opened?.note) notes.push(opened.note)
      // Los límites del árbol, antes de que el modelo corra: un turno que solo podría fallar al
      // confirmar no se paga. Solo en `build` se escribe el sitio. `commit` vuelve a comprobarlos.
      if (state.stage === 'build') store.assertCanCommit(base?.id ?? null)

      for (const text of notes) this.messages.insert({ role: 'system', parts: [{ type: 'text', text }], status: 'complete' })
      if (spec.userParts !== undefined) this.messages.insert({ role: 'user', parts: spec.userParts, status: 'complete' })
      const assistant = this.messages.insert({ role: 'assistant', parts: [], status: 'streaming', model: model.ref })
      this.conversation.setRunning(assistant.id)
      const startDraftId = store.draft()?.id ?? null
      this.conversation.setLastDraft(startDraftId)
      return { messageId: assistant.id, base, stage: state.stage, startDraftId, events: opened?.events ?? [] }
    })()

    const channel = new Channel()
    const events = channel.subscribe(prepared.events)
    const turn: Turn = { messageId: prepared.messageId, startDraftId: prepared.startDraftId, controller: new AbortController(), channel, done: Promise.resolve() }
    this.turn = turn
    turn.done = this.execute(turn, model, prepared.base, prepared.stage)
    return events
  }

  private async execute(turn: Turn, model: ResolvedModel, base: VNode | null, stage: Stage): Promise<void> {
    const { store } = this.deps
    const signal = turn.controller.signal
    const emit = (event: ChatEvent) => turn.channel.push(event)
    const parts: Part[] = []
    const persist = () => this.messages.update(turn.messageId, { parts })
    const append = (type: 'text' | 'reasoning', text: string) => {
      const last = parts.at(-1)
      if (last && last.type === type) last.text += text
      else parts.push({ type, text })
    }
    const toolPart = (id: string) => parts.find((p): p is Extract<Part, { type: 'tool' }> => p.type === 'tool' && p.id === id)

    let staging: Staging | null = null
    let status: MessageStatus
    let final: ChatEvent
    let discarded: string[] | null = null
    try {
      staging = new Staging(store, base)
      const state = this.conversation.state()
      const instructions = buildSystemPrompt({
        stage,
        brief: state.brief,
        briefConfirmed: state.briefConfirmed,
        styleGuide: state.styleGuide,
        fileList: staging.list(),
        draftId: base?.id ?? null,
        locale: this.locale,
        proposals: stage === 'proposals' ? this.proposals.list().filter((p) => p.errors.length === 0).map((p) => ({ round: p.round, title: p.title, axes: p.axes })) : undefined,
      })
      const cdeps = this.compactionDeps(model, turn.messageId, signal)
      await this.compactIfNeeded(cdeps, model.ref, instructions, emit)
      if (signal.aborted) throw signal.reason
      const tools = toolsFor(stage, {
        staging,
        conversation: this.conversation,
        emit,
        store,
        site: siteInfo(this.deps),
        proposals: this.proposals,
        attachments: this.attachments,
        fetchUrl,
      })
      if (model.webSearch) tools.web_search = model.webSearch
      const result = streamText({
        model: model.model,
        instructions,
        messages: contextFor(cdeps),
        tools,
        stopWhen: isStepCount(MAX_STEPS),
        abortSignal: signal,
        providerOptions: model.providerOptions as never,
        onError: () => {},
      })
      for await (const part of result.fullStream) {
        switch (part.type) {
          case 'text-delta':
            append('text', part.text)
            emit({ type: 'text-delta', text: part.text })
            break
          case 'reasoning-delta':
            append('reasoning', part.text)
            emit({ type: 'reasoning-delta', text: part.text })
            break
          case 'tool-call':
            parts.push({ type: 'tool', id: part.toolCallId, name: part.toolName, input: part.input })
            persist()
            emit({ type: 'tool-start', id: part.toolCallId, name: part.toolName, input: part.input })
            break
          case 'tool-result': {
            if (part.preliminary) break
            const p = toolPart(part.toolCallId)
            if (p) p.output = part.output
            persist()
            emit({ type: 'tool-end', id: part.toolCallId, output: part.output })
            break
          }
          case 'tool-error': {
            const error = errorMessage(part.error)
            const p = toolPart(part.toolCallId)
            if (p) p.error = error
            persist()
            emit({ type: 'tool-end', id: part.toolCallId, output: null, error })
            break
          }
          case 'error':
            throw part.error
        }
      }
      if (signal.aborted) throw signal.reason

      if (staging.dirty()) {
        const manifest = staging.manifest()
        const changed = changedFiles(base?.manifest ?? {}, manifest)
        const fin = await finalizeManifest(store, manifest, siteInfo(this.deps))
        const summary = await this.summarize(model, changed, parts, signal)
        if (signal.aborted) throw signal.reason
        // Nodo, mensaje y borrador en una sola transacción: nunca un nodo junto a un mensaje fallido.
        const node = this.deps.db.transaction(() => {
          const current = store.draft()?.id ?? null
          // Igual que `commit` decide si abre una rama: hijos vivos, o una base archivada.
          const baseHadChildren = base ? base.archived || store.liveChildCount(base.id) > 0 : store.liveChildCount(null) > 0
          const created = store.commit({ parentId: base?.id ?? null, manifest: fin.manifest, summary, messageId: turn.messageId, errors: fin.errors })
          this.messages.update(turn.messageId, { parts, status: 'complete', nodeId: created.id })
          if (current !== turn.startDraftId && current !== null) {
            // El usuario movió el borrador durante el turno: el resultado queda como rama y el borrador no se toca.
            store.goto(current)
            this.conversation.setLastDraft(current)
            const t = NOTES[this.locale]
            const text = baseHadChildren ? t.branched(base?.id ?? t.root, created.id, current) : t.continued(base?.id ?? t.root, created.id, current)
            this.messages.insert({ role: 'system', parts: [{ type: 'text', text }], status: 'complete' })
          } else {
            this.conversation.setLastDraft(created.id)
          }
          return created
        })()
        emit({ type: 'node', node })
      }
      status = 'complete'
      final = { type: 'done', messageId: turn.messageId }
    } catch (e) {
      try {
        if (staging?.dirty()) discarded = changedFiles(base?.manifest ?? {}, staging.manifest())
      } catch {
        // Sin la lista no hay nota de descartados, pero el cierre del turno no se saltea.
      } finally {
        staging?.discard()
      }
      if (signal.aborted) {
        status = 'aborted'
        final = { type: 'error', message: NOTES[this.locale].stopped, code: 'aborted' }
      } else {
        status = 'error'
        final =
          e instanceof BranchLimitError
            ? { type: 'error', message: e.message, code: 'branch_limit' }
            : e instanceof ForkDepthError
              ? { type: 'error', message: e.message, code: 'fork_depth' }
              : { type: 'error', message: errorMessage(e) }
      }
    } finally {
      staging?.release()
    }
    try {
      this.messages.update(turn.messageId, { parts, status })
      // Las herramientas de escritura respondieron bien, pero nada quedó: el modelo tiene que saberlo.
      if (discarded) {
        const text = NOTES[this.locale].discarded(this.fileList(discarded))
        this.messages.insert({ role: 'system', parts: [{ type: 'text', text }], status: 'complete' })
      }
    } catch (e) {
      final = { type: 'error', message: errorMessage(e) }
    } finally {
      try {
        this.conversation.setRunning(null)
      } catch {
        // Si la base no responde, el arranque siguiente lo limpia.
      }
      this.turn = null
      emit(final)
      turn.channel.close()
    }
  }

  /** Al empezar el turno: si el contexto pasó el umbral del modelo, compacta; un fallo no frena el turno. */
  private async compactIfNeeded(cdeps: CompactionDeps, ref: ModelRef, instructions: string, emit: (e: ChatEvent) => void): Promise<void> {
    const { contextWindow } = capabilitiesFor(ref, this.deps.settings.get('modelOverrides'))
    const summary = this.conversation.state().summary
    const tokens = estimateTokens(pending(cdeps), (id) => this.attachments.get(id)) + textTokens(instructions) + (summary ? textTokens(summary) : 0)
    if (!needsCompaction(tokens, contextWindow)) return
    try {
      const before = this.conversation.state().summaryUptoSeq
      const uptoSeq = await compact(cdeps)
      if (uptoSeq !== before) emit({ type: 'compacted', uptoSeq })
    } catch (e) {
      if (cdeps.signal?.aborted) throw cdeps.signal.reason
      console.warn(`[chat] no se pudo compactar la conversación; el turno sigue sin compactar: ${errorMessage(e)}`)
    }
  }

  /** Resumen de una línea pedido al mismo modelo, sin herramientas; si falla, sale de los archivos. */
  private async summarize(model: ResolvedModel, changed: string[], parts: Part[], signal: AbortSignal): Promise<string> {
    const t = NOTES[this.locale]
    const reply = parts
      .filter((p): p is Extract<Part, { type: 'text' }> => p.type === 'text')
      .map((p) => p.text)
      .join('\n')
      .slice(-2000)
    try {
      const r = await generateText({
        model: model.model,
        instructions: t.summary,
        prompt: `${changed.join('\n')}\n\n${reply}`,
        abortSignal: signal,
        maxRetries: 0,
        providerOptions: model.providerOptions as never,
      })
      const line = oneLine(r.text)
      if (line !== '') return line
    } catch {
      // El resumen es accesorio: no hace fallar el turno.
    }
    return clip(t.changes(changed.length > 0 ? changed.join(', ') : t.none))
  }
}
