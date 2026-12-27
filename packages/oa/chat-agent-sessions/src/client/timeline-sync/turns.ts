/** Terminal evidence belongs to one viewed conversation, not to a global status cache. */
import type {
  AgentSnapshotPayload, AgentStreamEvent, AgentTimelineItem, FetchAgentTimelinePayload, KernelStatus, ProviderSubagentListPayload,
} from '@openatelier/backend-contract'

type Entry = FetchAgentTimelinePayload['entries'][number]
type Metrics = NonNullable<Entry['turnMetrics']>
type Lifecycle = Extract<AgentStreamEvent, { type: 'turn_started' | 'turn_failed' | 'turn_completed' | 'turn_canceled' | 'usage_updated' }>
type Failure = { kind: 'error'; reason: string; original?: string }
type Outcome = Failure | { kind: 'completed' | 'unknown' | 'running' | 'aborted' } | { kind: 'interrupted'; disconnected: boolean }

/** Facts needed for the header and footer of one contiguous run. */
export type TurnOutcome = Outcome & { metrics?: Metrics | undefined; startedAt?: number | undefined; endedAt?: number | undefined }

const failurePrefix = '[System Error] '

/**
 * @param item - A source row before text coalescing.
 * @returns The daemon's error, never a provider reply that quotes the same prefix.
 */
export function systemFailure(item: AgentTimelineItem): Failure | undefined {
  if (item.type !== 'assistant_message' || item.messageId !== undefined || !item.text.startsWith(failurePrefix)) return undefined
  return failure(item.text.slice(failurePrefix.length))
}

function failure(text: string): Failure {
  const at = text.indexOf('\n\n')
  if (at < 0) return { kind: 'error', reason: text }
  return { kind: 'error', reason: text.slice(0, at), original: text.slice(at + 2) }
}

/** The last snapshot owns liveness; a connection loss alone never closes a turn. */
export class TurnLog {
  private active: AgentSnapshotPayload['activeTurn']
  private state: KernelStatus['state'] | undefined
  private opened: string | undefined
  private readonly disconnected = new Set<string>()
  private readonly observed = new Map<string, { end?: Outcome; metrics?: Metrics | undefined; startedAt?: number; endedAt?: number }>()

  /** @param agent - Current conversation snapshot from the list owner. */
  snapshot(agent: Partial<Pick<AgentSnapshotPayload, 'activeTurn' | 'archivedAt' | 'status'>>): void {
    if (agent.archivedAt || agent.status === 'closed') {
      this.opened = undefined
      this.active = undefined
      return
    }
    this.active = agent.activeTurn
  }

  /** @param turnId - Id of a newly delivered live prompt, never one read back from history. */
  prompt(turnId: string): void {
    if (!this.observed.get(turnId)?.end) this.opened = turnId
  }

  /** @param state - Connection state observed by this window. */
  connection(state: KernelStatus['state']): void {
    if (state !== 'online') {
      const id = this.opened ?? this.active?.turnId
      if (id && this.state === 'online') this.disconnected.add(id)
      this.opened = undefined
    }
    this.state = state
  }

  /**
   * @param event - A lifecycle event, separate from the sequenced rows.
   * @param timestamp - Its original timestamp when available.
   */
  record(event: Lifecycle, timestamp?: string): void {
    const id = event.turnId ?? this.opened ?? this.active?.turnId
    if (!id) return
    const turn = this.observed.get(id) ?? {}
    this.observed.set(id, turn)
    if (event.type === 'turn_started') {
      this.prompt(id)
      if (timestamp) turn.startedAt = Date.parse(timestamp)
      return
    }
    if (event.type === 'usage_updated') return
    if (this.opened === id) this.opened = undefined
    if (timestamp) turn.endedAt = Date.parse(timestamp)
    if (event.type === 'turn_failed') {
      const parts = [event.error]
      if (event.code) parts.push(`code: ${event.code}`)
      if (event.diagnostic && event.diagnostic !== event.error) parts.push(event.diagnostic)
      turn.end = failure(parts.join('\n\n'))
    } else if (event.type === 'turn_canceled') {
      turn.end = { kind: 'aborted' }
    } else {
      turn.end = { kind: 'completed' }
      turn.metrics = event.metrics
    }
  }

  /**
   * @param rows - All rows of one turn, including trailing untagged tools and failures.
   * @param task - A CLI task owns a single turn whose status comes only from its descriptor.
   * @param followed - A later run already exists; a lagging snapshot cannot keep an earlier run open.
   * @returns The strongest evidence for this turn, independent of unrelated turns in the session.
   */
  resolve(rows: readonly Entry[], task?: ProviderSubagentListPayload['subagents'][number], followed = false): TurnOutcome {
    const id = rows.find(row => row.turnId !== undefined)?.turnId
    const observed = id === undefined ? undefined : this.observed.get(id)
    const metrics = rows.findLast(row => row.turnMetrics?.length)?.turnMetrics ?? observed?.metrics
    const times = { metrics, startedAt: observed?.startedAt, endedAt: observed?.endedAt }
    const error = rows.map(row => systemFailure(row.item)).find(value => value !== undefined)
    if (task) {
      const timing = { startedAt: Date.parse(task.createdAt), endedAt: Date.parse(task.updatedAt) }
      switch (task.status) {
        case 'running': return { kind: 'running', startedAt: timing.startedAt }
        case 'failed': return { ...timing, ...error ?? { kind: 'error', reason: '' } }
        case 'canceled': return { ...timing, kind: 'aborted' }
        case 'completed': return { ...timing, kind: 'completed' }
      }
    }
    // Live prompts precede the active snapshot; its idle successor can precede the terminal event.
    if (!followed && id !== undefined && !observed?.end && (this.active?.turnId === id || this.opened === id)) {
      const startedAt = this.active?.turnId === id && this.active.startedAt ? Date.parse(this.active.startedAt) : times.startedAt
      return { kind: 'running', startedAt }
    }
    if (error) return { ...times, ...error }
    if (observed?.end) return { ...times, ...observed.end }
    if (metrics?.length) return { ...times, kind: 'completed' }
    if (id === undefined) return { kind: 'unknown' }
    // Cancellation and a daemon restart leave the same tagged history without a footer.
    return { ...times, kind: 'interrupted', disconnected: this.disconnected.has(id) }
  }
}
