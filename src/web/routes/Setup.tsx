import { Fragment, useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, ApiError, type ModelEntry, type ModelList, type ProviderStatus, type SettingsView } from '../api'
import { useLocale, useT, type Locale } from '../i18n'
import { Button } from '../ui/Button'
import { Choice, SelectField, TextField } from '../ui/Field'
import { Arrow } from '../ui/icons'
import { Notice } from '../ui/Notice'
import { ScreenHead, Section, Sheet, Steps } from '../ui/Sheet'
import { Stamp } from '../ui/Stamp'

const PROVIDER_NAMES: Record<ProviderStatus['id'], string> = { anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google' }

/** Asistente posterior a la instalación: al menos una clave (o el proveedor simulado), modelo, nombre e idioma. */
export function Setup({ onDone }: { onDone: () => void }) {
  const t = useT()
  const [uiLocale] = useLocale()
  const [providers, setProviders] = useState<ProviderStatus[] | null>(null)
  const [models, setModels] = useState<ModelEntry[] | null>(null)
  const [model, setModel] = useState('')
  const [siteName, setSiteName] = useState('')
  const [locale, setLocale] = useState<Locale>(uiLocale)
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<{ model?: string; siteName?: string; form?: string }>({})

  const loadModels = useCallback(async () => {
    setModels(null)
    try {
      const list = await api<ModelList>('/api/models')
      const visible = list.models.filter((m) => !m.hidden)
      setModels(visible)
      setModel((cur) => (visible.some((m) => m.ref === cur) ? cur : (list.current ?? visible[0]?.ref ?? '')))
    } catch {
      setModels([])
    }
  }, [])

  useEffect(() => {
    void api<ProviderStatus[]>('/api/providers').then(setProviders, () => setProviders([]))
    void api<SettingsView>('/api/settings').then((s) => {
      setSiteName(s.siteName)
      setLocale(s.locale)
    }, () => {})
    void loadModels()
  }, [loadModels])

  const onKeysChanged = (list: ProviderStatus[]) => {
    setProviders(list)
    void loadModels()
  }

  const hasFake = (models ?? []).some((m) => m.ref.startsWith('fake:'))

  async function submit(e: FormEvent) {
    e.preventDefault()
    const local = {
      ...(model === '' ? { model: t('setup.error.model') } : {}),
      ...(siteName.trim() === '' ? { siteName: t('setup.error.siteName') } : {}),
    }
    setErrors(local)
    if (Object.keys(local).length > 0) return
    setBusy(true)
    // Primero el modelo: es lo que decide si la instalación terminó (`currentModel`).
    const detail = (err: unknown) => (err instanceof ApiError ? (err.code ?? `HTTP ${err.status}`) : t('app.unreachable'))
    try {
      try {
        await api('/api/models/current', { method: 'PUT', json: { ref: model, effort: 'medium' } })
      } catch (err) {
        return setErrors({ model: t('setup.error.modelSave', { detail: detail(err) }) })
      }
      try {
        await api('/api/settings', { method: 'PATCH', json: { siteName: siteName.trim(), locale } })
      } catch (err) {
        return setErrors({ form: t('setup.error.settingsSave', { detail: detail(err) }) })
      }
      onDone()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      gutter={<Steps current={['providers', 'site']} />}
      notes={
        <>
          <p className="note">{t('setup.lead')}</p>
          {hasFake ? <p className="note">{t('setup.fake.note')}</p> : null}
          <p className="note">{t('setup.model.hint')}</p>
        </>
      }
    >
      <form className="grid gap-8" onSubmit={submit} noValidate>
        <ScreenHead kicker={`02 / 03 — ${t('setup.kicker')}`} title={t('setup.title')} />
        {errors.form ? (
          <Notice tone="error" mark="Error">
            {errors.form}
          </Notice>
        ) : null}

        <Section num="A" id="setup-providers" title={t('setup.providers')}>
          <ProviderTable providers={providers} fake={hasFake} onChanged={onKeysChanged} />
        </Section>

        <Section num="B" id="setup-model" title={t('setup.model')}>
          <div className="max-w-[26rem]">
            <SelectField
              label={t('setup.model.label')}
              error={errors.model}
              hint={models === null ? t('setup.model.loading') : models.length === 0 ? t('setup.model.none') : undefined}
              value={model}
              disabled={!models || models.length === 0}
              onChange={(e) => setModel(e.target.value)}
            >
              {groupByProvider(models ?? []).map(([provider, list]) => (
                <optgroup key={provider} label={providerName(provider, t('setup.fake.name'))}>
                  {list.map((m) => (
                    <option key={m.ref} value={m.ref}>
                      {m.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </SelectField>
          </div>
        </Section>

        <Section num="C" id="setup-site" title={t('setup.site')}>
          <div className="grid max-w-[26rem] gap-5">
            <TextField label={t('setup.siteName')} hint={t('setup.siteName.hint')} error={errors.siteName} value={siteName} onChange={(e) => setSiteName(e.target.value)} />
            <Choice<Locale>
              legend={t('setup.locale')}
              name="site-locale"
              value={locale}
              onChange={setLocale}
              options={[
                { value: 'es', label: t('locale.es') },
                { value: 'en', label: t('locale.en') },
              ]}
            />
          </div>
        </Section>

        <div className="flex items-center gap-4 border-t border-border pt-5">
          <Button type="submit" busy={busy}>
            {t('setup.submit')}
            <Arrow />
          </Button>
        </div>
      </form>
    </Sheet>
  )
}

function providerName(id: string, fakeName: string): string {
  return id === 'fake' ? fakeName : (PROVIDER_NAMES[id as ProviderStatus['id']] ?? id)
}

function groupByProvider(models: ModelEntry[]): [string, ModelEntry[]][] {
  const groups = new Map<string, ModelEntry[]>()
  for (const m of models) {
    const p = m.ref.slice(0, m.ref.indexOf(':'))
    groups.set(p, [...(groups.get(p) ?? []), m])
  }
  return [...groups]
}

/** Tabla de proveedores: estado, últimos 4 caracteres y edición en línea de la clave. */
export function ProviderTable({ providers, fake, onChanged }: { providers: ProviderStatus[] | null; fake: boolean; onChanged: (p: ProviderStatus[]) => void }) {
  const t = useT()
  const [editing, setEditing] = useState<ProviderStatus['id'] | null>(null)
  const [busy, setBusy] = useState<ProviderStatus['id'] | null>(null)

  const refresh = async () => onChanged(await api<ProviderStatus[]>('/api/providers'))
  const remove = async (id: ProviderStatus['id']) => {
    setBusy(id)
    try {
      await api(`/api/providers/${id}`, { method: 'DELETE' })
      await refresh()
    } finally {
      setBusy(null)
    }
  }

  return (
    <table className="table ledger-stack" role="table">
      <thead role="rowgroup">
        <tr role="row">
          <th scope="col" role="columnheader">{t('setup.col.provider')}</th>
          <th scope="col" role="columnheader">{t('setup.col.status')}</th>
          <th scope="col" role="columnheader">{t('setup.col.key')}</th>
          <th scope="col" role="columnheader">
            <span className="sr-only">—</span>
          </th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        {(providers ?? []).map((p) => (
          <Fragment key={p.id}>
            <tr role="row">
              <th scope="row" role="rowheader" data-label={t('setup.col.provider')}>
                {PROVIDER_NAMES[p.id]}
              </th>
              <td role="cell" data-label={t('setup.col.status')}>
                {p.unreadable ? (
                  <Stamp tone="error">{t('setup.status.unreadable')}</Stamp>
                ) : p.configured ? (
                  <Stamp tone="ok">{t('setup.status.set')}</Stamp>
                ) : (
                  <Stamp tone="muted">{t('setup.status.unset')}</Stamp>
                )}
              </td>
              <td role="cell" className="meta" data-label={t('setup.col.key')}>
                {p.configured && p.last4 ? `····${p.last4}` : '—'}
              </td>
              <td role="cell" className="ledger-actions">
                {editing === p.id ? null : p.configured ? (
                  <span className="inline-flex gap-4">
                    <Button variant="quiet" onClick={() => setEditing(p.id)}>
                      {t('setup.key.replace')}
                    </Button>
                    <Button variant="quiet" busy={busy === p.id} onClick={() => void remove(p.id)}>
                      {t('setup.key.remove')}
                    </Button>
                  </span>
                ) : (
                  <Button variant="secondary" size="sm" onClick={() => setEditing(p.id)}>
                    {t('setup.key.add')}
                  </Button>
                )}
              </td>
            </tr>
            {editing === p.id ? (
              <tr role="row">
                <td role="cell" colSpan={4} className="cell-editor">
                  <KeyEditor
                    provider={p.id}
                    onCancel={() => setEditing(null)}
                    onSaved={async () => {
                      setEditing(null)
                      await refresh()
                    }}
                  />
                </td>
              </tr>
            ) : null}
          </Fragment>
        ))}
        {fake ? (
          <tr role="row">
            <th scope="row" role="rowheader">
              {t('setup.fake.name')}
            </th>
            <td role="cell">
              <Stamp tone="draft">{t('setup.status.test')}</Stamp>
            </td>
            <td role="cell" className="meta">SELFUI_FAKE_LLM</td>
            <td role="cell" />
          </tr>
        ) : null}
      </tbody>
    </table>
  )
}

function KeyEditor({ provider, onCancel, onSaved }: { provider: ProviderStatus['id']; onCancel: () => void; onSaved: () => Promise<void> }) {
  const t = useT()
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function save() {
    if (value.trim().length < 8) return setError(t('setup.key.error'))
    setBusy(true)
    try {
      await api(`/api/providers/${provider}`, { method: 'PUT', json: { apiKey: value.trim() } })
      await onSaved()
    } catch {
      setError(t('setup.key.error'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="min-w-[16rem] flex-1">
        <TextField
          label={t('setup.key.label', { provider: PROVIDER_NAMES[provider] })}
          error={error}
          mono
          type="password"
          autoComplete="off"
          spellCheck={false}
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void save()
            }
            if (e.key === 'Escape') onCancel()
          }}
        />
      </div>
      <Button onClick={() => void save()} busy={busy}>
        {t('setup.key.save')}
      </Button>
      <Button variant="secondary" onClick={onCancel}>
        {t('setup.key.cancel')}
      </Button>
    </div>
  )
}
