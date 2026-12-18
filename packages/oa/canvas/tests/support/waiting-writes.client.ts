/**
 * Waiting writes for tests: a device storage in memory, windows that are alive by hand, and a report that records
 * what it was told.
 * @module
 */
import { HarnessError } from '@deepseek-ai/dsh-error'
import { OA_CANVAS_HOST_UNREACHABLE } from '../../src/error-codes.ts'
import { WriteNumbering } from '../../src/client/connection.ts'
import type { WaitingWrites, WaitingWritesReport, WriteChannel } from '../../src/client/records.ts'
import { OUTBOX_LIMIT, WriteOutbox, type OutboxStorage, type WriterPresence } from '../../src/client/write-outbox.ts'
import type { CanvasChange, CanvasRevision, WriteTicket } from '../../src/types.ts'

/** A `localStorage` in memory. */
export function memoryOutboxStorage(): OutboxStorage & { readonly entries: Map<string, string> } {
  const entries = new Map<string, string>()
  return {
    entries,
    get length() { return entries.size },
    key: index => [...entries.keys()][index] ?? null,
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => { entries.set(key, value) },
    removeItem: (key) => { entries.delete(key) },
  }
}

/** Windows that are alive, held and let go by the test. */
export function handPresence(): WriterPresence & { readonly alive: Set<string> } {
  const alive = new Set<string>()
  return { alive, hold: (writerId) => { alive.add(writerId) }, held: () => Promise.resolve(new Set(alive)) }
}

/** What a report was told, in order. */
export function recordingReport(): WaitingWritesReport & { readonly told: (readonly ['refused', readonly CanvasChange[]] | readonly ['sent'] | readonly ['full'])[] } {
  const told: (readonly ['refused', readonly CanvasChange[]] | readonly ['sent'] | readonly ['full'])[] = []
  return {
    told,
    refused: (changes) => { told.push(['refused', changes]) },
    sent: () => { told.push(['sent']) },
    full: () => { told.push(['full']) },
  }
}

/**
 * A channel over a send the test writes, numbering the writes the way connection.ts does.
 * @param send - delivers one write; it may ignore the number.
 * @param writer - the window's writer id.
 * @returns the channel.
 */
export function channelOf(
  send: (changes: readonly CanvasChange[], ticket: WriteTicket) => Promise<CanvasRevision>, writer = 'test-window',
): WriteChannel {
  const numbering = new WriteNumbering(writer)
  return { ticket: () => numbering.next(), send, answered: (ticket) => { numbering.answered(ticket.seq) } }
}

/** Waiting writes kept nowhere and told to nobody, for records that never lose the Host. */
export const NOWHERE_WAITING: WaitingWrites = {
  store: { save: () => {} },
  report: { refused: () => {}, sent: () => {}, full: () => {} },
  limit: OUTBOX_LIMIT,
  retryLater: () => {},
}

/** The environment's outbox for a window under test: in memory, its window alive. */
export function memoryOutbox() {
  return { storage: memoryOutboxStorage(), presence: handPresence() }
}

/** The error a send gives when the Host cannot be reached, as connection.ts throws it. */
export function unreachable(): HarnessError {
  return new HarnessError('canvas: a write did not reach the Host', OA_CANVAS_HOST_UNREACHABLE)
}

export { WriteOutbox }

/**
 * Give jsdom, which has no Web Locks, the part of `navigator.locks` the canvas uses: a lock that is held and never
 * released, and an empty list of held locks.
 * @returns takes it away again.
 */
export function stubWebLocks(): () => void {
  const locks: Pick<LockManager, 'request' | 'query'> = {
    request: () => new Promise<never>(() => {}),
    query: () => Promise.resolve({ held: [], pending: [] }),
  }
  Object.defineProperty(navigator, 'locks', { value: locks, configurable: true })
  return () => { Reflect.deleteProperty(navigator, 'locks') }
}
