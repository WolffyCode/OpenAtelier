/** The windows that open what `oa` asks for. */
import { createBackendError, type WatchItem, type WindowTarget } from '@openatelier/backend-contract'
import { ItemBuffer } from './passthrough/item-buffer.ts'

/** What waits for a window is what the user just asked for, so there is never much of it. */
const waitingLimit = 100

/** Hands each target to the window that watched last, which is the one used last: a window watches anew when it is used. */
export class Windows {
  private readonly watching: ItemBuffer<WatchItem<null, WindowTarget>>[] = []

  /**
   * @param signal - ends it.
   * @yields null once the window is known, then each target.
   */
  async *watch(signal: AbortSignal): AsyncGenerator<WatchItem<null, WindowTarget>, void, undefined> {
    const items = new ItemBuffer<WatchItem<null, WindowTarget>>(waitingLimit, () => (
      createBackendError({ message: 'The window does not open anything', code: 'DAEMON_CONNECTION_LOST' })
    ))
    if (signal.aborted) return
    const leave = () => { items.finish() }
    signal.addEventListener('abort', leave, { once: true })
    items.push({ kind: 'snapshot', value: null })
    this.watching.push(items)
    try {
      yield* items.read()
    } finally {
      signal.removeEventListener('abort', leave)
      this.watching.splice(this.watching.indexOf(items), 1)
    }
  }

  /**
   * @param target - what to open.
   * @throws `oa/window-needed` when no window is open.
   */
  open(target: WindowTarget): void {
    const window = this.watching.at(-1)
    if (window === undefined) throw createBackendError({ message: 'No window is open', code: 'oa/window-needed' })
    window.push({ kind: 'update', value: target })
  }
}
