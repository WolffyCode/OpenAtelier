/** One queue subscription per open conversation on this host. */
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { AgentQueueListResult, HostBackend } from '@openatelier/backend-contract'
import { shownReason } from '../errors.ts'
import { followWatch, type Connection } from '../connection.ts'
import { QueueActions } from '../send/queue.ts'

interface QueueState {
  readonly snapshot: AgentQueueListResult | undefined
  readonly stale: boolean
  readonly words?: string
}

interface OpenQueue {
  readonly actions: QueueActions
  readonly current: ObservableSnapshot<QueueState>
  readonly stop: () => void
  readers: number
}

/** Windows may show the same conversation in several places. The last reader releases its watch. */
export class QueueWatches {
  private readonly open = new Map<string, OpenQueue>()

  /**
   * @param queue - Queue methods on the selected host.
   * @param connection - Both the window and service must be connected to read.
   */
  constructor(private readonly queue: HostBackend['queue'], private readonly connection: ObservableSnapshot<Connection>) {}

  /**
   * @param id - Conversation id.
   * @returns Shared queue actions and snapshots, plus a release function for this reader.
   */
  acquire(id: string) {
    let entry = this.open.get(id)
    if (!entry) {
      const actions = new QueueActions(id, this.queue)
      const current = createSnapshotStore<QueueState>({ snapshot: undefined, stale: false })
      const stop = followWatch<AgentQueueListResult>({
        link: this.connection,
        ready: 'online',
        open: () => this.queue.watch(id),
        receive(snapshot) {
          actions.update(snapshot)
          current.set({ snapshot, stale: false })
        },
        interrupted(error) {
          const snapshot = current.getSnapshot().snapshot
          if (error instanceof Error) current.set({ snapshot, stale: true, words: shownReason(error) })
          else current.set({ snapshot, stale: true })
        },
      })
      entry = { actions, current, stop, readers: 0 }
      this.open.set(id, entry)
    }
    const shared = entry
    shared.readers += 1
    let released = false
    const release = (): void => {
      if (released) return
      released = true
      shared.readers -= 1
      if (shared.readers > 0) return
      this.open.delete(id)
      shared.stop()
    }
    return { actions: shared.actions, current: shared.current, release }
  }
}
