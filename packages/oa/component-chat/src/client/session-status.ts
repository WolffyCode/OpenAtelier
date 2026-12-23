/**
 * What a conversation is doing, worked out once from DSH's Session status table (`ctx.uiSession.sessionStatus`) for its
 * chat tabs' chips and frames (K9). The chat notices (E6, `notices.ts`) follow the same table, so the two never disagree.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionStatus, SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session-status/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { TabActivity } from '@openatelier/canvas/client/contract'
import { toDshSessionId } from '@openatelier/chat-content-embedded/session-ids'

/** What a Session's activity is worked out from: its row of DSH's Session status table. */
export interface SessionActivityFacts {
  readonly running: SessionStatus['running']
  /** Only whether a request waits on the user counts, not which. */
  readonly pendingInteraction: object | undefined
  readonly completionUnread: boolean
  readonly completionFailed: boolean
}

/**
 * A Session's activity by S7's order: an error first, then waiting on the user (a permission or a question with choices,
 * both 「等你批准」 this phase), then a reply not yet seen, then running.
 * @param status - its row of the table.
 * @param runningSince - when its turn started.
 * @returns the activity; undefined while it is idle.
 */
export function activityOf(status: SessionActivityFacts | undefined, runningSince: number | undefined): TabActivity | undefined {
  if (status === undefined) return undefined
  if (status.completionFailed) return { kind: 'error' }
  if (status.pendingInteraction !== undefined) return { kind: 'approval' }
  if (status.completionUnread) return { kind: 'replied' }
  if (status.running === true && runningSince !== undefined) return { kind: 'running', since: runningSince }
  return undefined
}

function sameActivity(left: TabActivity | undefined, right: TabActivity | undefined): boolean {
  if (left === undefined || right === undefined) return left === right
  if (left.kind === 'running' && right.kind === 'running') return left.since === right.since
  return left.kind === right.kind
}

/** The activity of every Session this window knows. */
export class SessionStatusModel {
  /** Keep the start while a running tab is unloaded or waiting for its timeline. */
  private readonly runningSince = new Map<SessionId, number>()
  private readonly sources = new Map<SessionId, HostObservable<TabActivity | undefined>>()
  private readonly listeners = new Set<() => void>()
  private activities: ReadonlyMap<SessionId, TabActivity> = new Map()

  /**
   * @param table - DSH's Session status table.
   * @param now - the clock to use until the turn reports its start.
   * @param starts - start times from the active turns.
   */
  constructor(
    private readonly table: HostObservable<SessionStatusSnapshot>,
    private readonly now: () => number,
    private readonly starts: HostObservable<Pick<ReadonlyMap<SessionId, number>, 'get'>>,
  ) {}

  /**
   * What a conversation is doing.
   * @param sessionId - the conversation's Session.
   * @returns its activity, the same observable for the same Session.
   */
  statusOf(sessionId: OaSessionId): HostObservable<TabActivity | undefined> {
    const id = toDshSessionId(sessionId)
    const known = this.sources.get(id)
    if (known !== undefined) return known
    const source: HostObservable<TabActivity | undefined> = {
      getSnapshot: () => this.activities.get(id),
      subscribe: (listener) => {
        this.listeners.add(listener)
        return () => { this.listeners.delete(listener) }
      },
    }
    this.sources.set(id, source)
    return source
  }

  /**
   * Keep following the table, so a running time starts when the Session starts, whether a tab shows it or not.
   * @returns the disposer.
   */
  follow(): () => void {
    const release = this.table.subscribe(() => { this.update() })
    const stopTimes = this.starts.subscribe(() => { this.update() })
    this.update()
    return () => {
      stopTimes()
      release()
      this.runningSince.clear()
      this.activities = new Map()
    }
  }

  private update(): void {
    const table = this.table.getSnapshot()
    const starts = this.starts.getSnapshot()
    for (const id of this.runningSince.keys()) {
      if (table.get(id)?.running !== true) this.runningSince.delete(id)
    }
    const next = new Map<SessionId, TabActivity>()
    for (const [id, status] of table) {
      if (status.running === true) this.runningSince.set(id, starts.get(id) ?? this.runningSince.get(id) ?? this.now())
      const activity = activityOf(status, this.runningSince.get(id))
      if (activity === undefined) continue
      const previous = this.activities.get(id)
      next.set(id, previous !== undefined && sameActivity(previous, activity) ? previous : activity)
    }
    const isChanged = next.size !== this.activities.size || [...next].some(([id, activity]) => this.activities.get(id) !== activity)
    this.activities = next
    if (!isChanged) return
    for (const listener of [...this.listeners]) listener()
  }
}
