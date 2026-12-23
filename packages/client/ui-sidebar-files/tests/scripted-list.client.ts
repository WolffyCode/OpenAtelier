/** Deferred directory reads paired with independently controlled watch streams. */
import { vi } from 'vitest'
import type { Mock } from 'vitest'
import { DEFAULT_DIRECTORY_ORDER, entryOrder } from '@deepseek-ai/dsh-api-workspace-files/order'
import type { WorkspaceDirectoryOrder } from '@deepseek-ai/dsh-api-workspace-files/types'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import { RemoteError } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ListWorkspaceDirectory, WatchWorkspaceDirectory } from '../src/client/face.ts'
import type { DirLevel } from '../src/client/store.ts'
import { DIRECTORY_VERSION, DirectoryWatches } from './scripted-watch.client.ts'

/** The scripted listing: the mock the face receives, and the hand that settles it. */
export interface ScriptedList {
  readonly watch: WatchWorkspaceDirectory
  readonly watches: DirectoryWatches
  readonly list: Mock<ListWorkspaceDirectory>
  /**
   * Settle the oldest outstanding call and let its store write land.
   * @param result - what the endpoint answers.
   */
  readonly settle: (result: RemoteResult<DirLevel>) => Promise<void>
  /**
   * Settle the newest outstanding call first, so an older one can arrive after it.
   * @param result - what the endpoint answers.
   */
  readonly settleLatest: (result: RemoteResult<DirLevel>) => Promise<void>
  /** Paths of calls not yet settled, oldest first. */
  readonly outstanding: () => readonly string[]
  /** Wait for a specific invocation, independently of its response. */
  readonly waitForList: (index: number) => Promise<PendingList>
  /** Settle outstanding reads and await every watch release after the owner aborts. */
  readonly dispose: () => Promise<void>
}

/** One listing awaiting the spec's answer. */
export interface PendingList {
  readonly sessionId: SessionId
  readonly path: string
  readonly signal: AbortSignal
  readonly result: Promise<RemoteResult<DirLevel>>
  resolve(result: RemoteResult<DirLevel>): void
}

const PAGE_TURNS = 12

/**
 * A level as the face keeps it once listed: the Host gives its entries in the order asked for.
 * @param level - the entries in any order.
 * @param order - the order asked for.
 * @returns the level in that order.
 */
export function asListed(level: DirLevel, order: WorkspaceDirectoryOrder = DEFAULT_DIRECTORY_ORDER): DirLevel {
  return { ...level, entries: level.entries.toSorted(entryOrder(order)), order }
}

/** A listing's pages: the answer as the last page, or its failure thrown, as the Remote stream gives them. */
async function* pagesOf(
  answer: Promise<RemoteResult<DirLevel>>, order: WorkspaceDirectoryOrder, signal: AbortSignal,
): ReturnType<ListWorkspaceDirectory> {
  const result = await answer
  if (!result.ok) throw result.error
  const { entries, isPartial } = asListed(result.value, order)
  yield { entries, isLast: isPartial !== true, version: DIRECTORY_VERSION }
  // The rest never comes.
  if (isPartial === true) await new Promise((resolve) => { signal.addEventListener('abort', resolve, { once: true }) })
}

/**
 * Build a listing whose every call stays pending until the spec settles it.
 * @returns the scripted listing and watch controls.
 */
export function scriptedList(): ScriptedList {
  const pending: PendingList[] = []
  const calls: PendingList[] = []
  const waiters = new Map<number, (call: PendingList) => void>()
  const watches = new DirectoryWatches()
  const list = vi.fn<ListWorkspaceDirectory>((sessionId, path, order, signal) => {
    const result = Promise.withResolvers<RemoteResult<DirLevel>>()
    const call = { sessionId, path, signal, result: result.promise, resolve: result.resolve }
    pending.push(call)
    const index = calls.push(call) - 1
    waiters.get(index)?.(call)
    waiters.delete(index)
    return pagesOf(result.promise, order, signal)
  })
  const land = async (call: PendingList | undefined, result: RemoteResult<DirLevel>): Promise<void> => {
    if (call === undefined) throw new Error('no outstanding listing to settle')
    call.resolve(result)
    await call.result
    // The pages pass through a few more turns before their store write.
    for (let turn = 0; turn < PAGE_TURNS; turn += 1) await Promise.resolve()
  }
  return {
    watch: watches.watch,
    watches,
    list,
    settle: result => land(pending.shift(), result),
    settleLatest: result => land(pending.pop(), result),
    outstanding: () => pending.map(call => call.path),
    waitForList: (index) => {
      const call = calls[index]
      if (call !== undefined) return Promise.resolve(call)
      return new Promise((resolve) => { waiters.set(index, resolve) })
    },
    dispose: async () => {
      for (const call of pending.splice(0)) {
        call.resolve({ ok: false, error: new RemoteError('gateway/internal', 'fixture closed', {}) })
      }
      await Promise.all([watches.dispose(), ...calls.map(call => call.result)])
      waiters.clear()
    },
  }
}
