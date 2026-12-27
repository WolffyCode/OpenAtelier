/** Branch at a finished reply or capture the conversation as it streams. */
import { useCallback, useRef, useState } from 'react'
import { IconBranchOutlineRegular, Menu, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ForkBoundary, SessionEntry } from '@openatelier/agent-contracts/public'
import { Icon } from '@openatelier/ui-brand/client/icons'
import css from './History.module.css'

/** Session data shared by the two action slots. */
export interface ForkInjected {
  readonly hooks: {
    readonly entries: HostObservable<ReadonlyMap<SessionId, SessionEntry>>
    readonly replies: HostObservable<ReadonlyMap<SessionId, ReadonlyMap<string, ForkBoundary>>>
  }
  readonly fork: (session: SessionId, workspace: boolean, boundary?: ForkBoundary) => Promise<void>
}

type Actions = PropsRuntime<'conversation.chat.assistant-actions'>
  & InjectFace<ForkInjected> & PropsLocale<'oaAgentSessions'>

/**
 * @param props - A reply identified by the transcript, or the running conversation above its input.
 * @returns The two destinations when this conversation can branch.
 */
export function ForkAction(props: Actions) {
  const { sessionId, useEntries, useReplies, fork, t, messageId } = props
  const allowed = useEntries(entries => entries.get(sessionId)?.actions.includes('fork'))
  const boundary = useReplies(replies => replies.get(sessionId)?.get(messageId))
  if (!allowed || !boundary) return null
  return <ForkButton sessionId={sessionId} fork={fork} boundary={boundary} t={t} />
}

/** The same destinations for a saved reply and for the running turn above the input. */
export function ForkButton({ sessionId, fork, boundary, t }: PropsLocale<'oaAgentSessions'> & {
  readonly sessionId: SessionId
  readonly fork: ForkInjected['fork']
  readonly boundary?: ForkBoundary
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const anchor = useRef<HTMLButtonElement>(null)
  const toggle = useCallback(() => { setOpen(value => !value) }, [])
  const close = useCallback(() => { setOpen(false) }, [])
  const select = useCallback((id: string) => {
    close()
    setBusy(true)
    setFailure('')
    fork(sessionId, id === 'workspace', boundary).catch((error: unknown) => {
      setOpen(true)
      setFailure(error instanceof Error ? error.message : t('fork.failed'))
    }).finally(() => { setBusy(false) })
  }, [close, fork, sessionId, boundary, t])
  return <>
    <Menu open={open} onClose={close} onSelect={select} portal anchorRef={anchor} side="top" autoFocus
      listClassName={css.forkMenu} minWidth={178} anchor={<Tooltip label={t('goOn.action')} side="bottom">
        <button type="button" ref={anchor} className={css.action} disabled={busy} aria-haspopup="menu" aria-expanded={open}
          aria-label={t('goOn.action')} onClick={toggle}><IconBranchOutlineRegular /></button>
      </Tooltip>} items={[
        { id: 'tab', label: t('fork.tab'), icon: <Icon name="lucide/git-branch" size={14} /> },
        { id: 'workspace', label: t('fork.workspace'), icon: <Icon name="lucide/folder-plus" size={14} /> },
      ]} footer={failure ? [{ type: 'hint', id: 'error', text: failure }] : []} />
  </>
}
