/**
 * Hands a changing state to any number of readers; a slow reader gets the changes it missed as one.
 * @module @openatelier/plugin-market/host/state-followers
 */

/** One reader's changes that are not read yet. */
class Follower<State extends object> {
  private pending: Partial<State> | undefined
  private wake: (() => void) | undefined
  private isClosed = false

  push(change: Partial<State>): void {
    this.pending = { ...this.pending, ...change }
    this.wake?.()
  }

  close(): void {
    this.isClosed = true
    this.wake?.()
  }

  async *read(signal: AbortSignal): AsyncIterable<Partial<State>> {
    const wakeUp = (): void => { this.wake?.() }
    signal.addEventListener('abort', wakeUp)
    try {
      while (!signal.aborted) {
        const change = this.pending
        this.pending = undefined
        if (change !== undefined) yield change
        else if (this.isClosed) return
        else await new Promise<void>((resolve) => { this.wake = resolve })
      }
    } finally {
      signal.removeEventListener('abort', wakeUp)
    }
  }
}

/** The readers of one state. */
export class StateFollowers<State extends object> {
  private readonly followers = new Set<Follower<State>>()

  /**
   * Give every reader a change.
   * @param change - the parts that changed.
   */
  push(change: Partial<State>): void {
    for (const follower of this.followers) follower.push(change)
  }

  /** End every reader. */
  close(): void {
    for (const follower of this.followers) follower.close()
  }

  /**
   * Read the changes from now on.
   * @param signal - ends the reading.
   * @returns the changes; those made while one was read come as one.
   */
  async *follow(signal: AbortSignal): AsyncIterable<Partial<State>> {
    const follower = new Follower<State>()
    this.followers.add(follower)
    try {
      yield* follower.read(signal)
    } finally {
      this.followers.delete(follower)
    }
  }
}
