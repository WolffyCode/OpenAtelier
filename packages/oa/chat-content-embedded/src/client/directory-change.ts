/**
 * One tab giving its blank conversation another directory, which is another conversation. Until that is through nothing
 * can be set or sent, and nothing leaves by itself afterwards (owner 2026-12-22): a message sent halfway would run in the
 * directory being left, and a setting changed halfway would be missing in the new one.
 * @module
 */
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { OA_EMBEDDED_DIRECTORY_BUSY, OA_EMBEDDED_DIRECTORY_CHANGING, OA_EMBEDDED_DIRECTORY_TIMEOUT } from './error-codes.ts'

/** Long enough for an agent that has to start before it tells what the directory offers. */
export const DIRECTORY_CHANGE_MS = 20_000

/** What a change needs of the composer. */
export interface DirectoryLock {
  /** @returns what unlocks the conversation again; undefined when something of it is still under way. */
  lock(session: SessionId): (() => void) | undefined
  /** What the user is told when a change does not begin, or is given up. */
  readonly words: { busy(): string; changing(): string; tooLong(): string }
}

interface Change {
  /** Aborted when the change is given up; its reason is what the user is told. */
  readonly signal: AbortSignal
  readonly end: () => void
  /** The parts under way: making the project of a directory just given overlaps with the pick of it. */
  parts: number
  /** Whether it began with a directory that is being made a project, whose pick is still to come. */
  isRegistering: boolean
  /** Whether that pick is being made right now. */
  takesPick: boolean
}

/** The directory changes of one tab, one at a time. */
export class DirectoryChange {
  private current: Change | undefined

  constructor(private readonly composer: DirectoryLock) {}

  /**
   * Begin a change with a directory the user gave, which has no project yet.
   * @param session - the conversation the tab shows.
   * @param registered - resolves once the project was handed over, or could not be made.
   * @returns when that is through; it rejects when the change cannot begin or takes too long.
   */
  async register(session: SessionId, registered: Promise<void>): Promise<void> {
    if (this.current !== undefined) throw this.changing()
    const change = this.begin(session)
    change.isRegistering = true
    await this.follow(change, () => registered)
  }

  /**
   * Pick the project made of the directory given, which goes on with the change that began with it.
   * @param pick - calls {@link run} before it returns.
   */
  handOver(pick: () => void): void {
    const change = this.current
    if (change !== undefined) change.takesPick = change.isRegistering
    try {
      pick()
    } finally {
      if (change !== undefined) change.takesPick = false
    }
  }

  /**
   * Change to a project. While another change is under way it is refused, not made part of that one.
   * @param session - the conversation the tab shows.
   * @param part - does it; what it still does once the signal aborted must not reach the user.
   * @returns when it is through; it rejects when the change cannot begin, fails or takes too long.
   */
  async run(session: SessionId, part: (signal: AbortSignal) => Promise<void>): Promise<void> {
    if (this.current?.takesPick === false) throw this.changing()
    const change = this.current ?? this.begin(session)
    change.isRegistering = false
    change.takesPick = false
    await this.follow(change, part)
  }

  private changing(): HarnessError {
    return new HarnessError(this.composer.words.changing(), OA_EMBEDDED_DIRECTORY_CHANGING)
  }

  /** The last part through unlocks the conversation. */
  private async follow(change: Change, part: (signal: AbortSignal) => Promise<void>): Promise<void> {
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
    this.current = {
      signal: controller.signal, parts: 0, isRegistering: false, takesPick: false,
      end: () => {
        clearTimeout(timer)
        this.current = undefined
        unlock()
      },
    }
    return this.current
  }
}
