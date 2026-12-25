/** A field for an amount: it is saved when it is left. @module */
import { useState, type KeyboardEvent } from 'react'
import css from './Usage.module.css'

/** The field. */
export interface PriceFieldProps {
  /** What the amount is, for assistive technology. */
  readonly label: string
  /** Stands before the amount. */
  readonly sign?: string
  /** Undefined while there is none. */
  readonly value: number | null | undefined
  /** Said in the empty field. */
  readonly emptyLabel?: string
  readonly isWrong?: boolean
  /** The amount typed, null for an empty field; undefined for something that is none. */
  readonly onLeave: (value: number | null | undefined) => void
}

function amountOf(typed: string): number | null | undefined {
  const text = typed.trim().replace(',', '.')
  if (text === '') return null
  const amount = Number(text)
  return Number.isFinite(amount) && amount >= 0 ? amount : undefined
}

/**
 * Draw the field. Escape gives up on what was typed, ↩ saves it as leaving does.
 * @param props - the amount and what leaving the field does.
 * @returns the field.
 */
export function PriceField({ label, sign, value, emptyLabel, isWrong = false, onLeave }: PriceFieldProps) {
  const [typed, setTyped] = useState<string>()
  const leave = (): void => {
    setTyped(undefined)
    if (typed === undefined) return
    const amount = amountOf(typed)
    if (amount !== (value ?? null)) onLeave(amount)
  }
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') leave()
    if (event.key !== 'Escape' || typed === undefined) return
    event.preventDefault()
    setTyped(undefined)
  }
  return <label className={css.field} data-wrong={isWrong ? '' : undefined}>
    {sign}
    <input type="text" inputMode="decimal" autoComplete="off" aria-label={label} aria-invalid={isWrong} placeholder={emptyLabel} value={typed ?? String(value ?? '')}
      onChange={(event) => { setTyped(event.target.value) }} onBlur={leave} onKeyDown={onKeyDown} />
  </label>
}
