import { forwardRef, useCallback, useEffect, useMemo, useState } from 'react'
import { api, type Capabilities, type Effort, type ModelEntry, type ModelList } from '../api'
import { useT } from '../i18n'
import { ChevronDown } from '../ui/icons'

const PROVIDER_NAMES: Record<string, string> = { anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google' }
const providerOf = (ref: string) => ref.slice(0, ref.indexOf(':'))

/** Evento de ventana: los ajustes de modelos cambiaron fuera del chat. */
export const MODELS_CHANGED = 'selfui:models-changed'

export interface Models {
  list: ModelEntry[] | null
  current: string | null
  effort: Effort
  /** Capacidades del modelo actual (null mientras carga o si no está en la lista). */
  caps: Capabilities | null
  labelOf: (ref: string) => string
  setModel: (ref: string, effort?: Effort) => Promise<boolean>
  error: boolean
}

/** Modelos visibles, el elegido y su esfuerzo. La búsqueda web no es una opción: va siempre que el modelo la tenga. */
export function useModels(): Models {
  const [data, setData] = useState<ModelList | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    const load = () => void api<ModelList>('/api/models').then(setData, () => setData({ models: [], current: null, effort: 'medium' }))
    load()
    // Ajustes cambió modelos visibles o capacidades: el chat sigue montado y se entera.
    window.addEventListener(MODELS_CHANGED, load)
    return () => window.removeEventListener(MODELS_CHANGED, load)
  }, [])

  const setModel = useCallback(
    async (ref: string, effort?: Effort) => {
      const next = effort ?? data?.effort ?? 'medium'
      try {
        await api('/api/models/current', { method: 'PUT', json: { ref, effort: next } })
        setData((d) => (d ? { ...d, current: ref, effort: next } : d))
        setError(false)
        return true
      } catch {
        setError(true)
        return false
      }
    },
    [data?.effort],
  )

  const list = useMemo(() => (data ? data.models.filter((m) => !m.hidden) : null), [data])
  const caps = list?.find((m) => m.ref === data?.current)?.caps ?? null
  const labelOf = useCallback((ref: string) => data?.models.find((m) => m.ref === ref)?.label ?? ref, [data])
  return { list, current: data?.current ?? null, effort: data?.effort ?? 'medium', caps, labelOf, setModel, error }
}

/**
 * Modelo y esfuerzo dentro del compositor, como en cualquier chat: dos desplegables compactos que
 * muestran lo elegido. El esfuerzo aparece solo si el modelo lo tiene.
 */
export const ModelPicker = forwardRef<HTMLSelectElement, { models: Models; disabled?: boolean }>(function ModelPicker({ models, disabled = false }, ref) {
  const t = useT()
  const { list, current, effort, caps } = models
  const groups = useMemo(() => {
    const out = new Map<string, ModelEntry[]>()
    for (const m of list ?? []) out.set(providerOf(m.ref), [...(out.get(providerOf(m.ref)) ?? []), m])
    return [...out]
  }, [list])
  return (
    <>
      <span className="pick pick-model">
        <select
          ref={ref}
          className="pick-select"
          aria-label={t('model.label')}
          title={current ? models.labelOf(current) : undefined}
          value={current ?? ''}
          disabled={disabled || !list || list.length === 0}
          onChange={(e) => void models.setModel(e.target.value)}
        >
          {list === null ? <option value="">{t('model.loading')}</option> : null}
          {current === null && list !== null ? <option value="">{t('model.label')}</option> : null}
          {current !== null && list !== null && !list.some((m) => m.ref === current) ? <option value={current}>{current}</option> : null}
          {groups.map(([provider, entries]) => (
            <optgroup key={provider} label={provider === 'fake' ? t('setup.fake.name') : (PROVIDER_NAMES[provider] ?? provider)}>
              {entries.map((m) => (
                <option key={m.ref} value={m.ref}>
                  {m.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <ChevronDown />
      </span>
      {caps?.effort ? (
        <span className="pick pick-effort">
          <select className="pick-select" aria-label={t('model.effort')} value={effort} disabled={disabled} onChange={(e) => current && void models.setModel(current, e.target.value as Effort)}>
            <option value="low">{t('model.effort.low')}</option>
            <option value="medium">{t('model.effort.medium')}</option>
            <option value="high">{t('model.effort.high')}</option>
          </select>
          <ChevronDown />
        </span>
      ) : null}
    </>
  )
})
