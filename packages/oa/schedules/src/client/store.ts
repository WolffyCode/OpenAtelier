/** Client-side schedule list and operations for one host. */
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { createBackendError, proseWithoutKeys, type BackendCalls, type BackendError, type HostBackend } from '@openatelier/backend-contract'
import { heartbeatChanged, visibleSchedules, type Action, type Agents, type Schedule } from './state.ts'

const foregroundAgeMs = 5000
const runGraceMs = 2000
const maxTimeoutMs = 2 ** 31 - 1

type Logs = Pick<Awaited<ReturnType<BackendCalls['schedule.logs']>>, 'runs' | 'error'>
type Operation = {
  [Name in Action | 'create']: { method: Name; args: Parameters<BackendCalls[`schedule.${Name}`]>[0] }
}[Action | 'create']
interface Directory {
  agents: ObservableSnapshot<Agents>
  phase: ObservableSnapshot<'loading' | 'stale' | 'ready'>
}

/** Null schedules mean no list has arrived. A refresh failure leaves the last good rows visible. */
export interface ScheduleState {
  readonly online: boolean
  readonly schedules: readonly Schedule[] | null
  readonly logs: ReadonlyMap<string, Logs>
  readonly error: BackendError | null
  readonly pending: ReadonlyMap<string, Action>
  readonly creating: boolean
}

/** One operation may fail without making the list itself unavailable. */
export type ActionResult =
  | { status: 'ok' | 'offline' | 'busy' }
  | { status: 'failed' | 'unknown'; error: BackendError }

/** One live directory of schedules and heartbeats. */
export interface ScheduleStore extends ObservableSnapshot<ScheduleState> {
  /** Open the list or retry a failed read. */
  refresh(): void
  /** Refresh on returning to the foreground unless the list is fresh. */
  foreground(): void
  /** @param ids - Schedules whose next occurrence is currently on screen, including expanded heartbeats. */
  showing(ids: readonly string[]): void
  /**
   * @param operation - Form submission or row action, using the backend's arguments.
   * @returns A failure belongs to the initiating control. An uncertain creation must not be retried automatically.
   */
  run(operation: Operation): Promise<ActionResult>
}

function failure(error: unknown): BackendError {
  if (error instanceof Error) return error
  return createBackendError({ message: String(error) })
}

/**
 * Keep one computer's schedules current while the conversation directory is connected.
 * @param host - Backend for one computer.
 * @param directory - That computer's conversation snapshots and connection phase.
 * @param signal - Releases subscriptions and the single next-run timer.
 * @returns A store that refreshes from changes, never by polling.
 */
export function createScheduleStore(host: HostBackend, directory: Directory, signal: AbortSignal): ScheduleStore {
  let online = !signal.aborted && directory.phase.getSnapshot() === 'ready'
  let agents = directory.agents.getSnapshot()
  let schedules: readonly Schedule[] | null = null
  let logs = new Map<string, Logs>()
  let error: BackendError | null = null
  const pending = new Map<string, Action>()
  let creating = false
  let lastRead = -Infinity
  let visible = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let reading: { dirty: boolean } | undefined
  let requested = false

  function snapshot(): ScheduleState {
    return {
      online, schedules: schedules && visibleSchedules(schedules, pending), logs, error,
      pending: new Map(pending), creating,
    }
  }
  const state = createSnapshotStore(snapshot())

  function arm() {
    clearTimeout(timer)
    if (!online || error || !visible.size || requested || reading) return
    let earliest = Infinity
    for (const row of state.getSnapshot().schedules ?? []) {
      if (!visible.has(row.id) || row.status !== 'active' || !row.nextRunAt) continue
      const due = Date.parse(row.nextRunAt) + runGraceMs
      if (due > lastRead && due < earliest) earliest = due
    }
    if (!Number.isFinite(earliest)) return
    const delay = earliest - Date.now()
    timer = delay > maxTimeoutMs ? setTimeout(arm, maxTimeoutMs) : setTimeout(refresh, Math.max(0, delay))
  }

  function publish() {
    state.set(snapshot())
    arm()
  }

  async function read() {
    if (!online || reading || !requested) return
    requested = false
    const request = { dirty: false }
    reading = request
    try {
      const list = await host.schedule.list()
      if (reading !== request) return
      if (list.error !== null) throw createBackendError({ message: list.error })
      const counts = new Map<string, Logs>()
      for (const row of list.schedules) {
        // Only a completed, limited heartbeat needs history to distinguish exhausting its limit from archival.
        if (row.target.type !== 'agent' || row.status !== 'completed' || row.maxRuns === null) continue
        try {
          const { runs, error } = await host.schedule.logs({ id: row.id })
          counts.set(row.id, { runs, error: error === null ? null : proseWithoutKeys(error) })
        } catch (cause) {
          const failed = failure(cause)
          counts.set(row.id, { runs: [], error: proseWithoutKeys(failed.userMessage ?? failed.message) })
        }
        if (reading !== request) return
      }
      if (request.dirty) return
      schedules = list.schedules
      logs = counts
      lastRead = Date.now()
      error = null
    } catch (cause) {
      if (reading === request) error = failure(cause)
    } finally {
      if (reading === request) {
        reading = undefined
        if (request.dirty) refresh()
        else publish()
      }
    }
  }

  function refresh() {
    if (!online || requested) return
    if (reading) {
      reading.dirty = true
      return
    }
    requested = true
    clearTimeout(timer)
    queueMicrotask(() => { void read() })
  }

  function connectionChanged() {
    online = directory.phase.getSnapshot() === 'ready'
    if (online) refresh()
    else {
      reading = undefined
      requested = false
    }
    publish()
  }

  if (!signal.aborted) {
    const leavePhase = directory.phase.subscribe(connectionChanged)
    const leaveAgents = directory.agents.subscribe(() => {
      const previous = agents
      agents = directory.agents.getSnapshot()
      if (online && heartbeatChanged(previous, agents, schedules ?? [])) refresh()
    })
    signal.addEventListener('abort', () => {
      leavePhase()
      leaveAgents()
      clearTimeout(timer)
      online = false
      reading = undefined
    }, { once: true })
    refresh()
  }

  async function run(operation: Operation): Promise<ActionResult> {
    if (!online) return { status: 'offline' }
    if (operation.method === 'create') {
      if (creating) return { status: 'busy' }
      creating = true
    } else {
      if (pending.has(operation.args.id)) return { status: 'busy' }
      pending.set(operation.args.id, operation.method)
    }
    publish()
    try {
      let result
      if (operation.method === 'create') result = await host.schedule.create(operation.args)
      else if (operation.method === 'update') result = await host.schedule.update(operation.args)
      else result = await host.schedule[operation.method](operation.args)
      if (result.error !== null) throw createBackendError({ message: result.error })
      if (schedules && !signal.aborted && directory.phase.getSnapshot() === 'ready') {
        if ('scheduleId' in result) schedules = schedules.filter(row => row.id !== result.scheduleId)
        else if (result.schedule) {
          const changed = result.schedule
          schedules = schedules.map(row => row.id === changed.id ? changed : row)
        }
      }
      return { status: 'ok' }
    } catch (cause) {
      const error = failure(cause)
      if (operation.method === 'create' && error.outcome === 'unknown') return { status: 'unknown', error }
      return { status: 'failed', error }
    } finally {
      if (operation.method === 'create') creating = false
      else pending.delete(operation.args.id)
      if (!signal.aborted) {
        publish()
        refresh()
      }
    }
  }

  return {
    getSnapshot: () => state.getSnapshot(), subscribe: listener => state.subscribe(listener), refresh, run,
    foreground() {
      if (Date.now() - lastRead > foregroundAgeMs) refresh()
    },
    showing(ids) {
      visible = new Set(ids)
      arm()
    },
  }
}
