/** In the line that says a turn failed because nobody is signed in: a terminal with the sign-in left at its prompt. */
import { useCallback } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { AgentSessionsService } from '@openatelier/chat-agent-sessions/client/service'

/** What the plugin gives the action. */
export interface SignInInjected {
  readonly hooks: { readonly entries: AgentSessionsService['sessions']; readonly agents: AgentSessionsService['agents'] }
  /** Whether a terminal can hold the line at its prompt. */
  readonly canOffer: (line: string) => boolean
  /** Open a terminal beside the conversation with the line at its prompt, which the user submits. */
  readonly offer: (session: SessionId, line: string) => void
}

/** Props of the action. */
export type SignInActionProps =
  PropsRuntime<'conversation.chat.turn-error.actions'> & InjectFace<SignInInjected> & PropsLocale<'oaOpenBridge'>

/**
 * Offer to sign in to the account the conversation runs on.
 * @param props - why the turn failed, its conversation and the terminal.
 * @returns the button, or nothing where signing in does not help or it is not certain how it is done.
 */
export function SignInAction({ sessionId, code, useEntries, useAgents, canOffer, offer, t }: SignInActionProps) {
  const entry = useEntries(entries => entries.get(sessionId))
  const line = useAgents(agents => agents.find(({ id }) => id === entry?.agentId)
    ?.suppliers.find(({ id }) => id === entry?.supplierId)?.signIn)
  const press = useCallback(() => { if (line !== undefined) offer(sessionId, line) }, [offer, sessionId, line])
  if (code !== 'login-required' || line === undefined || !canOffer(line)) return null
  return <button type="button" title={line} data-oa-ending="signIn" onClick={press}>{t('signIn')}</button>
}
