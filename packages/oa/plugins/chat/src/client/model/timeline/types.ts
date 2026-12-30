import type {
  AgentStreamEvent, AgentStreamMessage, FetchAgentTimelineCursor, FetchAgentTimelinePayload,
  RemoteError, SessionOutboundMessage,
} from '@openatelier/contracts-backend'

export type LiveItem = AgentStreamMessage | Extract<SessionOutboundMessage, { type: 'agent.timeline.rewind' }>

export type TurnEnd = Extract<AgentStreamEvent, { type: 'turn_completed' | 'turn_canceled' | 'turn_failed' }>

/** Keep native pages and events intact. The view alone projects them into rows. */
export interface TimelineState {
  pages: readonly FetchAgentTimelinePayload[]
  live: readonly LiveItem[]
  cursor: FetchAgentTimelineCursor | null
  syncing: boolean
  error: RemoteError | null
  running: boolean
  turn: AgentStreamEvent | null
  turnId?: string
  /** How each turn ended while this window watched, by turn. History does not say. */
  ended: Readonly<Record<string, TurnEnd>>
  older: { loading: boolean; error: RemoteError | null }
}

export interface TimelineCommands {
  loadOlder(): Promise<void>
  /** Retry a failed read without replaying a write. */
  retry(): Promise<void>
}
