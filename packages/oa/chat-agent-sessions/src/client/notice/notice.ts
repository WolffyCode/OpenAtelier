/** A remark the agent makes beside its reply, such as a limit coming close, as a row of the conversation. */
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'

/** What the agent says. */
export interface AgentNotice {
  readonly id: string
  readonly severity: 'info' | 'warning' | 'error'
  readonly title: string
  /** More about it, or empty. */
  readonly description: string
}

/** Told only within the window, so it is no part of DSH's stored events. */
export const NOTICE_EVENT = 'oa-agent/notice'

function noticeOf({ type, data }: { readonly type: string; readonly data: unknown }): AgentNotice | undefined {
  return type === NOTICE_EVENT ? data as AgentNotice : undefined
}

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** A remark of a directory agent. */
    'agent-notice': AgentNotice
  }
}

/** Places a remark where it was made; it stays in sight when the work around it is folded. */
export const noticeDefinition: ConversationNodeDefinition<AgentNotice & { readonly seq: number }> = {
  kind: 'agent-notice',
  target: 'chat',
  match: (event) => {
    const notice = noticeOf(event)
    return notice === undefined ? null : { id: notice.id, role: 'start', exclusive: true }
  },
  start: (_context, { event }) => {
    const notice = noticeOf(event)
    if (notice === undefined) throw /* plain-error: The match above lets no other event in. */ new Error(`agent-notice requires ${NOTICE_EVENT}`)
    return { ...notice, seq: event.seq }
  },
  update: context => context.state,
  buildViewNode: (context) => {
    if (context.state === undefined) return null
    const { seq, ...data } = context.state
    return {
      key: context.key, id: context.id, kind: 'agent-notice', target: 'chat', anchorSeq: seq,
      location: context.start?.location ?? { kind: 'unresolved' }, groupTree: 'turn', visibility: 'visible', data,
    }
  },
}
