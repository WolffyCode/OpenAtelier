/** Above what a subagent was given to do: that its conversation asked it, not the user. */
import { AgentMark } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime, SlotMap } from '@deepseek-ai/dsh-client-ui-slots/client'
import { isTaskSource } from '../transcript/transcript.ts'
import css from './TaskBrief.module.css'

/** Props of the line. */
export type TaskBriefProps = PropsRuntime<'conversation.chat.user.before'> & PropsLocale<'oaPills'>

const MARK_PX = 14

/**
 * Tell a message of the conversation a subagent works for from one the user wrote.
 * @param owner - the message's source.
 * @returns true for the former, or null.
 */
export function selectTaskBrief({ source }: Pick<SlotMap['conversation.chat.user.before']['owner'], 'source'>): true | null {
  return isTaskSource(source) ? true : null
}

/**
 * Draw the line. The message below it goes across the conversation, as nobody typed it here.
 * @param props - the subagent's conversation and copy.
 * @returns the line.
 */
export function TaskBrief({ sessionId, t }: TaskBriefProps) {
  return <div className={css.brief} data-oa-task-brief=""><AgentMark sessionId={sessionId} size={MARK_PX} />{t('task.brief')}</div>
}
