/** Under a message of the user: going back to before it, and going on from it in another conversation. */
import { useCallback, type ReactNode } from 'react'
import { IconBranchOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentEntry, MessageId, SessionEntry } from '@openatelier/agent-contracts/public'
import { brandString } from '@deepseek-ai/dsh-brand'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { canGoOnFrom } from '../directory/origins.ts'
import { scopesOf } from '../directory/history.ts'
import css from './History.module.css'

/** What the plugin gives the actions of one conversation's messages. */
export interface MessageActionsInjected {
  readonly hooks: {
    readonly entries: HostObservable<ReadonlyMap<SessionId, SessionEntry>>
    readonly agents: HostObservable<readonly AgentEntry[]>
  }
  /** Let the user choose how far back to go. */
  readonly rewind: (session: SessionId, to: MessageId) => void
  /** Open a blank conversation that takes everything up to this message and its answer along. */
  readonly goOn: (session: SessionId, until: MessageId) => Promise<void>
}

/** Props of the actions. */
export type MessageActionsProps = PropsRuntime<'conversation.chat.user-actions'> & InjectFace<MessageActionsInjected> & PropsLocale<'oaAgentSessions'>

/**
 * Draw what a message offers now; a conversation of DSH's own has none of it.
 * @param props - the message, its conversation and what can be done.
 * @returns the buttons.
 */
export function MessageActions({ sessionId, messageId, useEntries, useAgents, rewind, goOn, t }: MessageActionsProps): ReactNode {
  const entry = useEntries(entries => entries.get(sessionId))
  const canGoOn = useAgents(agents => agents.some(agent => canGoOnFrom(agent, entry)))
  // The transcript hands on the directory's own id.
  const message = brandString<MessageId>(messageId)
  const back = useCallback(() => { rewind(sessionId, message) }, [rewind, sessionId, message])
  const on = useCallback(() => {
    goOn(sessionId, message).catch((error: unknown) => { console.warn('[agent-sessions] no conversation was opened to go on in', error) })
  }, [goOn, sessionId, message])
  return <>
    {scopesOf(entry).length > 0 && <Tooltip label={t('rewind.action')} side="bottom">
      <button type="button" className={css.action} aria-label={t('rewind.action')} onClick={back}><Icon name="lucide/rotate-ccw" size={14} /></button>
    </Tooltip>}
    {canGoOn && <Tooltip label={t('goOn.action')} side="bottom">
      <button type="button" className={css.action} aria-label={t('goOn.action')} onClick={on}><IconBranchOutlineRegular /></button>
    </Tooltip>}
  </>
}
