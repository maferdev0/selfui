import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react'
import { api, ApiError, sessionFetch } from '../api'
import { parseSse } from './sse'
import type { Brief, ChatEvent, ChatState, Message, Part, Proposal, Stage, VNode } from './types'

/** Mensajes por página del historial. */
export const PAGE_SIZE = 50
/**
 * Esperas entre intentos de volver a engancharse a un turno tras un corte de red. Cuentan los
 * fallos seguidos: un enganche que recibió eventos vuelve a empezar la cuenta.
 */
const RECONNECT_DELAYS_MS = [500, 1000, 2000, 4000, 8000]

/**
 * Lo que impidió abrir un turno (respuesta no 2xx) o lo que lo cortó (evento `error`). Cada forma
 * tiene su aviso en la consola.
 */
export type ChatProblem =
  | { kind: 'busy' }
  | { kind: 'no_model' }
  | { kind: 'unsupported'; unsupported: string[]; suggestedModels: string[] }
  | { kind: 'turn'; message: string; code?: string; messageId: string | null }
  /** `retry`: lo que se puede volver a intentar tal cual (p. ej. tras archivar una rama). */
  | { kind: 'conflict'; code: string; retry?: { kind: 'proposal'; id: string } }
  | { kind: 'compaction_failed' }
  | { kind: 'offline' }
  | { kind: 'reconnect_failed' }
  /** El brief quedó confirmado pero el turno que sigue no se abrió: falta «continuar». */
  | { kind: 'brief_followup'; reply: string; cause: ChatProblem['kind'] }

export interface ProposalRound {
  round: number
  proposals: Proposal[]
}

interface Model {
  loaded: boolean
  messages: Message[]
  hasMore: boolean
  loadingOlder: boolean
  state: ChatState | null
  rounds: ProposalRound[]
  currentRound: number
  /** Hay un turno nuestro o al que nos enganchamos. */
  running: boolean
  /** Mensaje del asistente que se está transmitiendo (sus partes salen de los eventos). */
  liveId: string | null
  problem: ChatProblem | null
  reconnecting: boolean
  /** Nodos vistos en eventos `node` en esta sesión (para avisar errores junto al mensaje). */
  nodes: Record<string, VNode>
  /** Última compactación vista: los mensajes hasta acá ya no los ve el modelo. */
  compactedUpto: number | null
  /** Sube con cada evento `node`: la vista previa se recarga. */
  nodeTick: number
}

type Action =
  | { type: 'loaded'; messages: Message[]; hasMore: boolean; state: ChatState; rounds: ProposalRound[]; currentRound: number }
  | { type: 'tail'; messages: Message[]; hasMore: boolean; live: 'own' | 'snapshot' | 'none' }
  | { type: 'older-start' }
  | { type: 'older'; messages: Message[]; hasMore: boolean }
  | { type: 'older-failed' }
  | { type: 'state'; state: ChatState }
  | { type: 'proposals'; rounds: ProposalRound[]; currentRound: number }
  | { type: 'running'; running: boolean }
  | { type: 'optimistic'; message: Message }
  | { type: 'events'; events: ChatEvent[] }
  | { type: 'problem'; problem: ChatProblem | null }
  | { type: 'reconnecting'; value: boolean }
  | { type: 'compacted'; uptoSeq: number }
  | { type: 'proposal-removed'; id: string }

const initial: Model = {
  loaded: false,
  messages: [],
  hasMore: false,
  loadingOlder: false,
  state: null,
  rounds: [],
  currentRound: 1,
  running: false,
  liveId: null,
  problem: null,
  reconnecting: false,
  nodes: {},
  compactedUpto: null,
  nodeTick: 0,
}

/** Une la página más nueva con lo ya cargado: lo anterior a ella se conserva, el resto se reemplaza. */
function mergeTail(loaded: Message[], tail: Message[]): Message[] {
  if (tail.length === 0) return loaded.filter((m) => !m.id.startsWith('local:'))
  const from = tail[0]!.seq
  return [...loaded.filter((m) => m.seq < from && !m.id.startsWith('local:')), ...tail]
}

/** Aplica un evento a las partes del mensaje en curso (igual que las arma el servidor). */
function applyToParts(parts: Part[], e: ChatEvent): Part[] {
  switch (e.type) {
    case 'text-delta':
    case 'reasoning-delta': {
      const kind = e.type === 'text-delta' ? 'text' : 'reasoning'
      const last = parts.at(-1)
      if (last && last.type === kind) return [...parts.slice(0, -1), { type: kind, text: last.text + e.text }]
      return [...parts, { type: kind, text: e.text }]
    }
    case 'tool-start':
      return [...parts, { type: 'tool', id: e.id, name: e.name, input: e.input }]
    case 'tool-end':
      return parts.map((p) => (p.type === 'tool' && p.id === e.id ? { ...p, output: e.output, ...(e.error !== undefined ? { error: e.error } : {}) } : p))
    default:
      return parts
  }
}

function addProposal(rounds: ProposalRound[], p: Proposal): ProposalRound[] {
  const exists = rounds.some((r) => r.proposals.some((x) => x.id === p.id))
  if (exists) return rounds
  const round = rounds.find((r) => r.round === p.round)
  if (round) return rounds.map((r) => (r === round ? { ...r, proposals: [...r.proposals, p] } : r))
  return [...rounds, { round: p.round, proposals: [p] }].sort((a, b) => a.round - b.round)
}

function reducer(m: Model, a: Action): Model {
  switch (a.type) {
    case 'loaded':
      return { ...m, loaded: true, messages: a.messages, hasMore: a.hasMore, state: a.state, rounds: a.rounds, currentRound: a.currentRound }
    case 'tail': {
      const messages = mergeTail(m.messages, a.messages)
      if (a.live === 'none') return { ...m, messages, hasMore: m.messages.length === 0 ? a.hasMore : m.hasMore, liveId: null }
      const live = [...messages].reverse().find((x) => x.role === 'assistant' && x.status === 'streaming') ?? null
      // Turno propio: las partes salen solo de los eventos (todos llegaron por nuestro stream).
      const fixed = a.live === 'own' && live ? messages.map((x) => (x === live ? { ...x, parts: [] } : x)) : messages
      return { ...m, messages: fixed, hasMore: m.messages.length === 0 ? a.hasMore : m.hasMore, liveId: live?.id ?? null }
    }
    case 'older-start':
      return { ...m, loadingOlder: true }
    case 'older':
      return { ...m, loadingOlder: false, hasMore: a.hasMore, messages: [...a.messages.filter((x) => !m.messages.some((y) => y.id === x.id)), ...m.messages] }
    case 'older-failed':
      return { ...m, loadingOlder: false }
    case 'state':
      return { ...m, state: a.state }
    case 'proposals':
      return { ...m, rounds: a.rounds, currentRound: a.currentRound }
    case 'running':
      return { ...m, running: a.running, ...(a.running ? {} : { liveId: null }) }
    case 'optimistic':
      return { ...m, messages: [...m.messages, a.message] }
    case 'problem':
      return { ...m, problem: a.problem }
    case 'reconnecting':
      return { ...m, reconnecting: a.value }
    case 'compacted':
      return { ...m, compactedUpto: a.uptoSeq }
    case 'proposal-removed':
      return { ...m, rounds: m.rounds.map((r) => ({ ...r, proposals: r.proposals.filter((p) => p.id !== a.id) })).filter((r) => r.proposals.length > 0) }
    case 'events': {
      let next = m
      for (const e of a.events) next = applyEvent(next, e)
      return next
    }
  }
}

function applyEvent(m: Model, e: ChatEvent): Model {
  switch (e.type) {
    case 'text-delta':
    case 'reasoning-delta':
    case 'tool-start':
    case 'tool-end':
      if (!m.liveId) return m
      return { ...m, messages: m.messages.map((x) => (x.id === m.liveId ? { ...x, parts: applyToParts(x.parts, e) } : x)) }
    case 'node':
      return { ...m, nodes: { ...m.nodes, [e.node.id]: e.node }, nodeTick: m.nodeTick + 1 }
    case 'stage':
      return m.state ? { ...m, state: { ...m.state, stage: e.stage } } : m
    case 'brief-pending':
      return m.state ? { ...m, state: { ...m.state, brief: e.brief, briefConfirmed: false } } : m
    case 'proposal':
      return { ...m, rounds: addProposal(m.rounds, e.proposal), currentRound: Math.max(m.currentRound, e.proposal.round) }
    case 'compacted':
      return { ...m, compactedUpto: e.uptoSeq }
    default:
      return m
  }
}

/** Respuesta no 2xx al abrir un turno → el problema que la consola muestra. */
async function problemFrom(res: Response): Promise<ChatProblem> {
  const body = (await res.json().catch(() => ({}))) as { error?: string; unsupported?: string[]; suggestedModels?: string[] }
  if (res.status === 422 && body.error === 'unsupported_attachments') {
    return { kind: 'unsupported', unsupported: body.unsupported ?? [], suggestedModels: body.suggestedModels ?? [] }
  }
  if (body.error === 'busy') return { kind: 'busy' }
  if (body.error === 'no_model') return { kind: 'no_model' }
  return { kind: 'conflict', code: body.error ?? `HTTP ${res.status}` }
}

const post = (path: string, json?: unknown): Promise<Response> =>
  sessionFetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { accept: 'text/event-stream, application/json', ...(json !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
  })

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export interface UseChat {
  loaded: boolean
  messages: Message[]
  hasMore: boolean
  loadingOlder: boolean
  state: ChatState | null
  rounds: ProposalRound[]
  currentRound: number
  running: boolean
  liveId: string | null
  problem: ChatProblem | null
  reconnecting: boolean
  nodes: Record<string, VNode>
  compactedUpto: number | null
  nodeTick: number
  /** Cada acción que abre un turno devuelve si el servidor lo aceptó (el stream sigue aparte). */
  send: (text: string, attachmentIds: string[]) => Promise<boolean>
  stop: () => Promise<void>
  regenerate: (messageId: string) => Promise<boolean>
  edit: (messageId: string, text: string) => Promise<boolean>
  /** Confirma el brief y manda `reply` para que el asistente siga; false si algo no se aceptó. */
  confirmBrief: (reply: string) => Promise<boolean>
  /** Reintenta solo el mensaje que sigue a la confirmación (aviso `brief_followup`). */
  continueBrief: (reply: string) => Promise<boolean>
  useProposal: (id: string) => Promise<boolean>
  moreProposals: (note?: string) => Promise<boolean>
  discardProposal: (id: string) => Promise<boolean>
  redesign: () => Promise<boolean>
  compact: () => Promise<boolean>
  loadOlder: () => Promise<void>
  attach: () => Promise<void>
  dismissProblem: () => void
  /** Vuelve a pedir el estado (borrador incluido): tras deshacer, rehacer o ir a otra versión. */
  refreshState: () => Promise<void>
}

/** Brief del estado, si está pendiente de confirmación. */
export function pendingBrief(state: ChatState | null): Brief | null {
  return state && state.stage === 'brief' && state.brief && !state.briefConfirmed ? state.brief : null
}

export function stageOf(state: ChatState | null): Stage {
  return state?.stage ?? 'brief'
}

/**
 * La única conversación: historial por páginas, turnos por SSE (propios o enganchados), etapa,
 * brief, propuestas y borrador. Los eventos de texto se juntan y se aplican una vez por cuadro.
 */
export interface UseChatOptions {
  /** Para pruebas: esperas entre reintentos de enganche. */
  reconnectDelaysMs?: readonly number[]
}

export function useChat({ reconnectDelaysMs = RECONNECT_DELAYS_MS }: UseChatOptions = {}): UseChat {
  const [m, dispatch] = useReducer(reducer, initial)
  const runningRef = useRef(false)
  const startedRef = useRef(false)
  const oldestSeq = useRef<number | null>(null)
  oldestSeq.current = m.messages.find((x) => !x.id.startsWith('local:'))?.seq ?? null
  const liveIdRef = useRef<string | null>(null)
  liveIdRef.current = m.liveId

  // Eventos pendientes de aplicar: se juntan y se vuelcan una vez por cuadro.
  const pending = useRef<ChatEvent[]>([])
  const frame = useRef<number | null>(null)
  const holding = useRef(false)
  const flush = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    frame.current = null
    if (holding.current || pending.current.length === 0) return
    const events = pending.current
    pending.current = []
    dispatch({ type: 'events', events })
  }, [])
  const queue = useCallback(
    (e: ChatEvent) => {
      pending.current.push(e)
      if (frame.current === null && !holding.current) frame.current = requestAnimationFrame(flush)
    },
    [flush],
  )
  useEffect(() => () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current)
  }, [])

  const refreshState = useCallback(async () => {
    try {
      dispatch({ type: 'state', state: await api<ChatState>('/api/chat/state') })
    } catch {
      // El próximo evento o acción lo vuelve a intentar.
    }
  }, [])

  const refreshProposals = useCallback(async () => {
    try {
      const r = await api<{ round: number; rounds: ProposalRound[] }>('/api/proposals')
      dispatch({ type: 'proposals', rounds: r.rounds, currentRound: r.round })
    } catch {
      // idem
    }
  }, [])

  /**
   * Recarga la página más nueva; devuelve el id del último mensaje del asistente (el del turno,
   * aunque un turno muy corto ya haya terminado al llegar la página).
   */
  const refreshTail = useCallback(async (live: 'own' | 'snapshot' | 'none'): Promise<string | null> => {
    const page = await api<{ messages: Message[]; hasMore: boolean }>(`/api/chat/messages?limit=${PAGE_SIZE}`)
    dispatch({ type: 'tail', messages: page.messages, hasMore: page.hasMore, live })
    return [...page.messages].reverse().find((x) => x.role === 'assistant')?.id ?? null
  }, [])

  const finish = useCallback(async () => {
    flush()
    runningRef.current = false
    await Promise.all([refreshTail('none').catch(() => {}), refreshState()])
    dispatch({ type: 'running', running: false })
  }, [flush, refreshState, refreshTail])

  /**
   * Lee un stream de turno hasta `done`/`error`. `done`: terminó; si no, se cortó la conexión antes
   * (el turno sigue en el servidor) y `received` dice si alcanzó a llegar algún evento.
   */
  const consume = useCallback(
    async (body: ReadableStream<Uint8Array>, live: 'own' | 'snapshot'): Promise<{ done: boolean; received: boolean }> => {
      let received = false
      holding.current = true
      let tailLoaded = false
      let liveId: string | null = null
      const loadTail = async () => {
        try {
          liveId = await refreshTail(live)
        } finally {
          tailLoaded = true
          holding.current = false
          flush()
        }
      }
      // Turno propio: el mensaje del asistente ya existe al llegar la respuesta.
      const tailPromise = live === 'own' ? loadTail() : null
      try {
        for await (const e of parseSse(body)) {
          received = true
          if (e.type === 'resync') {
            await loadTail()
            continue
          }
          if (e.type === 'done' || e.type === 'error') {
            if (tailPromise) await tailPromise
            if (!tailLoaded) await loadTail()
            flush()
            if (e.type === 'error' && e.code !== 'aborted') {
              const messageId = liveId ?? liveIdRef.current
              dispatch({ type: 'problem', problem: { kind: 'turn', message: e.message, ...(e.code ? { code: e.code } : {}), messageId } })
            }
            await finish()
            return { done: true, received }
          }
          queue(e)
          if (e.type === 'node') void refreshState()
          if (e.type === 'stage') {
            void refreshState()
            if (e.stage === 'proposals') void refreshProposals()
          }
        }
      } catch {
        // Corte de red: lo resuelve el llamador volviendo a engancharse.
      } finally {
        holding.current = false
      }
      return { done: false, received }
    },
    [finish, flush, queue, refreshProposals, refreshState, refreshTail],
  )

  /**
   * Se engancha al turno en curso (al cargar o tras un corte); reintenta con esperas crecientes.
   * Se rinde tras tantos fallos seguidos como esperas haya.
   */
  const reattach = useCallback(async (): Promise<void> => {
    // Intentos seguidos sin eventos. Un enganche que trajo eventos la vuelve a 0: el próximo
    // intento arranca con el presupuesto entero, igual que el primero.
    let failures = 0
    for (;;) {
      try {
        const res = await sessionFetch('/api/chat/stream', { credentials: 'same-origin', headers: { accept: 'text/event-stream' } })
        if (res.status === 204) {
          dispatch({ type: 'reconnecting', value: false })
          await finish()
          return
        }
        if (res.ok && res.body) {
          dispatch({ type: 'reconnecting', value: false })
          const r = await consume(res.body, 'snapshot')
          if (r.done) return
          if (r.received) {
            failures = 0
            dispatch({ type: 'reconnecting', value: true })
            await sleep(reconnectDelaysMs[0] ?? 0)
            continue
          }
        }
      } catch {
        // sin red: se reintenta
      }
      if (failures >= reconnectDelaysMs.length) {
        dispatch({ type: 'reconnecting', value: false })
        dispatch({ type: 'problem', problem: { kind: 'reconnect_failed' } })
        runningRef.current = false
        dispatch({ type: 'running', running: false })
        return
      }
      dispatch({ type: 'reconnecting', value: true })
      await sleep(reconnectDelaysMs[failures]!)
      failures++
    }
  }, [consume, finish, reconnectDelaysMs])

  /**
   * Abre un turno con `open`; null si el servidor lo aceptó, o el problema (que también queda a la
   * vista). El stream se lee aparte.
   */
  const openTurn = useCallback(
    async (open: () => Promise<Response>, optimistic?: Message): Promise<ChatProblem | null> => {
      const refuse = (problem: ChatProblem) => {
        dispatch({ type: 'problem', problem })
        return problem
      }
      if (runningRef.current) return refuse({ kind: 'busy' })
      runningRef.current = true
      dispatch({ type: 'problem', problem: null })
      dispatch({ type: 'running', running: true })
      let res: Response
      try {
        res = await open()
      } catch {
        runningRef.current = false
        dispatch({ type: 'running', running: false })
        return refuse({ kind: 'offline' })
      }
      if (!res.ok || !res.body) {
        runningRef.current = false
        dispatch({ type: 'running', running: false })
        return refuse(await problemFrom(res))
      }
      if (optimistic) dispatch({ type: 'optimistic', message: optimistic })
      const body = res.body
      void (async () => {
        if (!(await consume(body, 'own')).done) await reattach()
      })()
      return null
    },
    [consume, reattach],
  )
  const turn = useCallback(
    async (open: () => Promise<Response>, optimistic?: Message): Promise<boolean> => (await openTurn(open, optimistic)) === null,
    [openTurn],
  )

  const attach = useCallback(async () => {
    if (runningRef.current) return
    runningRef.current = true
    dispatch({ type: 'problem', problem: null })
    dispatch({ type: 'running', running: true })
    await reattach()
  }, [reattach])

  // Carga inicial: estado, página más nueva y propuestas; sin mensajes, el asistente abre.
  useEffect(() => {
    if (startedRef.current) return
    startedRef.current = true
    void (async () => {
      try {
        const [state, page, proposals] = await Promise.all([
          api<ChatState>('/api/chat/state'),
          api<{ messages: Message[]; hasMore: boolean }>(`/api/chat/messages?limit=${PAGE_SIZE}`),
          api<{ round: number; rounds: ProposalRound[] }>('/api/proposals'),
        ])
        dispatch({ type: 'loaded', messages: page.messages, hasMore: page.hasMore, state, rounds: proposals.rounds, currentRound: proposals.round })
        if (state.running) await attach()
        else if (page.messages.length === 0) await turn(() => post('/api/chat/start'))
      } catch {
        dispatch({ type: 'problem', problem: { kind: 'offline' } })
      }
    })()
  }, [attach, turn])

  /** Mensaje del usuario (con el optimista en la transcripción); devuelve el problema si no se aceptó. */
  const sendTurn = useCallback(
    (text: string, attachmentIds: string[]) => {
      const optimistic: Message = {
        id: `local:${Date.now()}`,
        seq: Number.MAX_SAFE_INTEGER,
        role: 'user',
        parts: [...attachmentIds.map((id) => ({ type: 'attachment' as const, id })), ...(text ? [{ type: 'text' as const, text }] : [])],
        status: 'complete',
        nodeId: null,
        model: null,
        createdAt: Date.now(),
        superseded: false,
      }
      return openTurn(() => post('/api/chat/send', { text, attachmentIds }), optimistic)
    },
    [openTurn],
  )
  const send = useCallback(async (text: string, attachmentIds: string[]) => (await sendTurn(text, attachmentIds)) === null, [sendTurn])

  const stop = useCallback(async () => {
    await post('/api/chat/stop').catch(() => {})
  }, [])

  const regenerate = useCallback((id: string) => turn(() => post(`/api/chat/regenerate/${encodeURIComponent(id)}`)), [turn])
  const edit = useCallback((id: string, text: string) => turn(() => post(`/api/chat/edit/${encodeURIComponent(id)}`, { text })), [turn])
  const useProposal = useCallback(
    async (id: string) => {
      const problem = await openTurn(() => post(`/api/proposals/${encodeURIComponent(id)}/use`))
      // Al máximo de ramas: después de archivar una, "Usar esta" se puede reintentar igual.
      if (problem?.kind === 'conflict' && problem.code === 'branch_limit') dispatch({ type: 'problem', problem: { ...problem, retry: { kind: 'proposal', id } } })
      return problem === null
    },
    [openTurn],
  )
  const moreProposals = useCallback((note?: string) => turn(() => post('/api/proposals/more', note ? { note } : {})), [turn])

  /** Acción JSON corta (sin stream): los 409 de siempre se muestran como problema. */
  const action = useCallback(async (run: () => Promise<unknown>): Promise<boolean> => {
    dispatch({ type: 'problem', problem: null })
    try {
      await run()
      return true
    } catch (e) {
      if (!(e instanceof ApiError)) dispatch({ type: 'problem', problem: { kind: 'offline' } })
      else if (e.code === 'busy') dispatch({ type: 'problem', problem: { kind: 'busy' } })
      else if (e.code === 'no_model') dispatch({ type: 'problem', problem: { kind: 'no_model' } })
      else if (e.code === 'compaction_failed') dispatch({ type: 'problem', problem: { kind: 'compaction_failed' } })
      else dispatch({ type: 'problem', problem: { kind: 'conflict', code: e.code ?? `HTTP ${e.status}` } })
      return false
    }
  }, [])

  /**
   * El mensaje que sigue a la confirmación. Si no se acepta (ocupado, sin modelo, sin red…) el brief
   * ya quedó confirmado: el aviso ofrece «continuar» en lugar de dejar la conversación en silencio.
   */
  const continueBrief = useCallback(
    async (reply: string) => {
      const problem = await sendTurn(reply, [])
      if (problem) dispatch({ type: 'problem', problem: { kind: 'brief_followup', reply, cause: problem.kind } })
      return problem === null
    },
    [sendTurn],
  )

  const confirmBrief = useCallback(
    async (reply: string) => {
      const ok = await action(() => api('/api/chat/brief/confirm', { method: 'POST' }))
      await Promise.all([refreshState(), refreshProposals()])
      // Confirmar es la respuesta del usuario: el asistente sigue, ya en la etapa de propuestas.
      return ok ? continueBrief(reply) : false
    },
    [action, continueBrief, refreshProposals, refreshState],
  )

  const discardProposal = useCallback(
    async (id: string) => {
      const ok = await action(() => api(`/api/proposals/${encodeURIComponent(id)}`, { method: 'DELETE' }))
      if (ok) dispatch({ type: 'proposal-removed', id })
      return ok
    },
    [action],
  )

  const redesign = useCallback(async () => {
    const ok = await action(() => api('/api/chat/redesign', { method: 'POST' }))
    await Promise.all([refreshState(), refreshProposals()])
    return ok
  }, [action, refreshProposals, refreshState])

  const compact = useCallback(async () => {
    let upto = 0
    const ok = await action(async () => {
      upto = (await api<{ uptoSeq: number }>('/api/chat/compact', { method: 'POST' })).uptoSeq
    })
    if (ok && upto > 0) dispatch({ type: 'compacted', uptoSeq: upto })
    return ok
  }, [action])

  const loadOlder = useCallback(async () => {
    const before = oldestSeq.current
    if (before === null) return
    dispatch({ type: 'older-start' })
    try {
      const page = await api<{ messages: Message[]; hasMore: boolean }>(`/api/chat/messages?before=${before}&limit=${PAGE_SIZE}`)
      dispatch({ type: 'older', messages: page.messages, hasMore: page.hasMore })
    } catch {
      dispatch({ type: 'older-failed' })
    }
  }, [])

  const dismissProblem = useCallback(() => dispatch({ type: 'problem', problem: null }), [])

  return useMemo(
    () => ({
      ...m,
      send,
      stop,
      regenerate,
      edit,
      confirmBrief,
      continueBrief,
      useProposal,
      moreProposals,
      discardProposal,
      redesign,
      compact,
      loadOlder,
      attach,
      dismissProblem,
      refreshState,
    }),
    [m, send, stop, regenerate, edit, confirmBrief, continueBrief, useProposal, moreProposals, discardProposal, redesign, compact, loadOlder, attach, dismissProblem, refreshState],
  )
}
