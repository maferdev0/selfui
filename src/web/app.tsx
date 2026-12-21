import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { api, onSessionExpired, type AuthState, type SettingsView } from './api'
import { browserLocale, I18nProvider, useT, type Locale } from './i18n'
import { Install } from './routes/Install'
import { Login } from './routes/Login'
import { Setup } from './routes/Setup'
import { Button } from './ui/Button'
import { Notice } from './ui/Notice'
import { Sheet } from './ui/Sheet'
import { apply as applyTheme, applyStoredTheme } from './ui/theme'
import { ToastProvider } from './ui/Toast'

/** La consola (chat con Markdown y resaltado, versiones) se baja aparte: instalar y entrar no la necesitan. */
const Console = lazy(() => import('./routes/Console').then((m) => ({ default: m.Console })))

/** Qué pantalla toca según `/api/auth/state` y, con sesión, si ya se eligió modelo. */
type Screen = { kind: 'loading' } | { kind: 'offline' } | { kind: 'install' } | { kind: 'login' } | { kind: 'setup' } | { kind: 'ready'; settings: SettingsView }

export function App() {
  const [screen, setScreen] = useState<Screen>({ kind: 'loading' })
  const [locale, setLocale] = useState<Locale>('es')
  // La sesión venció o se revocó a mitad de uso: se pide el acceso encima de lo que había, sin
  // desmontar la consola (el mensaje a medio escribir y los adjuntos siguen ahí al volver).
  const [expired, setExpired] = useState(false)
  useEffect(() => onSessionExpired(() => setExpired(true)), [])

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

  // Antes de entrar (instalar, acceso, sin conexión) el idioma y el tema siguen al navegador: no hay
  // selector; adentro valen los elegidos en Ajustes.
  const outside = screen.kind === 'install' || screen.kind === 'login' || screen.kind === 'offline'
  useEffect(() => {
    if (outside) applyTheme('auto')
    else if (screen.kind !== 'loading') applyStoredTheme()
  }, [outside, screen.kind])

  const done = () => void refresh()
  const relogged = () => {
    setExpired(false)
    void refresh()
  }
  return (
    <I18nProvider fallback={outside ? browserLocale() : locale} ignoreStored={outside}>
      <ToastProvider>
      {screen.kind === 'loading' ? <Loading /> : null}
      {screen.kind === 'offline' ? <Offline onRetry={done} /> : null}
      {screen.kind === 'install' ? <Install onDone={done} /> : null}
      {screen.kind === 'login' || (expired && (screen.kind === 'setup' || screen.kind === 'ready')) ? <Login onDone={relogged} /> : null}
      {screen.kind === 'setup' && !expired ? <Setup onDone={done} /> : null}
      {screen.kind === 'ready' ? (
        <div style={{ display: expired ? 'none' : 'contents' }} inert={expired}>
          <Suspense fallback={<Loading />}>
            <Console settings={screen.settings} onLogout={done} onSettingsChanged={done} />
          </Suspense>
        </div>
      ) : null}
      </ToastProvider>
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
