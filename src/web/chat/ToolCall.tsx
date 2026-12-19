import { memo } from 'react'
import { useT } from '../i18n'
import type { Part } from './types'

type ToolPart = Extract<Part, { type: 'tool' }>

/** Lo más útil de la entrada en una línea: la ruta, la URL, el título… */
export function toolSummary(input: unknown): string {
  if (!input || typeof input !== 'object') return ''
  const i = input as Record<string, unknown>
  for (const key of ['path', 'url', 'title', 'prefix', 'audience']) {
    if (typeof i[key] === 'string' && i[key] !== '') return i[key] as string
  }
  if (typeof i.markdown === 'string') return i.markdown.split('\n').find((l) => l.trim() !== '')?.replace(/^#+\s*/, '') ?? ''
  return ''
}

const json = (v: unknown) => {
  try {
    return JSON.stringify(v, null, 2) ?? String(v)
  } catch {
    return String(v)
  }
}

/**
 * Llamada a una herramienta como renglón de libro de registro: estado, nombre y resumen; se
 * despliega (con teclado, es un `<details>`) para ver entrada y resultado.
 */
export const ToolCall = memo(function ToolCall({ part, live }: { part: ToolPart; live: boolean }) {
  const t = useT()
  const state = part.error !== undefined ? 'error' : part.output !== undefined ? 'ok' : live ? 'running' : 'error'
  const summary = toolSummary(part.input)
  return (
    <details className="tool" data-state={state}>
      <summary aria-label={t('tool.expand', { name: part.name })}>
        <span className="tool-mark" aria-hidden="true">
          {state === 'running' ? '…' : state === 'ok' ? '✓' : '✕'}
        </span>
        <span className="tool-name">{part.name}</span>
        <span className="tool-summary">{summary}</span>
        <span className="tool-state">{t(state === 'running' ? 'tool.running' : state === 'ok' ? 'tool.ok' : 'tool.error')}</span>
      </summary>
      <div className="tool-body">
        <p className="caps">{t('tool.input')}</p>
        <pre>{json(part.input)}</pre>
        {part.error !== undefined || part.output !== undefined ? (
          <>
            <p className="caps">{t('tool.output')}</p>
            <pre data-error={part.error !== undefined || undefined}>{part.error ?? json(part.output)}</pre>
          </>
        ) : null}
      </div>
    </details>
  )
})
