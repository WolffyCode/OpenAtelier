/** One change at a time, with what went wrong shown where it was asked for. */
import { useCallback, useState } from 'react'
import { errorMessage } from '@deepseek-ai/dsh-error'
import css from './action.module.css'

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

/**
 * Say why a change was not made.
 * @param props - the reason, if any.
 * @returns the line, or nothing.
 */
export function Failure({ text }: { readonly text: string | undefined }) {
  return text === undefined ? null : <p className={css.failure} role="alert">{text}</p>
}
