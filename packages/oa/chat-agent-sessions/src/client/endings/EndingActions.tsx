/**
 * In the line that says the last turn failed or was cut off: what gets the conversation going again. Nothing here sends the
 * user's words once more; that is up to them.
 */
import { useCallback } from 'react'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ComposerBlock } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentEntry, SessionEntry } from '@openatelier/agent-contracts/public'
import { canGoOnFrom } from '../directory/origins.ts'
import type { PlannedMove } from '../service.ts'
import { useAction } from '../action.tsx'
import { isTaskSession } from '../tasks/tasks.ts'

/** What the user can do about the way a turn ended. */
export type EndingAction = 'another' | 'back' | 'goOn' | 'compact'

/** What the plugin gives the actions of one conversation. */
export interface EndingActionsInjected {
  readonly hooks: {
    readonly entries: HostObservable<ReadonlyMap<SessionId, SessionEntry>>
    readonly agents: HostObservable<readonly AgentEntry[]>
    /** Why nothing can be sent now, which is said in the composer's place with the way out of it. */
    readonly block: HostObservable<ComposerBlock | undefined>
    /** Which conversations go to somebody else with their next message. */
    readonly moves: HostObservable<ReadonlyMap<SessionId, PlannedMove>>
  }
  /** Who the conversation was with before, by name; undefined for one that never moved. */
  readonly formerOf: (entry: SessionEntry | undefined) => string | undefined
  /** Carry one out; rejects when it could not be. */
  readonly act: (session: SessionId, action: EndingAction) => Promise<void>
}

/** Props of the actions. */
export type EndingActionsProps =
  PropsRuntime<'conversation.chat.turn-error.actions'> & InjectFace<EndingActionsInjected> & PropsLocale<'oaAgentSessions'>

/** Props of the action after a reply that was cut off. */
export type GoOnWritingProps =
  PropsRuntime<'conversation.chat.turn-max-tokens.actions'> & Pick<EndingActionsInjected, 'act'> & PropsLocale<'oaAgentSessions'>

/**
 * Tell what helps after a turn failed.
 * @param code - why it failed.
 * @returns the action, or undefined where only something outside the conversation helps.
 */
export function actionFor(code: string | undefined): EndingAction | undefined {
  if (code === 'usage-limit') return 'another'
  return code === 'context-full' ? 'compact' : undefined
}

/**
 * Have a reply that was cut off go on.
 * @param props - its conversation and what can be done.
 * @returns the button.
 */
export function GoOnWriting({ sessionId, act, t }: GoOnWritingProps) {
  const { run, isBusy, failure } = useAction()
  const press = useCallback(() => { run(() => act(sessionId, 'goOn')) }, [run, act, sessionId])
  return <button type="button" disabled={isBusy} title={failure} data-oa-ending="goOn" onClick={press}>{t('ending.goOn')}</button>
}

/**
 * Draw what helps after a failed turn.
 * @param props - why the turn ended, its conversation and what can be done.
 * @returns the button, or nothing.
 */
export function EndingActions({
  sessionId, code, useEntries, useAgents, useBlock, useMoves, formerOf, act, t,
}: EndingActionsProps) {
  const action = actionFor(code)
  const entry = useEntries(entries => entries.get(sessionId))
  const hasAnother = useAgents(agents => agents.some(agent => agent.id !== entry?.agentId && canGoOnFrom(agent, entry)))
  const isBlocked = useBlock(block => block !== undefined)
  // The composer says so then, and has the message.
  const isLeaving = useMoves(moves => moves.has(sessionId))
  const { run, isBusy, failure } = useAction()
  const press = useCallback(() => {
    if (action !== undefined) run(() => act(sessionId, action))
  }, [run, act, sessionId, action])
  const former = formerOf(entry)
  const goBack = useCallback(() => { run(() => act(sessionId, 'back')) }, [run, act, sessionId])
  // Whoever took over cannot go on, and the one before still could.
  if (code === 'usage-limit' && former !== undefined && !isLeaving && !isBlocked && !isTaskSession(sessionId)) {
    return <button type="button" disabled={isBusy} title={failure} data-oa-ending="back" onClick={goBack}>{t('ending.back', { name: former })}</button>
  }
  // Nothing can be said to a subagent that is only looked at.
  if (action === undefined || isLeaving || isBlocked || isTaskSession(sessionId) || (action === 'another' && !hasAnother)) return null
  return <button type="button" disabled={isBusy} title={failure} data-oa-ending={action} onClick={press}>{t(`ending.${action}`)}</button>
}
