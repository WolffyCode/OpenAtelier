/** Above each finished turn of a conversation that more than one agent or connection took part in: who answered it. */
import { TurnProcessNodeView, type ChatNodeViewProps } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { HostObservable, InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentEntry, Seat, SessionEntry } from '@openatelier/agent-contracts/public'
import { CliMark } from '@openatelier/ui-brand/client/icons'
import type { PlannedMove } from '../service.ts'
import { modelName } from './model-name.ts'
import css from './TurnHeader.module.css'

/** What the plugin gives the line. */
export interface TurnHeaderInjected {
  readonly hooks: {
    readonly authors: HostObservable<ReadonlyMap<SessionId, ReadonlyMap<number, Seat>>>
    readonly entries: HostObservable<ReadonlyMap<SessionId, SessionEntry>>
    /** Every agent, with the removed ones. */
    readonly known: HostObservable<readonly AgentEntry[]>
    readonly moves: HostObservable<ReadonlyMap<SessionId, PlannedMove>>
  }
}

/** Props of the line. */
export type TurnHeaderProps = ChatNodeViewProps<'turn-process'> & InjectFace<TurnHeaderInjected>

const MARK_PX = 14

/**
 * Tell whether a conversation was with more than one agent or connection.
 * @param entry - the conversation.
 * @returns whether its turns have to say who answered them.
 */
export function hasMoved(entry: SessionEntry | undefined): boolean {
  const segments = entry?.segments ?? []
  return segments.length > 1 || segments.some(({ suppliers }) => suppliers.length > 1)
}

/**
 * Draw how long a turn took, after who answered it where that is not always the same one.
 * @param props - the turn, and what is known of the conversation.
 * @returns the line, or nothing for a turn without one.
 */
export function TurnHeader({ useAuthors, useEntries, useKnown, useMoves, ...props }: TurnHeaderProps) {
  const { node, sessionId } = props
  const author = useAuthors(authors => authors.get(sessionId)?.get(node.data.turn))
  const agent = useKnown(known => known.find(({ id }) => id === author?.agentId))
  const isMoved = useEntries(entries => hasMoved(entries.get(sessionId)))
  const isLeaving = useMoves(moves => moves.get(sessionId)?.phase === 'leaving')
  const line = <TurnProcessNodeView {...props} />
  const turn = node.location.kind === 'turn' || node.location.kind === 'step' ? node.location.turn : undefined
  const hasLine = turn?.status === 'closed' && turn.end?.data.reason.kind !== 'error'
  if (!hasLine || author === undefined || !isMoved && !isLeaving) return line
  return <div className={css.header} data-oa-author={author.agentId}>
    <span className={css.author}>
      <CliMark cliId={agent?.icon ?? agent?.id} size={MARK_PX} />
      <b>{modelName(agent, author.modelId) ?? agent?.label}</b>
    </span>
    {line}
  </div>
}
