import { describe, it, expect, beforeEach } from 'vitest'
import { openDb, type Db } from '../../src/server/db.js'
import { Conversation, StageError } from '../../src/server/chat/stages.js'
import { toolsFor } from '../../src/server/chat/tools.js'
import { Staging } from '../../src/server/tree/staging.js'
import { makeDeps } from '../helpers.js'
import { SITE } from '../site/util.js'

const BRIEF = {
  audience: 'Vecinos del barrio que buscan clases de cerámica',
  goal: 'Que reserven una clase de prueba desde el sitio',
  references: ['https://example.com/taller'],
  tone: 'cálido y directo',
}

let db: Db
let conv: Conversation
beforeEach(() => {
  db = openDb(':memory:')
  conv = new Conversation(db)
})

describe('Conversation', () => {
  it('arranca en etapa brief, sin brief ni manual de estilo', () => {
    expect(conv.state()).toMatchObject({
      stage: 'brief',
      brief: null,
      briefConfirmed: false,
      styleGuide: null,
      runningMessageId: null,
      lastDraftId: null,
    })
  })

  it('save_brief con goal vacío devuelve error y no cambia nada', () => {
    expect(() => conv.saveBrief({ ...BRIEF, goal: '' })).toThrow(StageError)
    expect(() => conv.saveBrief({ ...BRIEF, audience: '   corto   ' })).toThrow(/audience/)
    expect(() => conv.saveBrief({ ...BRIEF, tone: '  ' })).toThrow(StageError)
    expect(conv.state()).toMatchObject({ stage: 'brief', brief: null, briefConfirmed: false })
  })

  it('save_brief no cambia la etapa hasta confirmBrief', () => {
    const saved = conv.saveBrief({ ...BRIEF, notes: '  sin fotos de stock ' })
    expect(saved.notes).toBe('sin fotos de stock')
    expect(conv.state()).toMatchObject({ stage: 'brief', brief: { ...BRIEF, notes: 'sin fotos de stock' }, briefConfirmed: false })
    conv.confirmBrief()
    expect(conv.state()).toMatchObject({ stage: 'proposals', briefConfirmed: true })
  })

  it('volver a guardar el brief lo reemplaza y sigue pendiente', () => {
    conv.saveBrief(BRIEF)
    conv.saveBrief({ ...BRIEF, tone: 'sobrio' })
    expect(conv.state()).toMatchObject({ stage: 'brief', brief: { tone: 'sobrio' }, briefConfirmed: false })
  })

  it('confirmBrief sin brief o fuera de la etapa brief falla', () => {
    expect(() => conv.confirmBrief()).toThrow(StageError)
    conv.saveBrief(BRIEF)
    conv.confirmBrief()
    expect(() => conv.confirmBrief()).toThrow(StageError)
    expect(() => conv.saveBrief(BRIEF)).toThrow(StageError)
  })

  it('el manual de estilo solo se guarda en etapa build y no vacío', () => {
    expect(() => conv.saveStyleGuide('# Manual')).toThrow(StageError)
    conv.setStage('build')
    expect(() => conv.saveStyleGuide('   ')).toThrow(StageError)
    conv.saveStyleGuide('# Manual\n\nTipografía: Fraunces')
    expect(conv.state().styleGuide).toBe('# Manual\n\nTipografía: Fraunces')
  })

  it('guarda el mensaje en curso y el último borrador visto', () => {
    conv.setRunning('m1')
    conv.setLastDraft('n1')
    expect(conv.state()).toMatchObject({ runningMessageId: 'm1', lastDraftId: 'n1' })
    conv.setRunning(null)
    expect(conv.state().runningMessageId).toBeNull()
  })
})

describe('toolsFor: herramientas por etapa', () => {
  const names = (stage: 'brief' | 'proposals' | 'build') => {
    const deps = makeDeps()
    const staging = new Staging(deps.store, null)
    try {
      return Object.keys(toolsFor(stage, { staging, conversation: new Conversation(deps.db), emit: () => {}, store: deps.store, site: SITE, proposals: deps.engine.proposals, attachments: deps.engine.attachments, fetchUrl: async () => ({ finalUrl: '', title: '', text: '' }) })).sort()
    } finally {
      staging.discard()
    }
  }

  it('brief no expone herramientas de escritura', () => {
    const tools = names('brief')
    expect(tools).toEqual(expect.not.arrayContaining(['write_file', 'edit_file', 'delete_file', 'create_proposal', 'save_style_guide']))
    expect(tools).toEqual(['fetch_url', 'list_files', 'read_file', 'save_brief'])
  })

  it('proposals lee y crea propuestas, sin escribir el sitio', () => {
    expect(names('proposals')).toEqual(['create_proposal', 'fetch_url', 'list_files', 'read_file'])
  })

  it('build expone archivos y manual de estilo, no save_brief', () => {
    expect(names('build')).toEqual(['delete_file', 'edit_file', 'fetch_url', 'list_files', 'read_file', 'save_style_guide', 'use_attachment', 'write_file'])
  })
})
