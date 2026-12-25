/** Keeps a conversation whose CLI the user removed from being written to: it can be read, and goes on once the CLI is back. @module */
import { useEffect } from 'react'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionEntry } from '@openatelier/agent-contracts/public'
import type { ModelsView } from './models-model.ts'

/** What the plugin gives one conversation. */
export interface RemovedLockInjected {
  readonly sessionId: SessionId
  readonly hooks: {
    readonly view: HostObservable<ModelsView>
    /** The conversations of every agent but DeepSeek's. */
    readonly entries: HostObservable<ReadonlyMap<SessionId, SessionEntry>>
  }
  /** Keep anything from being sent, saying why in the empty composer. @returns lets it be sent again. */
  readonly block: (reason: string) => () => void
}

/** Props of the lock. */
export type RemovedLockProps = PropsRuntime<'conversation.input.dock'> & InjectFace<RemovedLockInjected> & PropsLocale<'oaModels'>

/**
 * Lock the composer while the conversation's CLI is removed. One that is not an agent's is DeepSeek's, a blank one nobody's.
 * @param props - the settings and the conversation.
 * @returns nothing to draw.
 */
export function RemovedLock({ sessionId, useView, useEntries, useSession, block, t }: RemovedLockProps) {
  const removed = useView(view => view.removed)
  const entry = useEntries(entries => entries.get(sessionId))
  const isBlank = useSession(session => session.blank)
  const isDeepSeeks = entry === undefined && !isBlank
  const gone = removed.find(({ id, kind }) => (isDeepSeeks ? kind === 'deepseek' : id === entry?.agentId))
  const reason = gone === undefined ? undefined : t('conversation.removed', { name: gone.name })
  useEffect(() => reason === undefined ? undefined : block(reason), [block, reason])
  return null
}
