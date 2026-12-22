/**
 * One tab giving its blank conversation another directory, which is another conversation. Until that is through nothing
 * can be set or sent, and nothing leaves by itself afterwards (owner 2026-12-22): a message sent halfway would run in the
 * directory being left, and a setting changed halfway would be missing in the new one.
 * @module
 */
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { OA_EMBEDDED_DIRECTORY_BUSY, OA_EMBEDDED_DIRECTORY_TIMEOUT } from './error-codes.ts'

/** Long enough for an agent that has to start before it tells what the directory offers. */
export const DIRECTORY_CHANGE_MS = 20_000

/** What a change needs of the composer. */
export interface DirectoryLock {
  /** @returns what unlocks the conversation again; undefined when something of it is still under way. */
  lock(session: SessionId): (() => void) | undefined
  /** What the user is told when a change does not begin, or is given up. */
  readonly words: { busy(): string; tooLong(): string }
}

interface Change {
  /** Aborted when the change is given up; its reason is what the user is told. */
  readonly signal: AbortSignal
  readonly end: () => void
  /** The parts under way: making the project of a directory just given overlaps with the pick of it. */
  parts: number
}

/** The directory changes of one tab, one at a time. */
export class DirectoryChange {
  private current: Change | undefined

  constructor(private readonly composer: DirectoryLock) {}

  /**
   * Run a part of a change; the first one begins it and locks the conversation, the last one through unlocks it.
   * @param session - the conversation the tab shows.
   * @param part - does it; what it still does once the signal aborted must not reach the user.
   * @returns when it is through; it rejects when the change cannot begin, fails or takes too long.
   */
  async run(session: SessionId, part: (signal: AbortSignal) => Promise<void>): Promise<void> {
    const change = this.current ??= this.begin(session)
    const { signal } = change
    const givenUp = Promise.withResolvers<never>()
    const giveUp = (): void => { givenUp.reject(signal.reason as Error) }
    signal.addEventListener('abort', giveUp)
    change.parts += 1
    try {
      await Promise.race([part(signal), givenUp.promise])
    } finally {
      signal.removeEventListener('abort', giveUp)
      change.parts -= 1
      if (change.parts === 0) change.end()
    }
  }

  private begin(session: SessionId): Change {
    const { words } = this.composer
    const unlock = this.composer.lock(session)
    if (unlock === undefined) throw new HarnessError(words.busy(), OA_EMBEDDED_DIRECTORY_BUSY)
    const controller = new AbortController()
    const timer = setTimeout(() => {
      controller.abort(new HarnessError(words.tooLong(), OA_EMBEDDED_DIRECTORY_TIMEOUT))
    }, DIRECTORY_CHANGE_MS)
    return {
      signal: controller.signal, parts: 0,
      end: () => {
        clearTimeout(timer)
        this.current = undefined
        unlock()
      },
    }
  }
}
