/**
 * The writes a window could not get to the Host, kept on the device (S16 三: a grid card works while the Host is away).
 * A window holds its own list under its writer id and a lock of the same name while it lives; a list whose lock is
 * free belongs to a window that is gone (reloaded or closed), and the next window that reaches the Host sends it. What
 * is read back goes through the write schema first: a malformed write is dropped as a unit and logged, leaving other writes in order.
 * @module
 */
import { z } from 'zod'
import { canvasChangeSchema } from '../records.ts'
import type { WaitingWriteRecord } from './records.ts'

/** How many writes a window keeps waiting; one more is not taken (records.ts reverts it and says so). */
export const OUTBOX_LIMIT = 200

const KEY_PREFIX = 'oa.canvas.outbox.'
const STORED_VERSION = 1

const writeTicketSchema = z.object({
  writer: z.string().min(1),
  seq: z.number().int().positive(),
  answeredThrough: z.number().int().nonnegative(),
}).strict()

const waitingWriteSchema = z.object({
  ticket: writeTicketSchema.exactOptional(),
  changes: z.array(canvasChangeSchema).min(1),
}).strict()

const storedOutboxSchema = z.object({
  version: z.literal(STORED_VERSION),
  writes: z.array(z.unknown()).max(OUTBOX_LIMIT),
}).strict()

/** The device storage the lists live in: `localStorage` in the window, a fake in tests. */
export type OutboxStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>

/** Which windows are alive: a lock per writer, held for the window's life (Web Locks in the window). */
export interface WriterPresence {
  /** Hold this window's lock until the window goes. */
  hold(writerId: string): void
  /** @returns the writers whose window is alive now. */
  held(): Promise<ReadonlySet<string>>
}

/**
 * The presence of the browser's windows through Web Locks, which the browser releases when a window goes.
 * @param locks - `navigator.locks`.
 * @returns the presence.
 */
export function webLocksPresence(locks: LockManager): WriterPresence {
  return {
    hold: (writerId) => {
      // Never settles: the lock is the window's for as long as it lives.
      void locks.request(KEY_PREFIX + writerId, () => new Promise<never>(() => {}))
    },
    held: async () => {
      const { held = [] } = await locks.query()
      return new Set(held.flatMap(lock => lock.name?.startsWith(KEY_PREFIX) === true ? [lock.name.slice(KEY_PREFIX.length)] : []))
    },
  }
}

/** One window's list of waiting writes on the device. */
export class WriteOutbox {
  /**
   * @param storage - where the lists live.
   * @param presence - which windows are alive.
   * @param writerId - this window's writer id.
   */
  constructor(private readonly storage: OutboxStorage, private readonly presence: WriterPresence, private readonly writerId: string) {
    presence.hold(writerId)
  }

  /**
   * Keep this window's waiting writes, in the order they go, each with its number once it was sent; an empty list
   * takes the entry away.
   * @param writes - the writes.
   */
  save(writes: readonly WaitingWriteRecord[]): void {
    const key = KEY_PREFIX + this.writerId
    try {
      if (writes.length === 0) this.storage.removeItem(key)
      else this.storage.setItem(key, JSON.stringify({ version: STORED_VERSION, writes }))
    } catch (error) {
      // A full or blocked storage only loses the list for after this window closes: the writes still wait here and go
      // out in order. Thrown on, it would read as the Host refusing a write and drop the next one (审查 5.4).
      console.warn('canvas: the waiting writes could not be kept on this device', error)
    }
  }

  /**
   * Take the lists windows that are gone left waiting, oldest window first as stored: each is removed from the device
   * as it is read, and one that does not check is dropped with a log line.
   * @returns the writes to send, in order.
   */
  async claimOrphans(): Promise<WaitingWriteRecord[]> {
    const alive = await this.presence.held()
    const claimed: WaitingWriteRecord[] = []
    for (const key of this.outboxKeys()) {
      const writerId = key.slice(KEY_PREFIX.length)
      if (writerId === this.writerId || alive.has(writerId)) continue
      const raw = this.storage.getItem(key)
      this.storage.removeItem(key)
      claimed.push(...this.checked(key, raw))
    }
    return claimed
  }

  private outboxKeys(): string[] {
    const keys: string[] = []
    for (let index = 0; index < this.storage.length; index += 1) {
      const key = this.storage.key(index)
      if (key?.startsWith(KEY_PREFIX) === true) keys.push(key)
    }
    return keys
  }

  private checked(key: string, raw: string | null): WaitingWriteRecord[] {
    if (raw === null) return []
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch (error) {
      console.error(`canvas: dropped the waiting writes under ${key}: they are not JSON`, error)
      return []
    }
    const result = storedOutboxSchema.safeParse(parsed)
    if (!result.success) {
      console.error(`canvas: dropped the waiting writes under ${key}: they do not check as writes`, result.error)
      return []
    }
    const writes: WaitingWriteRecord[] = []
    for (const [index, entry] of result.data.writes.entries()) {
      const write = waitingWriteSchema.safeParse(entry)
      if (write.success) writes.push(write.data)
      else console.error(`canvas: dropped invalid waiting write ${index} under ${key}`, write.error)
    }
    return writes
  }
}
