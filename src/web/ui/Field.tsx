import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react'
import { Cross } from './icons'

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

function Chrome({ ids, hint, error, children, label }: FieldChrome & { ids: ReturnType<typeof useFieldIds>; children: ReactNode }) {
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
    </div>
  )
}

export type TextFieldProps = FieldChrome & Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> & { mono?: boolean }

export function TextField({ label, hint, error, mono = false, className, ...input }: TextFieldProps) {
  const ids = useFieldIds(error, hint)
  return (
    <Chrome ids={ids} label={label} hint={hint} error={error}>
      <input
        id={ids.id}
        className={['input', mono ? 'input-mono' : '', className ?? ''].filter(Boolean).join(' ')}
        aria-invalid={error ? true : undefined}
        aria-describedby={ids.describedBy}
        {...input}
      />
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
