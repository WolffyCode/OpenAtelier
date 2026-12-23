/** The directory tool calls run in on another machine, typed as a path: that machine's folders are not on this one. */

import { useCallback, useEffect, useState, type ChangeEvent, type ReactNode, type SubmitEvent } from 'react'
import { Button, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { RemoteFailure, RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { ExecHostOptionListing } from '../types.ts'
import type { ExecHostOptionProps } from './ExecHostOption.tsx'
import css from './ExecHostOption.module.css'

/** Props of the dialog. */
export interface HostPathDialogProps {
  /** Display name of the execution host. */
  readonly host: string
  /** The Host is recording a selection. */
  readonly busy: boolean
  /** Read one directory of the execution host; an absent path reads its home directory. */
  readonly read: (path: string | undefined, signal: AbortSignal) => Promise<RemoteResult<ExecHostOptionListing>>
  /** The sentence a failed read shows. */
  readonly failureText: (failure: RemoteFailure, path: string | undefined) => string
  /** Use one directory the execution host has. */
  readonly onUse: (path: string) => void
  /** Close and keep the previous selection. */
  readonly onClose: () => void
  /** Copy of the option. */
  readonly t: ExecHostOptionProps['t']
}

/**
 * Ask for a directory path on an execution host, starting at its home directory. Confirming reads the directory first,
 * so a path the host does not have is reported here and nothing is selected.
 * @param props - the host, its directory read, and what to do with the answer.
 * @returns the dialog.
 */
export function HostPathDialog({ host, busy, read, failureText, onUse, onClose, t }: HostPathDialogProps): ReactNode {
  const [path, setPath] = useState('')
  const [failure, setFailure] = useState<string>()
  const [checking, setChecking] = useState(false)
  useEffect(() => {
    const reading = new AbortController()
    void read(undefined, reading.signal).then((home) => {
      if (reading.signal.aborted) return
      if (home.ok) setPath(typed => typed === '' ? home.value.path : typed)
      else setFailure(failureText(home.error, undefined))
    })
    return () => { reading.abort() }
  }, [read, failureText])
  const edit = useCallback((event: ChangeEvent<HTMLInputElement>): void => {
    setPath(event.target.value)
    setFailure(undefined)
  }, [])
  const confirm = useCallback((event: SubmitEvent): void => {
    event.preventDefault()
    const typed = path.trim()
    if (typed === '') return
    setChecking(true)
    setFailure(undefined)
    void read(typed, new AbortController().signal).then((directory) => {
      setChecking(false)
      if (directory.ok) onUse(directory.value.path)
      else setFailure(failureText(directory.error, typed))
    })
  }, [path, read, failureText, onUse])
  const isWaiting = busy || checking
  return (
    <Modal open title={t('pathTitle', { host })} closeLabel={t('pathCancel')} onClose={onClose}>
      <form className={css.path} onSubmit={confirm}>
        <Input autoFocus aria-label={t('pathLabel')} value={path} onChange={edit} spellCheck={false} />
        {failure === undefined ? null : <span className={css.refusal} role="alert">{failure}</span>}
        <span className={css.pathActions}>
          <Button variant="outline" onClick={onClose}>{t('pathCancel')}</Button>
          <Button variant="primary" type="submit" disabled={isWaiting || path.trim() === ''}>{t('pathUse')}</Button>
        </span>
      </form>
    </Modal>
  )
}
