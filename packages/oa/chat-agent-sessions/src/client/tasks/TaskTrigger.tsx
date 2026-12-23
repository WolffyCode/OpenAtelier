/** What began a turn of a conversation DSH runs itself: in a subagent's, what its main conversation gave it to do. */
import { AgentMark, UserMessageBubble } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { TurnTriggerNodeView, type ChatNodeViewProps } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { HostObservable, InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { writtenContent } from '@deepseek-ai/dsh-subagent/agent-message-text'
import css from './TaskBrief.module.css'

/** What the plugin gives the row. */
export interface TaskTriggerInjected {
  readonly hooks: {
    /** The conversation this one works for, when it is a subagent's. */
    readonly parent: HostObservable<SessionId | undefined>
  }
  /** Says that the main conversation gave it. */
  readonly brief: () => string
}

/** Props of the row. */
export type TaskTriggerProps = Pick<ChatNodeViewProps<'turn-trigger'>, 'sessionId' | 'node' | 't'> & InjectFace<TaskTriggerInjected>

const MARK_PX = 14

/**
 * Tell what conversation a subagent's works for.
 * @param summary - what is known of the conversation.
 * @returns the conversation, or undefined for one that is no subagent's: a side conversation also has a parent.
 */
export function mainConversationOf(summary: Pick<SessionSummary, 'origin' | 'parentId'> | undefined): SessionId | undefined {
  return summary?.origin === 'subagent' ? summary.parentId : undefined
}

function senderOf(source: unknown): unknown {
  return typeof source === 'object' && source !== null && 'senderSessionId' in source ? source.senderSessionId : undefined
}

/** @returns what the main conversation wrote, or undefined when it did not write this or wrote more than text. */
function taskIn({ source, content }: TaskTriggerProps['node']['data'], parent: SessionId | undefined): string | undefined {
  if (parent === undefined || senderOf(source) !== parent) return undefined
  const texts = writtenContent(content).map(block => block.type === 'text' ? block.text : undefined)
  return texts.includes(undefined) ? undefined : texts.join('\n\n')
}

/**
 * Draw what the main conversation gave the subagent to do in full, and anything else that began a turn as DSH does.
 * @param props - the row, the conversation it works for, and copy.
 * @returns the row.
 */
export function TaskTrigger({ sessionId, node, useParent, brief, t }: TaskTriggerProps) {
  const task = taskIn(node.data, useParent(parent => parent))
  if (task === undefined) return <TurnTriggerNodeView node={node} t={t} />
  return <div className={css.given}>
    <div className={css.brief} data-oa-task-brief=""><AgentMark sessionId={sessionId} size={MARK_PX} />{brief()}</div>
    <UserMessageBubble data-message-bubble="">{task}</UserMessageBubble>
  </div>
}
