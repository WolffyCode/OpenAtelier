/** A remark the agent makes beside its reply, such as a limit coming close, as a row of the conversation. */
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Who goes on with a conversation from a line on, and with how much of it. */
export interface MoveTold {
  /** The CLI's icon in the agent catalog. */
  readonly icon?: string
  /** Agent and model, before and after. */
  readonly from: string
  readonly to: string
  /** How many entries of the conversation it was given, as text. */
  readonly itemCount: number
  /** Older ones were left out. */
  readonly isShortened: boolean
}

/** What the agent says. */
export interface AgentNotice {
  readonly id: string
  readonly severity: 'info' | 'warning' | 'error'
  /** What it says still goes on. */
  readonly isOngoing?: true
  readonly title: string
  /** More about it, or empty. */
  readonly description: string
  /** Long text that opens under the line, such as what a compaction kept. */
  readonly detail?: string
  readonly isPlan?: true
  /** Drawn as a line across the conversation, for what changes from here on. */
  readonly divider?: 'origin' | 'rewind' | 'model' | 'move' | 'moving'
  /** For `model`: the icon of the CLI it was with then, in the agent catalog. */
  readonly icon?: string
  /** For `move`: who went on from here. */
  readonly move?: MoveTold
  /** It came to nothing, so there is nothing to show any more. */
  readonly isGone?: true
  /** From now on it stands where this is told, and no longer where it was told first. */
  readonly isPlacedHere?: true
  /** The conversation it is about, which it leads to. */
  readonly opens?: SessionId
}

/** Told only within the window, so it is no part of DSH's stored events. */
export const NOTICE_EVENT = 'oa-agent/notice'
/** The same remark as it reads now. */
export const NOTICE_CHANGE_EVENT = 'oa-agent/notice-change'

interface WindowEvent { readonly type: string; readonly data: unknown }

function noticeOf({ type, data }: WindowEvent): AgentNotice | undefined {
  return type === NOTICE_EVENT || type === NOTICE_CHANGE_EVENT ? data as AgentNotice : undefined
}

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** A remark of a directory agent. */
    'agent-notice': AgentNotice
  }
}

function isFirst({ type }: Pick<WindowEvent, 'type'>): boolean {
  return type === NOTICE_EVENT
}

/** Places a remark where it was made; it stays in sight when the work around it is folded. */
export const noticeDefinition: ConversationNodeDefinition<AgentNotice & { readonly seq: number }> = {
  kind: 'agent-notice',
  target: 'chat',
  match: (event) => {
    const notice = noticeOf(event)
    if (notice === undefined) return null
    return { id: notice.id, role: isFirst(event) ? 'start' : 'update', exclusive: true }
  },
  start: (_context, { event }) => {
    const notice = noticeOf(event)
    if (notice === undefined) throw /* plain-error: The match above lets no other event in. */ new Error(`agent-notice requires ${NOTICE_EVENT}`)
    return { ...notice, seq: event.seq }
  },
  update: (context, { event }) => {
    const notice = noticeOf(event)
    if (notice === undefined) return context.state
    return { ...notice, seq: notice.isPlacedHere === true ? event.seq : context.state.seq }
  },
  buildViewNode: (context) => {
    if (context.state === undefined || context.state.isGone === true) {
      // The conversation lets nothing it drew be taken away, only hidden.
      const drawn = context.current.get('chat')
      return drawn == null ? null : { ...drawn, visibility: 'hidden' }
    }
    const { seq, ...data } = context.state
    return {
      key: context.key, id: context.id, kind: 'agent-notice', target: 'chat', anchorSeq: seq,
      location: context.start?.location ?? { kind: 'unresolved' }, groupTree: 'turn', visibility: 'visible', data,
    }
  },
}
