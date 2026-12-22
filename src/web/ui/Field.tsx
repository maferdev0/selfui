import { useCallback, useEffect, useId, useRef, useState, type InputHTMLAttributes, type KeyboardEvent, type ReactNode, type Ref, type SelectHTMLAttributes } from 'react'
import { useT } from '../i18n'
import { Cross, EyeIcon, EyeOffIcon } from './icons'

interface FieldChrome {
  label: string
  hint?: ReactNode
  error?: string | null
}

/** Etiqueta, pista y error enlazados al control (`aria-describedby`, `aria-invalid`). */
function useFieldIds(error: string | null | undefined, hint: ReactNode) {
  const id = useId()
  const hintId = hint ? `${id}-hint` : undefined
  const errorId = error ? `${id}-error` : undefined
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined
  return { id, hintId, errorId, describedBy }
}

function Chrome({ ids, hint, error, children, label, after }: FieldChrome & { ids: ReturnType<typeof useFieldIds>; children: ReactNode; after?: ReactNode }) {
  return (
    <div className="field">
      <label className="field-label" htmlFor={ids.id}>
        {label}
      </label>
      {children}
      {error ? (
        <p className="field-error" id={ids.errorId}>
          <Cross size={11} />
          <span>{error}</span>
        </p>
      ) : null}
      {hint ? (
        <p className="field-hint" id={ids.hintId}>
          {hint}
        </p>
      ) : null}
      {after}
    </div>
  )
}

export type TextFieldProps = FieldChrome & Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> & { mono?: boolean; inputRef?: Ref<HTMLInputElement> }

export function TextField({ label, hint, error, mono = false, className, inputRef, ...input }: TextFieldProps) {
  const ids = useFieldIds(error, hint)
  return (
    <Chrome ids={ids} label={label} hint={hint} error={error}>
      <input
        ref={inputRef}
        id={ids.id}
        className={['input', mono ? 'input-mono' : '', className ?? ''].filter(Boolean).join(' ')}
        aria-invalid={error ? true : undefined}
        aria-describedby={ids.describedBy}
        {...input}
      />
    </Chrome>
  )
}

export type PasswordFieldProps = Omit<TextFieldProps, 'type' | 'mono'>

/**
 * Campo de contraseña con botón para ver lo escrito (un botón de alternar: nombre fijo «Mostrar
 * contraseña» y `aria-pressed`; no envía el formulario) y aviso en texto mientras Bloq Mayús está
 * activado (enlazado al campo con `aria-describedby`).
 */
export function PasswordField({ label, hint, error, className, inputRef, onKeyDown, onKeyUp, onBlur, ...input }: PasswordFieldProps) {
  const t = useT()
  const ids = useFieldIds(error, hint)
  const [shown, setShown] = useState(false)
  const [caps, setCaps] = useState(false)
  const capsId = `${ids.id}-caps`
  // Al enviar el formulario la contraseña vuelve a ocultarse (no queda a la vista tras un error o al volver).
  const own = useRef<HTMLInputElement | null>(null)
  const setRef = useCallback(
    (el: HTMLInputElement | null) => {
      own.current = el
      if (typeof inputRef === 'function') inputRef(el)
      else if (inputRef) (inputRef as { current: HTMLInputElement | null }).current = el
    },
    [inputRef],
  )
  useEffect(() => {
    const form = own.current?.form
    if (!form) return
    const hide = () => setShown(false)
    form.addEventListener('submit', hide)
    return () => form.removeEventListener('submit', hide)
  }, [])
  const describedBy = [ids.describedBy, caps ? capsId : undefined].filter(Boolean).join(' ') || undefined
  const readCaps = (e: KeyboardEvent<HTMLInputElement>) => {
    if (typeof e.getModifierState === 'function') setCaps(e.getModifierState('CapsLock'))
  }
  return (
    <Chrome
      ids={ids}
      label={label}
      hint={hint}
      error={error}
      after={
        caps ? (
          <p className="field-caps" id={capsId}>
            {t('password.capsLock')}
          </p>
        ) : null
      }
    >
      <div className="input-reveal-wrap">
        <input
          ref={setRef}
          id={ids.id}
          className={['input', 'input-has-reveal', className ?? ''].filter(Boolean).join(' ')}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          {...input}
          type={shown ? 'text' : 'password'}
          onKeyDown={(e) => {
            readCaps(e)
            onKeyDown?.(e)
          }}
          onKeyUp={(e) => {
            readCaps(e)
            onKeyUp?.(e)
          }}
          onBlur={(e) => {
            setCaps(false)
            onBlur?.(e)
          }}
        />
        <button
          type="button"
          className="input-reveal"
          aria-label={t('password.show')}
          aria-pressed={shown}
          aria-controls={ids.id}
          title={shown ? t('password.hide') : t('password.show')}
          onClick={() => setShown((v) => !v)}
        >
          {shown ? <EyeOffIcon /> : <EyeIcon />}
        </button>
      </div>
    </Chrome>
  )
}

export type SelectFieldProps = FieldChrome & Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id'> & { children: ReactNode }

export function SelectField({ label, hint, error, className, children, ...select }: SelectFieldProps) {
  const ids = useFieldIds(error, hint)
  return (
    <Chrome ids={ids} label={label} hint={hint} error={error}>
      <select
        id={ids.id}
        className={['input', className ?? ''].filter(Boolean).join(' ')}
        aria-invalid={error ? true : undefined}
        aria-describedby={ids.describedBy}
        {...select}
      >
        {children}
      </select>
    </Chrome>
  )
}

export interface ChoiceProps<T extends string> {
  legend: string
  /** Leyenda visible (en versalitas) o solo para lectores de pantalla. */
  legendHidden?: boolean
  name: string
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
  size?: 'md' | 'sm'
}

/** Pocas opciones excluyentes como botones de radio: teclado con flechas, como en cualquier radio. */
export function Choice<T extends string>({ legend, legendHidden = false, name, value, options, onChange, size = 'md' }: ChoiceProps<T>) {
  return (
    <fieldset className="field">
      <legend className={legendHidden ? 'sr-only' : 'field-label'} style={legendHidden ? undefined : { marginBottom: 6 }}>
        {legend}
      </legend>
      <div className={size === 'sm' ? 'choice choice-sm' : 'choice'}>
        {options.map((o) => (
          <label key={o.value}>
            <input type="radio" name={name} value={o.value} checked={o.value === value} onChange={() => onChange(o.value)} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}
