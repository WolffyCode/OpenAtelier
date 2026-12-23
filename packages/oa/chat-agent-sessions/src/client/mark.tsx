/** Which CLI a conversation runs on, for the mark drawn wherever the conversation speaks of its agent. */
import { useSyncExternalStore, type ComponentType } from 'react'
import type { AgentMarkProps } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentEntry, SessionEntry } from '@openatelier/agent-contracts/public'
import { CliMark } from '@openatelier/ui-brand/client/icons'
import type { AgentChoice } from './service.ts'

/** What says which agent a conversation is with. */
export interface MarkFacts {
  readonly entries: HostObservable<ReadonlyMap<SessionId, SessionEntry>>
  readonly choices: HostObservable<ReadonlyMap<SessionId, AgentChoice>>
  readonly agents: HostObservable<readonly AgentEntry[]>
}

/** The CLI of one conversation, as it changes; its functions stand on their own. */
interface FollowedCli {
  readonly getSnapshot: () => string | undefined
  readonly subscribe: (listener: () => void) => () => void
}

/**
 * Follow the CLI of one conversation.
 * @param facts - the directory's conversations and agents.
 * @param session - the conversation, started or not.
 * @returns the CLI's icon in the agent catalog. A conversation the directory does not hold is the embedded agent's.
 */
export function cliOf({ entries, choices, agents }: MarkFacts, session: SessionId): FollowedCli {
  return {
    getSnapshot: () => {
      const chosen = entries.getSnapshot().get(session)?.agentId ?? choices.getSnapshot().get(session)?.agentId
      const agent = agents.getSnapshot().find(({ id, embedded }) => chosen === undefined ? embedded === true : id === chosen)
      return agent?.icon ?? agent?.id
    },
    subscribe: (listener) => {
      const stops = [entries.subscribe(listener), choices.subscribe(listener), agents.subscribe(listener)]
      return () => { for (const stop of stops) stop() }
    },
  }
}

/**
 * Draw the CLI of any conversation as a line among its steps shows it.
 * @param facts - the directory's conversations and agents.
 * @returns the drawing for `provideAgentMark`.
 */
export function agentMark(facts: MarkFacts): ComponentType<AgentMarkProps> {
  const followed = new Map<string, FollowedCli>()
  const follow = (sessionId: string) => {
    const known = followed.get(sessionId) ?? cliOf(facts, brandString<SessionId>(sessionId))
    followed.set(sessionId, known)
    return known
  }
  return function SessionMark({ sessionId, size }) {
    const { subscribe, getSnapshot } = follow(sessionId)
    return <CliMark cliId={useSyncExternalStore(subscribe, getSnapshot, getSnapshot)} size={size} isQuiet />
  }
}
