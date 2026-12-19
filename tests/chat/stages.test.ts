import { describe, it, expect, beforeEach } from 'vitest'
import { openDb, type Db } from '../../src/server/db.js'
import { Conversation, StageError } from '../../src/server/chat/stages.js'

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
