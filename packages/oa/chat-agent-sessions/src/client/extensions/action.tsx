/** One change at a time, with what went wrong shown where it was asked for. */
import { useCallback, useState, type ReactNode } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { errorMessage } from '@deepseek-ai/dsh-error'
import css from './Extensions.module.css'

/** A change being made. */
export interface Action {
  /** Make a change; what went wrong before is forgotten. */
  readonly run: (change: () => Promise<void>) => void
  readonly isBusy: boolean
  readonly failure: string | undefined
}

/**
 * Keep the state of one change.
 * @returns how to make it, whether it is under way and why it failed.
 */
export function useAction(): Action {
  const [isBusy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string>()
  const run = useCallback((change: () => Promise<void>) => {
    setBusy(true)
    setFailure(undefined)
    change().catch((error: unknown) => { setFailure(errorMessage(error)) }).finally(() => { setBusy(false) })
  }, [])
  return { run, isBusy, failure }
}

/** A dialog that is open or not. */
export interface Dialog {
  readonly isOpen: boolean
  readonly open: () => void
  readonly close: () => void
}

/**
 * Keep whether a dialog is open.
 * @returns its state and the ways to change it.
 */
export function useDialog(): Dialog {
  const [isOpen, setOpen] = useState(false)
  const open = useCallback(() => { setOpen(true) }, [])
  const close = useCallback(() => { setOpen(false) }, [])
  return { isOpen, open, close }
}

/**
 * Ask before something is removed, with the way back in focus.
 * @param props - the dialog, its words and what removes it.
 * @returns the dialog.
 */
export function ConfirmRemoval({ dialog, title, detail, words, remove }: {
  readonly dialog: Dialog
  readonly title: string
  readonly detail?: string
  readonly words: { readonly cancel: string; readonly remove: string }
  readonly remove: () => void
}): ReactNode {
  const { isOpen, close } = dialog
  const confirm = useCallback(() => {
    close()
    remove()
  }, [close, remove])
  return <Modal open={isOpen} onClose={close} title={title} closeLabel={words.cancel} description={detail ?? ''} footer={<>
    <Button variant="outline" data-modal-autofocus="" onClick={close}>{words.cancel}</Button>
    <Button variant="primary" onClick={confirm}>{words.remove}</Button>
  </>} />
}

/**
 * Say why a change was not made.
 * @param props - the reason, if any.
 * @returns the line, or nothing.
 */
export function Failure({ text }: { readonly text: string | undefined }) {
  return text === undefined ? null : <p className={css.failure} role="alert">{text}</p>
}
