/** What a page is made of that fills something in: the card of its fields, one field, and the line at the foot that saves it. */
import type { InputHTMLAttributes, ReactNode, Ref } from 'react'
import { SettingsButton } from './buttons.tsx'
import css from './SettingsForm.module.css'

/**
 * Draw the card the fields stand in, two in a line.
 * @param props - the fields.
 * @returns the card.
 */
export function SettingsFields({ children }: { readonly children: ReactNode }) {
  return <div className={css.fields}>{children}</div>
}

/** A field of one line, with its name over it and what is wrong with it below. */
export interface SettingsFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'className' | 'onChange'> {
  readonly label: string
  /** Said after the name, in grey. */
  readonly note?: string
  readonly error?: string | undefined
  readonly onWrite: (text: string) => void
  /** For giving it the keyboard. */
  readonly ref?: Ref<HTMLInputElement>
}

/**
 * Draw a field.
 * @param props - its name, what is wrong with it and the input's own attributes.
 * @returns the field.
 */
export function SettingsField({ label, note, error, onWrite, ...input }: SettingsFieldProps) {
  return <div className={css.field} role="group" aria-label={label}>
    <span>{label}{note !== undefined && <small>{note}</small>}</span>
    <span className={css.cell} data-bad={error === undefined ? undefined : ''}>
      <input type="text" autoComplete="off" spellCheck={false} aria-label={label} aria-invalid={error !== undefined} {...input}
        onChange={(event) => { onWrite(event.target.value) }} />
    </span>
    {error !== undefined && <p role="alert">{error}</p>}
  </div>
}

/** The line at the foot of a page that fills something in. */
export interface SettingsFootProps {
  /** Said at its start. */
  readonly note?: string | undefined
  /** Why it was not saved, in place of the note. */
  readonly failure?: string | undefined
  /** Removing what is filled in, apart from the other buttons. */
  readonly remove?: { readonly label: string; readonly run: () => void } | undefined
  /** The buttons. */
  readonly children: ReactNode
}

/**
 * Draw that line.
 * @param props - its words and buttons.
 * @returns the line.
 */
export function SettingsFoot({ note, failure, remove, children }: SettingsFootProps) {
  return <footer className={css.foot}>
    {failure === undefined ? <p>{note}</p> : <p role="alert">{failure}</p>}
    {remove !== undefined && <><SettingsButton data-remove="" onClick={remove.run}>{remove.label}</SettingsButton><hr /></>}
    {children}
  </footer>
}
