import { useState, type FormEvent } from 'react'
import { api, ApiError } from '../api'
import { useT } from '../i18n'
import { Button } from '../ui/Button'
import { TextField } from '../ui/Field'
import { Arrow } from '../ui/icons'
import { Notice } from '../ui/Notice'
import { ScreenHead, Sheet, Steps } from '../ui/Sheet'

/** Primer acceso: clave de instalación de los logs + el único usuario. */
export function Install({ onDone }: { onDone: () => void }) {
  const t = useT()
  const [token, setToken] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<{ token?: string; username?: string; password?: string; form?: string }>({})

  async function submit(e: FormEvent) {
    e.preventDefault()
    const local = {
      ...(token.trim() === '' ? { token: t('install.error.token') } : {}),
      ...(username.trim() === '' ? { username: t('install.error.username') } : {}),
      ...(password.length < 10 ? { password: t('install.password.hint') } : {}),
    }
    setErrors(local)
    if (Object.keys(local).length > 0) return
    setBusy(true)
    try {
      await api('/api/auth/install', { method: 'POST', json: { token: token.trim(), username: username.trim(), password } })
      onDone()
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0
      if (status === 401) setErrors({ token: t('install.error.token') })
      else if (status === 409) setErrors({ form: t('install.error.done') })
      else if (status === 429) setErrors({ form: t('error.rate') })
      else setErrors({ form: status ? t('error.generic', { status }) : t('app.unreachable') })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      gutter={<Steps current={['access']} />}
      notes={
        <>
          <p className="note">{t('install.note.token')}</p>
          <p className="note">{t('install.note.single')}</p>
        </>
      }
    >
      <form className="grid max-w-[30rem] gap-7" onSubmit={submit} noValidate>
        <ScreenHead kicker={`01 / 03 — ${t('install.kicker')}`} title={t('install.title')} lead={t('install.lead')} />
        {errors.form ? (
          <Notice tone="error" mark="Error">
            {errors.form}
          </Notice>
        ) : null}
        <div className="grid gap-5">
          <TextField
            label={t('install.token')}
            hint={t('install.token.hint')}
            error={errors.token}
            mono
            autoComplete="off"
            spellCheck={false}
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
          <TextField label={t('install.username')} error={errors.username} autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} />
          <TextField
            label={t('install.password')}
            hint={errors.password ? undefined : t('install.password.hint')}
            error={errors.password}
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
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
