/** A line of text to fill in, with its label, what is wrong with it and what stands around it. @module */
import type { InputHTMLAttributes, ReactNode } from 'react'
import css from './Models.module.css'

/** A field. */
export interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'className' | 'onChange' | 'form'> {
  readonly label: string
  readonly note?: string | undefined
  readonly error: string | undefined
  readonly isWide?: boolean
  readonly isCode?: boolean
  readonly help?: string
  /** Stands over the field, at the end of its label. */
  readonly over?: ReactNode
  /** Told under the field, while nothing is wrong with it. */
  readonly under?: ReactNode
  /** Told under the field in any case. */
  readonly foot?: ReactNode
  /** Stands within the field, at its end. */
  readonly end?: ReactNode
  readonly onChange: (value: string) => void
}

/**
 * Draw a field.
 * @param props - what is in it, what is said of it, and what typing does.
 * @returns the field.
 */
export function Field(
  { label, note, error, isWide = false, isCode = false, help, over, under, foot, end, onChange, ...input }: FieldProps,
) {
  return <div className={css.field} role="group" aria-label={label} data-wide={isWide ? '' : undefined}>
    <span>{label}{note !== undefined && <small>{note}</small>}{over}</span>
    <span className={css.cell} data-bad={error === undefined ? undefined : ''}>
      <input type="text" autoComplete="off" spellCheck={false} aria-label={label} aria-invalid={error !== undefined} data-code={isCode ? '' : undefined} {...input}
        onChange={(event) => { onChange(event.target.value) }} />{end}
    </span>
    {error !== undefined && <p role="alert">{error}</p>}
    {error === undefined && help !== undefined && <p>{help}</p>}
    {error === undefined && under}
    {foot}
  </div>
}
