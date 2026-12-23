/** The buttons of a card. */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { IconCheckOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import css from './parts.module.css'

/** How long a button says that it did its work. */
const FLASH_MS = 1100

interface CardButtonProps {
  readonly label: string
  readonly icon?: ReactNode
  /** `primary` for the one main action, `confirm` for merging alone. */
  readonly kind?: 'plain' | 'primary' | 'confirm'
  readonly isDisabled?: boolean
  readonly onPress: () => void
}

/**
 * Draw a button.
 * @param props - its words, sign, kind and action.
 * @returns the button.
 */
export function CardButton({ label, icon, kind = 'plain', isDisabled = false, onPress }: CardButtonProps): ReactNode {
  return <button type="button" className={clsx(css.button, css[kind])} disabled={isDisabled} onClick={onPress}>{icon}{label}</button>
}

/**
 * Draw a button that says for a moment that it did its work, such as opening a file.
 * @param props - the button, and what it says then.
 * @returns the button.
 */
export function FlashButton({ doneLabel, onPress, ...button }: CardButtonProps & { readonly doneLabel: string }): ReactNode {
  const [isDone, setDone] = useState(false)
  useEffect(() => {
    if (!isDone) return
    const timer = setTimeout(() => { setDone(false) }, FLASH_MS)
    return () => { clearTimeout(timer) }
  }, [isDone])
  const press = useCallback(() => {
    onPress()
    setDone(true)
  }, [onPress])
  if (isDone) return <span className={clsx(css.button, css.done)} role="status"><IconCheckOutlineRegular size={14} />{doneLabel}</span>
  return <CardButton {...button} onPress={press} />
}

/**
 * Draw a button that sends a message as the user, once: pressed twice it would send it twice.
 * @param props - the button, what it says afterwards, and the sending, which tells whether it was taken.
 * @returns the button.
 */
export function OnceButton({ sentLabel, onSend, ...button }: Omit<CardButtonProps, 'onPress' | 'isDisabled'> & {
  readonly sentLabel: string
  readonly onSend: () => Promise<boolean>
}): ReactNode {
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle')
  const press = useCallback(() => {
    setState('sending')
    void onSend().then(isTaken => isTaken ? 'sent' as const : 'idle' as const, () => 'idle' as const).then(setState)
  }, [onSend])
  return <CardButton {...button} label={state === 'sent' ? sentLabel : button.label} isDisabled={state !== 'idle'} onPress={press} />
}
