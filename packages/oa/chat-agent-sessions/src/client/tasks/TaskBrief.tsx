/** The sender above an incoming message, or the origin of an ordinary subagent instruction. */
import { AgentMark } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime, SlotMap } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionEntry } from '@openatelier/agent-contracts/public'
import type { NoticeInjected } from '../notice/NoticeRow.tsx'
import type { AgentNotice } from '../notice/notice.ts'
import { isTaskSource } from '../transcript/transcript.ts'
import notice from '../notice/NoticeRow.module.css'
import css from './TaskBrief.module.css'

type Sender = Pick<AgentNotice, 'title' | 'opens'>
type Entries = ReadonlyMap<SessionId, SessionEntry>

/** The same directory and navigation used by child notifications. */
export interface TaskBriefInjected extends NoticeInjected {
  readonly hooks: { readonly entries: HostObservable<Entries> }
}

/** Props of the line. */
export type TaskBriefProps = Pick<PropsRuntime<'conversation.chat.user.before'>, 'sessionId'> & PropsLocale<'oaPills'>
  & InjectFace<TaskBriefInjected> & { readonly matched: true | Sender }

const MARK_PX = 14

/**
 * Tell agent messages from ordinary user messages.
 * @param owner - the message's source.
 * @returns the sender, true for a task without a sender, or null for a user's message.
 */
export function selectTaskBrief({ source }: Pick<SlotMap['conversation.chat.user.before']['owner'], 'source'>): true | Sender | null {
  if (!isTaskSource(source)) return null
  return source.sender ?? true
}

function senderName(entries: Entries, id: SessionId, fallback: string): string | undefined {
  const entry = entries.get(id)
  if (!entry) return undefined
  const name = entry.title.trim() || fallback
  for (const [other, session] of entries) {
    if (other !== id && session.title.trim() === name) return `${name} · ${id.slice(-6)}`
  }
  return name
}

/**
 * Draw the line. The message below it goes across the conversation, as nobody typed it here.
 * @param props - the receiving conversation, sender, directory and copy.
 * @returns the line.
 */
export function TaskBrief({ sessionId, matched, useEntries, show, t }: TaskBriefProps) {
  const sender = matched === true ? undefined : matched
  const opens = sender?.opens
  const name = useEntries(entries => sender?.opens === undefined ? undefined : senderName(entries, sender.opens, sender.title))
  const label = sender === undefined ? t('task.brief') : t('task.sender', { title: name ?? sender.title })
  return <div className={css.brief} data-oa-task-brief="">
    {sender === undefined && <AgentMark sessionId={sessionId} size={MARK_PX} />}
    {name !== undefined && opens !== undefined && <AgentMark sessionId={opens} size={MARK_PX} />}
    {name === undefined || opens === undefined ? label : (
      <button type="button" className={notice.child} onClick={() => { void show(opens) }}>{label}</button>
    )}
  </div>
}
