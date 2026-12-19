import { useState, type FormEvent } from 'react'
import { api, ApiError } from '../api'
import { useT } from '../i18n'
import { Button } from '../ui/Button'
import { TextField } from '../ui/Field'
import { Arrow } from '../ui/icons'
import { Notice } from '../ui/Notice'
import { ScreenHead, Sheet } from '../ui/Sheet'

export function Login({ onDone }: { onDone: () => void }) {
  const t = useT()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api('/api/auth/login', { method: 'POST', json: { username, password } })
      onDone()
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0
      setError(status === 401 || status === 400 ? t('login.error') : status === 429 ? t('error.rate') : status ? t('error.generic', { status }) : t('app.unreachable'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet gutter={<p className="meta">{location.host}</p>} notes={<p className="note">{t('login.note')}</p>}>
      <form className="grid max-w-[24rem] gap-7" onSubmit={submit} noValidate>
        <ScreenHead kicker={t('login.kicker')} title={t('login.title')} />
        {error ? (
          <Notice tone="error" mark="Error">
            {error}
          </Notice>
        ) : null}
        <div className="grid gap-5">
          <TextField label={t('login.username')} autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} />
          <TextField label={t('login.password')} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <div>
          <Button type="submit" busy={busy}>
            {t('login.submit')}
            <Arrow />
          </Button>
        </div>
      </form>
    </Sheet>
  )
}
