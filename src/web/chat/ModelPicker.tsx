import { forwardRef, useCallback, useEffect, useMemo, useState } from 'react'
import { api, type Capabilities, type Effort, type ModelEntry, type ModelList, type SettingsView } from '../api'
import { useT } from '../i18n'
import { Choice } from '../ui/Field'

const PROVIDER_NAMES: Record<string, string> = { anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google' }
const providerOf = (ref: string) => ref.slice(0, ref.indexOf(':'))

/** Evento de ventana: los ajustes de modelos cambiaron fuera del chat. */
export const MODELS_CHANGED = 'selfui:models-changed'

export interface Models {
  list: ModelEntry[] | null
  current: string | null
  effort: Effort
  webSearch: boolean
  /** Capacidades del modelo actual (null mientras carga o si no está en la lista). */
  caps: Capabilities | null
  labelOf: (ref: string) => string
  setModel: (ref: string, effort?: Effort) => Promise<boolean>
  setWebSearch: (on: boolean) => Promise<boolean>
  error: boolean
}

/** Modelos visibles, el elegido, su esfuerzo y la búsqueda web (ajuste global del chat). */
export function useModels(): Models {
  const [data, setData] = useState<ModelList | null>(null)
  const [webSearch, setWebSearchState] = useState(true)
  const [error, setError] = useState(false)

  useEffect(() => {
    const load = () => {
      void api<ModelList>('/api/models').then(setData, () => setData({ models: [], current: null, effort: 'medium' }))
      void api<SettingsView>('/api/settings').then((s) => setWebSearchState(s.webSearch), () => {})
    }
    load()
    // Ajustes cambió modelos visibles, capacidades o la búsqueda web: el chat sigue montado y se entera.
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

  const setWebSearch = useCallback(async (on: boolean) => {
    try {
      const s = await api<SettingsView>('/api/settings', { method: 'PATCH', json: { webSearch: on } })
      setWebSearchState(s.webSearch)
      return true
    } catch {
      setError(true)
      return false
    }
  }, [])

  const list = useMemo(() => (data ? data.models.filter((m) => !m.hidden) : null), [data])
  const caps = list?.find((m) => m.ref === data?.current)?.caps ?? null
  const labelOf = useCallback((ref: string) => data?.models.find((m) => m.ref === ref)?.label ?? ref, [data])
  return { list, current: data?.current ?? null, effort: data?.effort ?? 'medium', webSearch, caps, labelOf, setModel, setWebSearch, error }
}

/**
 * Modelo, esfuerzo y búsqueda web en la barra del trabajo. El esfuerzo y la búsqueda solo se
 * ofrecen si el modelo los tiene; la búsqueda es un ajuste que se recuerda aunque se cambie de modelo.
 */
export const ModelPicker = forwardRef<HTMLSelectElement, { models: Models; disabled?: boolean }>(function ModelPicker({ models, disabled = false }, ref) {
  const t = useT()
  const { list, current, effort, caps, webSearch } = models
  const groups = useMemo(() => {
    const out = new Map<string, ModelEntry[]>()
    for (const m of list ?? []) out.set(providerOf(m.ref), [...(out.get(providerOf(m.ref)) ?? []), m])
    return [...out]
  }, [list])
  return (
    <div className="ticket-group" role="group" aria-label={t('model.label')}>
      <label className="ticket-field">
        <span className="ticket-label">{t('model.label')}</span>
        <select
          ref={ref}
          className="ticket-select"
          value={current ?? ''}
          disabled={disabled || !list || list.length === 0}
          onChange={(e) => void models.setModel(e.target.value)}
        >
          {list === null ? <option value="">{t('model.loading')}</option> : null}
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
      </label>
      {caps?.effort ? (
        <Choice<Effort>
          legend={t('model.effort')}
          legendHidden
          name="effort"
          size="sm"
          value={effort}
          onChange={(e) => current && void models.setModel(current, e)}
          options={[
            { value: 'low', label: t('model.effort.low') },
            { value: 'medium', label: t('model.effort.medium') },
            { value: 'high', label: t('model.effort.high') },
          ]}
        />
      ) : null}
      <label className="ticket-toggle" title={caps && !caps.webSearch ? t('model.webSearch.unavailable') : undefined}>
        <input
          type="checkbox"
          checked={webSearch && (caps?.webSearch ?? true)}
          disabled={disabled || (caps !== null && !caps.webSearch)}
          onChange={(e) => void models.setWebSearch(e.target.checked)}
        />
        <span>{t('model.webSearch')}</span>
      </label>
      {models.error ? (
        <span className="ticket-error" role="alert">
          {t('model.error')}
        </span>
      ) : null}
    </div>
  )
})
