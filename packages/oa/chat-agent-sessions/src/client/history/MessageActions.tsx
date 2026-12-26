/** Under a message of the user: going back to before it. */
import { useCallback, type ReactNode } from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { MessageId, SessionEntry } from '@openatelier/agent-contracts/public'
import { brandString } from '@deepseek-ai/dsh-brand'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { scopesOf } from '../directory/history.ts'
import css from './History.module.css'

/** What the plugin gives the actions of one conversation's messages. */
export interface MessageActionsInjected {
  readonly hooks: {
    readonly entries: HostObservable<ReadonlyMap<SessionId, SessionEntry>>
  }
  /** Let the user choose how far back to go. */
  readonly rewind: (session: SessionId, to: MessageId) => void
}

/** Props of the actions. */
export type MessageActionsProps = PropsRuntime<'conversation.chat.user-actions'> & InjectFace<MessageActionsInjected> & PropsLocale<'oaAgentSessions'>

/**
 * Draw what a message offers now; a conversation of DSH's own has none of it.
 * @param props - the message, its conversation and what can be done.
 * @returns the buttons.
 */
export function MessageActions({ sessionId, messageId, useEntries, rewind, t }: MessageActionsProps): ReactNode {
  const entry = useEntries(entries => entries.get(sessionId))
  // The transcript hands on the directory's own id.
  const message = brandString<MessageId>(messageId)
  const back = useCallback(() => { rewind(sessionId, message) }, [rewind, sessionId, message])
  return <>
    {scopesOf(entry).length > 0 && <Tooltip label={t('rewind.action')} side="bottom">
      <button type="button" className={css.action} aria-label={t('rewind.action')} onClick={back}><Icon name="lucide/rotate-ccw" size={14} /></button>
    </Tooltip>}
  </>
}
