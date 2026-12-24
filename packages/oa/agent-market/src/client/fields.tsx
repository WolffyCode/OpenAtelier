/** Fields of the forms of this page. @module */
import { useCallback, useLayoutEffect, useRef, type InputHTMLAttributes, type ReactNode, type Ref } from 'react'
import css from './AgentMarket.module.css'

/** What an address begins with, shown in an empty field; the same in every language. */
export const ADDRESS_EXAMPLE = 'https://'

/**
 * Give a handler one identity for as long as the part is drawn.
 * @param handler - what is done; the latest one counts.
 * @returns the handler to pass on.
 */
export function useHandler<Args extends readonly unknown[]>(handler: (...args: Args) => void): (...args: Args) => void {
  const latest = useRef(handler)
  useLayoutEffect(() => { latest.current = handler })
  return useCallback((...args: Args): void => { latest.current(...args) }, [])
}

/** A field of a form, with its name over it and what is wrong with it below. */
export interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'className' | 'onChange'> {
  readonly label: string
  readonly note?: string | undefined
  readonly error?: string | undefined
  readonly isCode?: boolean
  readonly onWrite: (text: string) => void
  readonly ref?: Ref<HTMLInputElement>
}

/**
 * Draw a field.
 * @param props - its name, what is wrong with it and the input's own attributes.
 * @returns the field.
 */
export function Field({ label, note, error, isCode = false, onWrite, ...input }: FieldProps) {
  return <FieldFrame label={label} note={note} error={error}>
    <input type="text" autoComplete="off" spellCheck={false} data-code={isCode ? '' : undefined} aria-label={label} aria-invalid={error !== undefined} {...input}
      onChange={(event) => { onWrite(event.target.value) }} />
  </FieldFrame>
}

/**
 * Draw the name of something to fill in, and what is wrong with it.
 * @param props - the words and what is filled in.
 * @returns both.
 */
export function FieldFrame({ label, note, error, children }: Pick<FieldProps, 'label' | 'note' | 'error'> & { readonly children: ReactNode }) {
  return <div className={css.field} role="group" aria-label={label}>
    <span>{label}{note !== undefined && <small>{note}</small>}</span>
    {children}
    {error !== undefined && <p role="alert">{error}</p>}
  </div>
}
