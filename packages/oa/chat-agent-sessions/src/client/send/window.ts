/** Window ownership for drafts awaiting a receipt. A browser releases its Web Locks when the document goes away. */
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'

const previousKey = 'oa.unsent.window'
const windowPrefix = 'oa.window/'
const claimLock = 'oa.unsent/claim'

/**
 * @param action - Failed storage or lock operation.
 * @param error - Browser failure, whose message may include local data.
 */
export function reportStorageError(action: string, error: unknown): void {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
  console.warn(action, typeof code === 'number' || typeof code === 'string' ? code : undefined)
}

type Claim = (canTake: (owner: string) => boolean) => void

/** One instance per document. Claiming is a startup operation, never a poll. */
export class SendWindow {
  readonly id = randomUUID()
  private readonly lifetime = new AbortController()

  /**
   * @param claim - Synchronously reads and updates persisted messages while the claim lock is held.
   * @returns Completion of the initial pass. A previous document still closing may yield a later pass.
   */
  async start(claim: Claim): Promise<void> {
    let previous: string | null = null
    try {
      previous = sessionStorage.getItem(previousKey)
      sessionStorage.setItem(previousKey, this.id)
    } catch (error) {
      reportStorageError('unsent window', error)
    }

    const { signal } = this.lifetime
    const fallback = (): void => {
      if (previous && !signal.aborted) claim(owner => owner === previous)
    }
    try {
      const locks = (navigator as Partial<Navigator>).locks
      if (!locks) {
        fallback()
        return
      }
      const acquired = Promise.withResolvers<undefined>()
      const holding = locks.request(windowPrefix + this.id, { signal }, async () => {
        acquired.resolve(undefined)
        await new Promise<void>((resolve) => { signal.addEventListener('abort', () => { resolve() }, { once: true }) })
      })
      await Promise.race([acquired.promise, holding])
      if (signal.aborted) return
      const waiting = await locks.request(claimLock, { signal }, async () => {
        const { held = [], pending = [] } = await locks.query()
        const live = new Set([...held, ...pending].map(lock => lock.name))
        if (!signal.aborted) claim(owner => owner !== this.id && !live.has(windowPrefix + owner))
        return previous && live.has(windowPrefix + previous) ? previous : null
      })
      if (waiting) {
        // Duplicating a tab also copies sessionStorage. Never wait for that tab inside the claim lock.
        void this.waitForPrevious(locks, waiting, claim)
      }
    } catch (error) {
      if (signal.aborted) return
      reportStorageError('unsent claim', error)
      fallback()
    }
  }

  private async waitForPrevious(locks: LockManager, previous: string, claim: Claim): Promise<void> {
    const { signal } = this.lifetime
    try {
      await locks.request(windowPrefix + previous, { signal }, () => undefined)
      await locks.request(claimLock, { signal }, async () => {
        const { held = [], pending = [] } = await locks.query()
        if (signal.aborted || [...held, ...pending].some(lock => lock.name === windowPrefix + previous)) return
        claim(owner => owner === previous)
      })
    } catch (error) {
      if (!signal.aborted) reportStorageError('unsent previous window', error)
    }
  }

  /** Stop waiting and release the document lock on explicit teardown. */
  dispose(): void {
    this.lifetime.abort()
  }
}
