import { useCallback, useEffect, useState } from 'react'
import { api, type AuthState, type SettingsView } from './api'
import { I18nProvider, useT, type Locale } from './i18n'
import { Install } from './routes/Install'
import { Login } from './routes/Login'
import { Setup } from './routes/Setup'
import { Button } from './ui/Button'
import { Notice } from './ui/Notice'
import { ScreenHead, Sheet } from './ui/Sheet'

/** Qué pantalla toca según `/api/auth/state` y, con sesión, si ya se eligió modelo. */
type Screen = { kind: 'loading' } | { kind: 'offline' } | { kind: 'install' } | { kind: 'login' } | { kind: 'setup' } | { kind: 'ready'; settings: SettingsView }

export function App() {
  const [screen, setScreen] = useState<Screen>({ kind: 'loading' })
  const [locale, setLocale] = useState<Locale>('es')

  const refresh = useCallback(async () => {
    try {
      const state = await api<AuthState>('/api/auth/state')
      setLocale(state.locale)
      if (!state.installed) return setScreen({ kind: 'install' })
      if (!state.authenticated) return setScreen({ kind: 'login' })
      const settings = await api<SettingsView>('/api/settings')
      setLocale(settings.locale)
      setScreen(settings.currentModel === null ? { kind: 'setup' } : { kind: 'ready', settings })
    } catch {
      setScreen({ kind: 'offline' })
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const done = () => void refresh()
  return (
    <I18nProvider fallback={locale}>
      {screen.kind === 'loading' ? <Loading /> : null}
      {screen.kind === 'offline' ? <Offline onRetry={done} /> : null}
      {screen.kind === 'install' ? <Install onDone={done} /> : null}
      {screen.kind === 'login' ? <Login onDone={done} /> : null}
      {screen.kind === 'setup' ? <Setup onDone={done} /> : null}
      {screen.kind === 'ready' ? <Ready settings={screen.settings} onLogout={done} /> : null}
    </I18nProvider>
  )
}

function Loading() {
  const t = useT()
  return (
    <p className="meta p-6" role="status">
      {t('app.loading')}
    </p>
  )
}

function Offline({ onRetry }: { onRetry: () => void }) {
  const t = useT()
  return (
    <Sheet>
      <div className="grid max-w-[30rem] gap-5">
        <Notice tone="error" mark="Error">
          {t('app.unreachable')}
        </Notice>
        <div>
          <Button variant="secondary" onClick={onRetry}>
            {t('app.retry')}
          </Button>
        </div>
      </div>
    </Sheet>
  )
}

/** Lugar de la conversación (la arma la tarea del chat); por ahora confirma la instalación. */
function Ready({ settings, onLogout }: { settings: SettingsView; onLogout: () => void }) {
  const t = useT()
  const logout = async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {})
    onLogout()
  }
  return (
    <Sheet
      masthead={
        <Button variant="quiet" onClick={() => void logout()}>
          {t('ready.logout')}
        </Button>
      }
      gutter={<p className="meta">{settings.siteName}</p>}
      notes={<p className="note meta">{settings.currentModel}</p>}
    >
      <ScreenHead kicker={t('ready.kicker')} title={t('ready.title')} lead={t('ready.lead')} />
    </Sheet>
  )
}
