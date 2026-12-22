import { Fragment, useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, ApiError, type Capabilities, type ModelEntry, type ModelList, type ProviderStatus, type SettingsView } from '../api'
import { MODELS_CHANGED } from '../chat/ModelPicker'
import { useLocale, useT, type Locale } from '../i18n'
import { Button } from '../ui/Button'
import { Choice, PasswordField, TextField } from '../ui/Field'
import { Notice } from '../ui/Notice'
import { Section } from '../ui/Sheet'
import { Stamp } from '../ui/Stamp'
import { ConstructionChoice } from '../ui/ConstructionChoice'
import { useTheme, type ThemeChoice } from '../ui/theme'
import { WorkIndex, WorkScreen } from '../ui/Work'
import { ProviderTable } from './Setup'

/** Id del bloque de historial: destino de «Ajustes → Historial» desde los avisos de límites. */
export const HISTORY_SECTION = 'settings-history'

const BOOL_CAPS = ['effort', 'image', 'pdf', 'audio', 'video', 'webSearch'] as const
type BoolCap = (typeof BOOL_CAPS)[number]

/** Lo que muestra cada sección cuando guardó: «Guardado» en mono junto al botón. */
function Saved({ on }: { on: boolean }) {
  const t = useT()
  return on ? (
    <span className="meta" role="status">
      {t('settings.saved')}
    </span>
  ) : null
}

/**
 * Lleva una sección al principio de la hoja moviendo solo la hoja: `scrollIntoView` también movería la
 * consola entera (que no tiene desplazamiento propio) y escondería la cabecera.
 */
function scrollToSection(el: HTMLElement | null) {
  const box = el?.closest<HTMLElement>('.work-main')
  if (!el || !box) return
  box.scrollTo({ top: el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - 24 })
}

const errorCode = (e: unknown) => (e instanceof ApiError ? (e.code ?? `HTTP ${e.status}`) : 'offline')

/**
 * Ajustes de la consola en una hoja con secciones numeradas: sitio, proveedores, modelos, historial y
 * cuenta. Cada sección guarda por su cuenta. `focus` lleva a una sección (p. ej. el historial). `live`:
 * los ajustes que tiene la consola; se renuevan cuando algo de afuera (publicar) cambia el modo.
 */
export function Settings({ focus, live, onSaved }: { focus: string | null; live: SettingsView; onSaved: () => void }) {
  const t = useT()
  const [settings, setSettings] = useState<SettingsView | null>(null)
  const [failed, setFailed] = useState(false)
  const [section, setSection] = useState<string | null>(focus)

  const load = useCallback(async () => {
    try {
      setSettings(await api<SettingsView>('/api/settings'))
    } catch {
      setFailed(true)
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => setSettings((s) => (s ? { ...s, construction: live.construction } : s)), [live])

  // Al llegar con un destino (p. ej. desde el aviso de bifurcación), la sección a la vista y con foco.
  useEffect(() => {
    if (!focus || !settings) return
    const el = document.getElementById(focus)
    scrollToSection(el)
    el?.querySelector<HTMLElement>('input')?.focus({ preventScroll: true })
  }, [focus, settings])

  const patch = async (body: Partial<SettingsView>): Promise<SettingsView> => {
    const next = await api<SettingsView>('/api/settings', { method: 'PATCH', json: body })
    setSettings(next)
    onSaved()
    return next
  }

  return (
    <WorkScreen
      title={t('nav.settings')}
      index={
        <WorkIndex
          label={t('settings.sections')}
          items={[
            { key: 'settings-appearance', title: t('settings.appearance') },
            { key: 'settings-site', title: t('setup.site') },
            { key: 'settings-providers', title: t('setup.providers') },
            { key: 'settings-models', title: t('settings.models') },
            { key: HISTORY_SECTION, title: t('settings.history') },
            { key: 'settings-account', title: t('settings.account') },
          ]}
          current={section}
          onSelect={(id) => {
            setSection(id)
            const el = document.getElementById(id)
            scrollToSection(el?.closest<HTMLElement>('section, .scroll-target') ?? null)
          }}
        />
      }
    >
      {failed ? (
        <Notice tone="error" mark="Error">
          {t('app.unreachable')}
        </Notice>
      ) : !settings ? (
        <p className="meta" role="status">
          {t('app.loading')}
        </p>
      ) : (
        <div className="grid gap-10">
          <AppearanceSection />
          <SiteSection settings={settings} patch={patch} />
          <Section id="settings-providers" title={t('setup.providers')}>
            <Providers />
          </Section>
          <ModelsSection settings={settings} patch={patch} />
          <HistorySection settings={settings} patch={patch} />
          <AccountSection />
        </div>
      )}
    </WorkScreen>
  )
}

/** Tema e idioma de la interfaz: valen para este navegador y se aplican al instante. */
export function AppearanceSection() {
  const t = useT()
  const [theme, setTheme] = useTheme()
  const [locale, setLocale] = useLocale()
  return (
    <Section id="settings-appearance" title={t('settings.appearance')}>
      <div className="grid max-w-[26rem] gap-5">
        <Choice<ThemeChoice>
          legend={t('settings.theme')}
          name="theme"
          value={theme}
          onChange={setTheme}
          options={[
            { value: 'auto', label: t('settings.theme.auto') },
            { value: 'light', label: t('settings.theme.light') },
            { value: 'dark', label: t('settings.theme.dark') },
          ]}
        />
        <Choice<Locale>
          legend={t('settings.language')}
          name="locale"
          value={locale}
          onChange={setLocale}
          options={[
            { value: 'es', label: t('locale.es') },
            { value: 'en', label: t('locale.en') },
          ]}
        />
      </div>
    </Section>
  )
}

type Patch = (body: Partial<SettingsView>) => Promise<SettingsView>

type SiteFields = Pick<SettingsView, 'siteName' | 'locale' | 'construction' | 'constructionText' | 'constructionNote'>

function SiteSection({ settings, patch }: { settings: SettingsView; patch: Patch }) {
  const t = useT()
  // Solo lo que se tocó: es lo único que se manda, así guardar un campo nunca pisa los otros con una
  // copia vieja. Lo demás se muestra como está guardado.
  const [edits, setEdits] = useState<Partial<SiteFields>>({})
  const edit = (change: Partial<SiteFields>) => setEdits((e) => ({ ...e, ...change }))
  const { siteName, locale, construction, constructionText: text, constructionNote: note } = { ...settings, ...edits }
  // El modo cambió en otro lado (al publicar): vale ese, no una elección anterior sin guardar.
  useEffect(() => setEdits(({ construction: _, ...rest }) => rest), [settings.construction])
  const [error, setError] = useState<string | null>(null)
  const [textError, setTextError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  async function save(e: FormEvent) {
    e.preventDefault()
    setSaved(false)
    const noName = siteName.trim() === ''
    const noText = text.trim() === ''
    setError(noName ? t('setup.error.siteName') : null)
    setTextError(noText ? t('construction.error.text') : null)
    if (noName || noText) return
    setBusy(true)
    try {
      await patch(Object.fromEntries(Object.entries(edits).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v])))
      setEdits({})
      setSaved(true)
    } catch (err) {
      setError(t('settings.error.save', { code: errorCode(err) }))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Section id="settings-site" title={t('setup.site')}>
      <form className="grid max-w-[26rem] gap-5" onSubmit={save} noValidate>
        <TextField label={t('setup.siteName')} error={error} value={siteName} onChange={(e) => edit({ siteName: e.target.value })} />
        <Choice<Locale>
          legend={t('settings.siteLocale')}
          name="settings-locale"
          value={locale}
          onChange={(locale) => edit({ locale })}
          options={[
            { value: 'es', label: t('locale.es') },
            { value: 'en', label: t('locale.en') },
          ]}
        />
        <ConstructionChoice value={construction} onChange={(construction) => edit({ construction })} name="settings-construction" />
        <TextField label={t('construction.text')} error={textError} value={text} maxLength={120} onChange={(e) => edit({ constructionText: e.target.value })} />
        <TextField label={t('construction.note')} value={note} maxLength={200} onChange={(e) => edit({ constructionNote: e.target.value })} />
        <div className="flex items-center gap-4">
          <Button type="submit" variant="secondary" busy={busy}>
            {t('settings.save')}
          </Button>
          <Saved on={saved} />
        </div>
      </form>
    </Section>
  )
}

function Providers() {
  const [providers, setProviders] = useState<ProviderStatus[] | null>(null)
  useEffect(() => {
    void api<ProviderStatus[]>('/api/providers').then(setProviders, () => setProviders([]))
  }, [])
  return (
    <ProviderTable
      providers={providers}
      fake={false}
      onChanged={(list) => {
        setProviders(list)
        window.dispatchEvent(new Event(MODELS_CHANGED))
      }}
    />
  )
}

/** Capacidades en palabras, separadas por puntos medios; el contexto en mono. */
function capsText(caps: Capabilities, t: ReturnType<typeof useT>): string {
  const on = BOOL_CAPS.filter((k) => caps[k]).map((k) => t(`settings.cap.${k}`))
  const ctx = caps.contextWindow >= 1_000_000 ? `${caps.contextWindow / 1_000_000}M` : `${Math.round(caps.contextWindow / 1000)}K`
  return [...on, ctx].join(' · ')
}

function ModelsSection({ settings, patch }: { settings: SettingsView; patch: Patch }) {
  const t = useT()
  const [models, setModels] = useState<ModelEntry[] | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setModels((await api<ModelList>('/api/models')).models)
    } catch {
      setModels([])
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  useEffect(() => {
    window.addEventListener(MODELS_CHANGED, load)
    return () => window.removeEventListener(MODELS_CHANGED, load)
  }, [load])

  const changed = async () => {
    window.dispatchEvent(new Event(MODELS_CHANGED))
  }
  const setHidden = async (ref: string, hidden: boolean) => {
    try {
      await api(`/api/models/${encodeURIComponent(ref)}/hidden`, { method: 'PUT', json: { hidden } })
      setError(null)
      await changed()
    } catch (e) {
      setError(t('settings.error.save', { code: errorCode(e) }))
    }
  }
  const saveOverride = async (ref: string, value: Partial<Capabilities> | null) => {
    const next = { ...settings.modelOverrides }
    if (value) next[ref] = value
    else delete next[ref]
    try {
      await patch({ modelOverrides: next })
      setError(null)
      setEditing(null)
      await changed()
    } catch (e) {
      setError(t('settings.error.save', { code: errorCode(e) }))
    }
  }

  return (
    <Section id="settings-models" title={t('settings.models')}>
      {error ? (
        <Notice tone="error" mark="Error">
          {error}
        </Notice>
      ) : null}
      <div className="table-scroll">
        <table className="table ledger ledger-stack" role="table">
          <thead role="rowgroup">
            <tr role="row">
              <th scope="col" role="columnheader">{t('settings.col.model')}</th>
              <th scope="col" role="columnheader">{t('settings.col.caps')}</th>
              <th scope="col" role="columnheader">{t('setup.col.status')}</th>
              <th scope="col" role="columnheader">
                <span className="sr-only">{t('content.col.actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {models === null ? (
              <tr role="row">
                <td role="cell" colSpan={4} className="ledger-empty">
                  {t('setup.model.loading')}
                </td>
              </tr>
            ) : models.length === 0 ? (
              <tr role="row">
                <td role="cell" colSpan={4} className="ledger-empty">
                  {t('setup.model.none')}
                </td>
              </tr>
            ) : null}
            {(models ?? []).map((m) => (
              <Fragment key={m.ref}>
                <tr role="row">
                  <th scope="row" role="rowheader" data-label={t('settings.col.model')}>
                    <span className="block">{m.label}</span>
                    <span className="meta">{m.ref}</span>
                  </th>
                  <td role="cell" className="meta" data-label={t('settings.col.caps')}>
                    {capsText(m.caps, t)}
                  </td>
                  <td role="cell" data-label={t('setup.col.status')}>
                    <span className="inline-flex flex-wrap gap-2">
                      {m.hidden ? <Stamp tone="muted">{t('settings.hidden')}</Stamp> : <Stamp tone="ok">{t('settings.visible')}</Stamp>}
                      {settings.modelOverrides[m.ref] ? <Stamp tone="draft">{t('settings.corrected')}</Stamp> : null}
                    </span>
                  </td>
                  <td role="cell" className="ledger-actions">
                    <span className="inline-flex gap-4">
                      <Button variant="quiet" onClick={() => void setHidden(m.ref, !m.hidden)}>
                        {m.hidden ? t('settings.show') : t('settings.hide')}
                        <span className="sr-only"> {m.label}</span>
                      </Button>
                      <Button variant="quiet" aria-expanded={editing === m.ref} onClick={() => setEditing(editing === m.ref ? null : m.ref)}>
                        {t('settings.correct')}
                        <span className="sr-only"> {m.label}</span>
                      </Button>
                    </span>
                  </td>
                </tr>
                {editing === m.ref ? (
                  <tr role="row">
                    <td role="cell" colSpan={4} className="cell-editor">
                      <CapsEditor
                        model={m}
                        hasOverride={Boolean(settings.modelOverrides[m.ref])}
                        onCancel={() => setEditing(null)}
                        onSave={(caps) => saveOverride(m.ref, { ...settings.modelOverrides[m.ref], ...caps })}
                        onReset={() => saveOverride(m.ref, null)}
                      />
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  )
}

function CapsEditor({
  model,
  hasOverride,
  onCancel,
  onSave,
  onReset,
}: {
  model: ModelEntry
  hasOverride: boolean
  onCancel: () => void
  onSave: (caps: Partial<Capabilities>) => Promise<void>
  onReset: () => Promise<void>
}) {
  const t = useT()
  const [caps, setCaps] = useState<Capabilities>(model.caps)
  const [ctx, setCtx] = useState(String(model.caps.contextWindow))
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    const n = Number(ctx)
    if (!Number.isInteger(n) || n < 1000 || n > 100_000_000) return setError(t('settings.error.context'))
    // Solo lo que difiere de lo que hoy se asume.
    const diff: Partial<Capabilities> = {}
    for (const k of BOOL_CAPS) if (caps[k] !== model.caps[k]) diff[k] = caps[k]
    if (n !== model.caps.contextWindow) diff.contextWindow = n
    await onSave(diff)
  }
  return (
    <div className="grid gap-4">
      <fieldset className="field">
        <legend className="field-label">{t('settings.caps.legend', { model: model.label })}</legend>
        <div className="caps-grid">
          {BOOL_CAPS.map((k: BoolCap) => (
            <label key={k} className="ticket-toggle">
              <input type="checkbox" checked={caps[k]} onChange={(e) => setCaps({ ...caps, [k]: e.target.checked })} />
              {t(`settings.cap.${k}`)}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="max-w-[16rem]">
        <TextField label={t('settings.cap.contextWindow')} hint={t('settings.cap.contextWindow.hint')} error={error} mono inputMode="numeric" value={ctx} onChange={(e) => setCtx(e.target.value)} />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" onClick={() => void save()}>
          {t('settings.save')}
        </Button>
        {hasOverride ? (
          <Button size="sm" variant="secondary" onClick={() => void onReset()}>
            {t('settings.reset')}
          </Button>
        ) : null}
        <Button size="sm" variant="quiet" onClick={onCancel}>
          {t('versions.cancel')}
        </Button>
      </div>
    </div>
  )
}

const LIMITS = [
  { key: 'historyDepth', max: 100 },
  { key: 'maxBranches', max: 100 },
  { key: 'maxForkDepth', max: 50 },
] as const
type LimitKey = (typeof LIMITS)[number]['key']

function HistorySection({ settings, patch }: { settings: SettingsView; patch: Patch }) {
  const t = useT()
  const [values, setValues] = useState<Record<LimitKey, string>>({
    historyDepth: String(settings.historyDepth),
    maxBranches: String(settings.maxBranches),
    maxForkDepth: String(settings.maxForkDepth),
  })
  const [errors, setErrors] = useState<Partial<Record<LimitKey, string>>>({})
  const [form, setForm] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)

  async function save(e: FormEvent) {
    e.preventDefault()
    const body: Partial<Record<LimitKey, number>> = {}
    const errs: Partial<Record<LimitKey, string>> = {}
    for (const { key, max } of LIMITS) {
      const n = Number(values[key])
      if (!/^\d+$/.test(values[key].trim()) || n < 1 || n > max) errs[key] = t('settings.error.range', { max })
      else body[key] = n
    }
    setErrors(errs)
    setSaved(false)
    if (Object.keys(errs).length > 0) return
    setBusy(true)
    try {
      await patch(body)
      setForm(null)
      setSaved(true)
    } catch (err) {
      setForm(t('settings.error.save', { code: errorCode(err) }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div id={HISTORY_SECTION} className="scroll-target">
      <Section id={`${HISTORY_SECTION}-title`} title={t('settings.history')}>
        <form className="grid max-w-[26rem] gap-5" onSubmit={save} noValidate>
          {form ? (
            <Notice tone="error" mark="Error">
              {form}
            </Notice>
          ) : null}
          {LIMITS.map(({ key, max }) => (
            <TextField
              key={key}
              label={t(`settings.${key}`)}
              hint={t(`settings.${key}.hint`, { max })}
              error={errors[key]}
              mono
              inputMode="numeric"
              value={values[key]}
              onChange={(e) => setValues({ ...values, [key]: e.target.value })}
            />
          ))}
          <div className="flex items-center gap-4">
            <Button type="submit" variant="secondary" busy={busy}>
              {t('settings.save')}
            </Button>
            <Saved on={saved} />
          </div>
        </form>
      </Section>
    </div>
  )
}

function AccountSection() {
  const t = useT()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [repeat, setRepeat] = useState('')
  const [errors, setErrors] = useState<{ current?: string; next?: string; repeat?: string; form?: string }>({})
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)

  async function save(e: FormEvent) {
    e.preventDefault()
    setDone(false)
    const local = {
      ...(current === '' ? { current: t('settings.password.error.current') } : {}),
      ...(next.length < 10 ? { next: t('install.password.hint') } : {}),
      ...(next !== repeat ? { repeat: t('settings.password.error.repeat') } : {}),
    }
    setErrors(local)
    if (Object.keys(local).length > 0) return
    setBusy(true)
    try {
      await api('/api/account/password', { method: 'POST', json: { current, next } })
      setCurrent('')
      setNext('')
      setRepeat('')
      setDone(true)
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setErrors({ current: t('settings.password.error.wrong') })
      else if (err instanceof ApiError && err.status === 429) setErrors({ form: t('error.rate') })
      else if (err instanceof ApiError && err.status === 400) setErrors({ next: t('install.password.hint') })
      else setErrors({ form: t('settings.error.save', { code: errorCode(err) }) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section id="settings-account" title={t('settings.account')}>
      <form className="grid max-w-[26rem] gap-5" onSubmit={save} noValidate>
        {errors.form ? (
          <Notice tone="error" mark="Error">
            {errors.form}
          </Notice>
        ) : null}
        {done ? <Notice mark={t('settings.saved')}>{t('settings.password.done')}</Notice> : null}
        <PasswordField label={t('settings.password.current')} autoComplete="current-password" error={errors.current} value={current} onChange={(e) => setCurrent(e.target.value)} />
        <PasswordField label={t('settings.password.next')} autoComplete="new-password" hint={t('install.password.hint')} error={errors.next} value={next} onChange={(e) => setNext(e.target.value)} />
        <PasswordField label={t('settings.password.repeat')} autoComplete="new-password" error={errors.repeat} value={repeat} onChange={(e) => setRepeat(e.target.value)} />
        <div>
          <Button type="submit" variant="secondary" busy={busy}>
            {t('settings.password.submit')}
          </Button>
        </div>
      </form>
    </Section>
  )
}
