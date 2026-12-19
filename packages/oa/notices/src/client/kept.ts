/**
 * Which notices are kept and how they stay on this device (S11 2.4): read `info` and `quiet` notices go after 7 days,
 * at most 500 are kept with the earliest read ones going first, and an `action` notice still waiting is never kept
 * across a restart, as its plugin posts it again while it still waits.
 * @module
 */
import { z } from 'zod'
import type { CanvasId, CardId, ComponentId } from '@openatelier/canvas/types'
import type { HostId } from '@openatelier/hosts/client/contract'
import type { NoticeKey, NoticeLevel, NoticePost } from '../contract.ts'

/** Read `info` and `quiet` notices are cleared this long after they were posted. */
export const KEEP_READ_MS = 7 * 24 * 60 * 60 * 1000
/** At most this many notices are kept. */
export const MAX_KEPT = 500
/**
 * What is kept is written this long after the last change, so a burst of notices is written once rather than once per
 * notice (审查 4.2: 400 notices wrote the whole list 342 times, 20.8MB in 3 seconds).
 */
export const KEPT_WRITE_DELAY_MS = 300
/**
 * Each notice is kept under this prefix and its key, so a change writes only the notices it touches: one list under
 * one key was rewritten whole for every notice that came (500 kept and one every 2 seconds wrote 44.9MB in 11 minutes).
 */
const KEPT_KEY_PREFIX = 'openatelier.notices.kept/'

/** Where the notices are kept on this device: `localStorage`, or a stand-in with the same methods. */
export interface NoticeStorage {
  readonly length: number
  key(index: number): string | null
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/**
 * Read from this device's storage; a blocked one reads as nothing kept (审查 3.2).
 * @param storage - this device's storage.
 * @param key - what to read.
 * @returns the value; null when none is kept or it cannot be read.
 */
export function readKept(storage: NoticeStorage, key: string): string | null {
  try {
    return storage.getItem(key)
  } catch (error) {
    console.warn(`notices: ${key} cannot be read from this device, starting without it`, error)
    return null
  }
}

/**
 * Write to this device's storage; a full or blocked one only loses it for the next start, the window goes on as asked
 * (审查 3.2).
 * @param storage - this device's storage.
 * @param key - what to write.
 * @param value - its value.
 * @returns whether it was written.
 */
export function writeKept(storage: NoticeStorage, key: string, value: string): boolean {
  try {
    storage.setItem(key, value)
    return true
  } catch (error) {
    console.warn(`notices: ${key} cannot be kept on this device`, error)
    return false
  }
}

/**
 * Take from this device's storage; a blocked one keeps it, to be taken with the next change.
 * @param storage - this device's storage.
 * @param key - what to take away.
 * @returns whether it was taken.
 */
function removeKept(storage: NoticeStorage, key: string): boolean {
  try {
    storage.removeItem(key)
    return true
  } catch (error) {
    console.warn(`notices: ${key} cannot be taken off this device`, error)
    return false
  }
}

/**
 * @param storage - this device's storage.
 * @returns the storage keys the notices are kept under; none when the storage cannot be listed.
 */
function keptStorageKeys(storage: NoticeStorage): string[] {
  try {
    const keys: string[] = []
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index)
      if (key?.startsWith(KEPT_KEY_PREFIX) === true) keys.push(key)
    }
    return keys
  } catch (error) {
    console.warn('notices: the kept notices cannot be listed on this device, starting with none', error)
    return []
  }
}

/** A notice as the model holds it: what its plugin posted, and what the host knows of it. */
export interface NoticeRecord {
  readonly key: NoticeKey
  readonly pluginId: string
  readonly hostId: HostId
  readonly post: NoticePost
  /** The posted level, never above its kind's. */
  readonly level: NoticeLevel
  /** When it was posted or last changed. */
  readonly time: number
  readonly isRead: boolean
  /** Posted by the application itself (the backend, updates), not by a plugin. */
  readonly isFromApp: boolean
  /** When its plugin resolved it, for an `action` notice. */
  readonly resolvedAt?: number
  readonly outcome?: string
}

/**
 * @param record - a notice.
 * @returns whether it still waits for the user: an `action` notice not resolved.
 */
export function isWaiting(record: NoticeRecord): boolean {
  return record.level === 'action' && record.resolvedAt === undefined
}

const nonEmpty = (value: unknown): boolean => typeof value === 'string' && value.length > 0
const canvasId = z.custom<CanvasId>(nonEmpty)
const cardId = z.custom<CardId>(nonEmpty)
const componentId = z.custom<ComponentId>(nonEmpty)
const level = z.enum(['action', 'info', 'quiet'])
const action = z.object({ id: z.string(), label: z.string() })
const target = z.union([
  z.object({ sessionId: z.string() }),
  z.object({ cardId, tabId: componentId.exactOptional() }),
  z.object({ settings: z.string() }),
])
const post = z.object({
  id: z.string(),
  kind: z.string(),
  level: level.exactOptional(),
  title: z.string(),
  event: z.string().exactOptional(),
  summary: z.string().exactOptional(),
  about: z.object({
    sessionId: z.string().exactOptional(),
    canvasId: canvasId.exactOptional(),
    cardId: cardId.exactOptional(),
    tabId: componentId.exactOptional(),
  }).exactOptional(),
  target: target.exactOptional(),
  actions: z.array(action).exactOptional(),
  ask: z.enum(['approval', 'question']).exactOptional(),
  command: z.object({ text: z.string(), cwd: z.string().exactOptional() }).exactOptional(),
  wider: action.exactOptional(),
  groupKey: z.string().exactOptional(),
})
const keptRecord = z.object({
  key: z.custom<NoticeKey>(nonEmpty),
  pluginId: z.string(),
  hostId: z.custom<HostId>(nonEmpty),
  post,
  level,
  time: z.number(),
  isRead: z.boolean(),
  isFromApp: z.boolean(),
  resolvedAt: z.number().exactOptional(),
  outcome: z.string().exactOptional(),
})

/**
 * The notices on this device, one storage key each: read once when the window starts, written a moment after what is
 * kept changes, and at once when the window goes away (`flush`). A write puts the notices that are new or changed and
 * takes away the ones no longer kept, so a crash loses at most the changes of the last `KEPT_WRITE_DELAY_MS`.
 */
export class KeptNotices {
  /** The records on the device, by notice key: a record that changes is a new object, so the same one is not written again. */
  private readonly written = new Map<NoticeKey, NoticeRecord>()
  /** Storage keys found unreadable on reading, taken away with the next write. */
  private readonly unreadable = new Set<string>()
  private pending: readonly NoticeRecord[] | undefined
  private timer: ReturnType<typeof setTimeout> | undefined

  /** @param storage - this device's storage. */
  constructor(private readonly storage: NoticeStorage) {}

  /** @returns the notices kept last time, the earliest first; one that cannot be read is left out (old data is not repaired). */
  read(): readonly NoticeRecord[] {
    for (const storageKey of keptStorageKeys(this.storage)) {
      const record = this.readOne(storageKey)
      if (record === undefined) this.unreadable.add(storageKey)
      else this.written.set(record.key, record)
    }
    return [...this.written.values()].toSorted((left, right) => left.time - right.time)
  }

  /**
   * Keep these, written after `KEPT_WRITE_DELAY_MS` unless more come first.
   * @param records - every notice the model holds; the ones still waiting are not kept across a restart.
   */
  write(records: readonly NoticeRecord[]): void {
    const kept = records.filter(record => !isWaiting(record))
    if (this.pending === undefined && this.isWritten(kept)) return
    this.pending = kept
    if (this.timer !== undefined) clearTimeout(this.timer)
    this.timer = setTimeout(() => { this.flush() }, KEPT_WRITE_DELAY_MS)
  }

  /** Write what waits now: the notices new or changed since the last write, and take away the ones gone. */
  flush(): void {
    if (this.timer !== undefined) clearTimeout(this.timer)
    this.timer = undefined
    const pending = this.pending
    this.pending = undefined
    if (pending === undefined) return
    // One not written or not taken away stays different from what is written, so the next change tries it again.
    const keptKeys = new Set(pending.map(record => record.key))
    for (const record of pending) {
      const isChanged = this.written.get(record.key) !== record
      if (isChanged && writeKept(this.storage, KEPT_KEY_PREFIX + record.key, JSON.stringify(record))) this.written.set(record.key, record)
    }
    for (const key of [...this.written.keys()]) {
      if (!keptKeys.has(key) && removeKept(this.storage, KEPT_KEY_PREFIX + key)) this.written.delete(key)
    }
    for (const storageKey of [...this.unreadable]) {
      if (removeKept(this.storage, storageKey)) this.unreadable.delete(storageKey)
    }
  }

  private isWritten(records: readonly NoticeRecord[]): boolean {
    const hasNothingToTakeAway = this.unreadable.size === 0 && records.length === this.written.size
    return hasNothingToTakeAway && records.every(record => this.written.get(record.key) === record)
  }

  private readOne(storageKey: string): NoticeRecord | undefined {
    const text = readKept(this.storage, storageKey)
    if (text === null) return undefined
    let stored: unknown
    try {
      stored = JSON.parse(text)
    } catch (error) {
      console.warn(`notices: the kept notice ${storageKey} cannot be read, leaving it out`, error)
      return undefined
    }
    const parsed = keptRecord.safeParse(stored)
    const isUnderItsKey = parsed.success && KEPT_KEY_PREFIX + parsed.data.key === storageKey
    if (!isUnderItsKey) {
      console.warn(`notices: the kept notice ${storageKey} has another shape, leaving it out`, parsed.error)
      return undefined
    }
    return parsed.data
  }
}

/**
 * Apply the keeping rules.
 * @param records - every notice held.
 * @param now - current epoch ms.
 * @returns the notices kept, in the order given.
 */
export function keptByRules(records: readonly NoticeRecord[], now: number): readonly NoticeRecord[] {
  const fresh = records.filter((record) => {
    const isOldRead = record.isRead && record.level !== 'action' && now - record.time >= KEEP_READ_MS
    return !isOldRead
  })
  if (fresh.length <= MAX_KEPT) return fresh
  // Over the cap: the earliest read ones go first, then the earliest of the rest; a waiting one never goes.
  const dropOrder = fresh
    .filter(record => !isWaiting(record))
    .toSorted((left, right) => Number(right.isRead) - Number(left.isRead) || left.time - right.time)
  const dropped = new Set(dropOrder.slice(0, fresh.length - MAX_KEPT).map(record => record.key))
  return fresh.filter(record => !dropped.has(record.key))
}
