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

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /** Told only for the directory's Sessions, whose log is made in the window. */
    'oa-agent/notice': AgentNotice
  }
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
  match: event => event.type === 'oa-agent/notice' ? { id: event.data.id, role: 'start', exclusive: true } : null,
  start: (_context, { event }) => {
    if (event.type !== 'oa-agent/notice') {
      throw /* plain-error: The match above lets no other event in. */ new Error('agent-notice requires oa-agent/notice')
    }
    return { ...event.data, seq: event.seq }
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
