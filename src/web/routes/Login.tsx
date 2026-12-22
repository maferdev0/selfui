import { useRef, useState, type FormEvent } from 'react'
import { api, ApiError, retryAfterMinutes } from '../api'
import { useT, type Translate } from '../i18n'
import { Button } from '../ui/Button'
import { PasswordField, TextField } from '../ui/Field'
import { Arrow, CopyIcon } from '../ui/icons'
import { Notice } from '../ui/Notice'
import { ScreenHead, Sheet } from '../ui/Sheet'
import { useCopy, useToast } from '../ui/Toast'

/** Lo que se corre en el servidor para obtener una clave de recuperación (ver README, «Recuperar el acceso»). */
export const RECOVERY_COMMAND = 'docker compose exec selfui node dist/src/server/cli.js recovery-key'

/** Error de un pedido de acceso: demasiados intentos (con cuándo reintentar), sin servidor u otro. */
function requestError(err: unknown, t: Translate): string {
  const status = err instanceof ApiError ? err.status : 0
  if (status === 429) {
    const minutes = retryAfterMinutes(err)
    return minutes ? t('error.rateIn', { minutes }) : t('error.rate')
  }
  return status ? t('error.generic', { status }) : t('app.unreachable')
}

/** Acceso con usuario y contraseña; «Olvidé mi contraseña» cambia, en la misma pantalla, a recuperar el acceso. */
export function Login({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<'login' | 'recover'>('login')
  // El foco va al primer campo solo al cambiar de formulario, no al abrir la pantalla.
  const [switched, setSwitched] = useState(false)
  const go = (m: 'login' | 'recover') => {
    setSwitched(true)
    setMode(m)
  }
  return mode === 'login' ? <SignIn onDone={onDone} onForgot={() => go('recover')} focusFirst={switched} /> : <Recover onDone={onDone} onBack={() => go('login')} />
}

function SignIn({ onDone, onForgot, focusFirst }: { onDone: () => void; onForgot: () => void; focusFirst: boolean }) {
  const t = useT()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const passwordRef = useRef<HTMLInputElement>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api('/api/auth/login', { method: 'POST', json: { username, password } })
      onDone()
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0
      if (status === 401 || status === 400) {
        setError(t('login.error'))
        // Lo más probable es la contraseña: queda seleccionada para escribirla de nuevo.
        passwordRef.current?.focus()
        passwordRef.current?.select()
      } else setError(requestError(err, t))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet>
      <form className="grid max-w-[24rem] gap-7" onSubmit={submit} noValidate>
        <ScreenHead kicker={t('login.kicker')} title={t('login.title')} />
        {error ? (
          <Notice tone="error" mark="Error">
            {error}
          </Notice>
        ) : null}
        <div className="grid gap-5">
          <TextField label={t('login.username')} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoFocus={focusFirst} value={username} onChange={(e) => setUsername(e.target.value)} />
          <PasswordField label={t('login.password')} autoComplete="current-password" inputRef={passwordRef} value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <Button type="submit" busy={busy}>
            {t('login.submit')}
            <Arrow />
          </Button>
          <button type="button" className="text-action" onClick={onForgot}>
            {t('login.forgot')}
          </button>
        </div>
      </form>
    </Sheet>
  )
}

function Recover({ onDone, onBack }: { onDone: () => void; onBack: () => void }) {
  const t = useT()
  const toast = useToast()
  const copy = useCopy({ ok: t('toast.copied'), failed: t('toast.copyFailed') })
  const [key, setKey] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<{ key?: string; password?: string; form?: string }>({})
  const keyRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const local = {
      ...(key.trim() === '' ? { key: t('recover.error.empty') } : {}),
      ...(password.length < 10 ? { password: t('install.password.hint') } : {}),
    }
    setErrors(local)
    if (local.key) return keyRef.current?.focus()
    if (local.password) return passwordRef.current?.focus()
    setBusy(true)
    try {
      const res = await api<{ username: string }>('/api/auth/recover', { method: 'POST', json: { key: key.trim(), password } })
      toast(t('recover.done', { username: res.username }))
      onDone()
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0
      if (status === 401) {
        setErrors({ key: t('recover.error.key') })
        keyRef.current?.focus()
      } else if (status === 400 && err instanceof ApiError && (err.body as { field?: unknown } | null)?.field === 'key') {
        setErrors({ key: t('recover.error.key') })
        keyRef.current?.focus()
      } else if (status === 400) {
        setErrors({ password: t('install.password.hint') })
        passwordRef.current?.focus()
      } else setErrors({ form: requestError(err, t) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet>
      <form className="grid max-w-[30rem] gap-7" onSubmit={submit} noValidate>
        <ScreenHead kicker={t('login.kicker')} title={t('recover.title')} />
        {errors.form ? (
          <Notice tone="error" mark="Error">
            {errors.form}
          </Notice>
        ) : null}
        <div className="command" role="group" aria-label={t('recover.command')}>
          <code>{RECOVERY_COMMAND}</code>
          <Button variant="quiet" size="sm" aria-label={t('recover.copy')} title={t('recover.copy')} onClick={() => void copy(RECOVERY_COMMAND)}>
            <CopyIcon />
          </Button>
        </div>
        <div className="grid gap-5">
          <TextField
            label={t('recover.key')}
            error={errors.key}
            mono
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            inputRef={keyRef}
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
          <PasswordField
            label={t('recover.password')}
            hint={errors.password ? undefined : t('install.password.hint')}
            error={errors.password}
            autoComplete="new-password"
            inputRef={passwordRef}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <Button type="submit" busy={busy}>
            {t('recover.submit')}
            <Arrow />
          </Button>
          <button type="button" className="text-action" onClick={onBack}>
            {t('recover.back')}
          </button>
        </div>
      </form>
    </Sheet>
  )
}
