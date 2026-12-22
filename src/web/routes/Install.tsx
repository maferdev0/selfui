import { useRef, useState, type FormEvent } from 'react'
import { api, ApiError, retryAfterMinutes } from '../api'
import { useT } from '../i18n'
import { Button } from '../ui/Button'
import { PasswordField, TextField } from '../ui/Field'
import { Arrow } from '../ui/icons'
import { Notice } from '../ui/Notice'
import { ScreenHead, Sheet, Steps } from '../ui/Sheet'

/** Primer acceso: clave de instalación de los logs + el único usuario. */
export function Install({ onDone }: { onDone: () => void }) {
  const t = useT()
  const [token, setToken] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<{ token?: string; username?: string; password?: string; repeat?: string; form?: string }>({})
  const refs = { token: useRef<HTMLInputElement>(null), username: useRef<HTMLInputElement>(null), password: useRef<HTMLInputElement>(null), repeat: useRef<HTMLInputElement>(null) }

  async function submit(e: FormEvent) {
    e.preventDefault()
    const local = {
      ...(token.trim() === '' ? { token: t('install.error.token') } : {}),
      ...(username.trim() === '' ? { username: t('install.error.username') } : {}),
      ...(password.length < 10 ? { password: t('install.password.hint') } : {}),
      ...(password !== repeat ? { repeat: t('install.error.repeat') } : {}),
    }
    setErrors(local)
    // El foco va al primer campo con error.
    const first = (['token', 'username', 'password', 'repeat'] as const).find((k) => k in local)
    if (first) return refs[first].current?.focus()
    setBusy(true)
    try {
      await api('/api/auth/install', { method: 'POST', json: { token: token.trim(), username: username.trim(), password } })
      onDone()
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0
      if (status === 401) {
        setErrors({ token: t('install.error.token') })
        refs.token.current?.focus()
      } else if (status === 409) setErrors({ form: t('install.error.done') })
      else if (status === 429) {
        const minutes = retryAfterMinutes(err)
        setErrors({ form: minutes ? t('error.rateIn', { minutes }) : t('error.rate') })
      }
      else setErrors({ form: status ? t('error.generic', { status }) : t('app.unreachable') })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      gutter={<Steps current={['access']} />}
    >
      <form className="grid max-w-[30rem] gap-7" onSubmit={submit} noValidate>
        <ScreenHead kicker={`01 / 03 — ${t('install.kicker')}`} title={t('install.title')} />
        {errors.form ? (
          <Notice tone="error" mark="Error">
            {errors.form}
          </Notice>
        ) : null}
        <div className="grid gap-5">
          <TextField
            label={t('install.token')}
            error={errors.token}
            mono
            autoComplete="off"
            spellCheck={false}
            inputRef={refs.token}
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
          <TextField label={t('install.username')} error={errors.username} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} inputRef={refs.username} value={username} onChange={(e) => setUsername(e.target.value)} />
          <PasswordField
            label={t('install.password')}
            hint={errors.password ? undefined : t('install.password.hint')}
            error={errors.password}
            autoComplete="new-password"
            inputRef={refs.password}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <PasswordField label={t('install.repeat')} error={errors.repeat} autoComplete="new-password" inputRef={refs.repeat} value={repeat} onChange={(e) => setRepeat(e.target.value)} />
        </div>
        <div>
          <Button type="submit" busy={busy}>
            {t('install.submit')}
            <Arrow />
          </Button>
        </div>
      </form>
    </Sheet>
  )
}
