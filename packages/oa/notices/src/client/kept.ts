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
const KEPT_STORAGE_KEY = 'openatelier.notices.kept'

/** Where the notices are kept on this device. */
export interface NoticeStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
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
const keptRecords = z.array(z.object({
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
}))

/**
 * The notices on this device: read once when the window starts, written a moment after what is kept changes, and at once
 * when the window goes away (`flush`).
 */
export class KeptNotices {
  private readonly lastText: string | null
  /** The records last written, by identity: a record that changes is a new object, so the same ones are the same list. */
  private written: readonly NoticeRecord[] = []
  private pending: readonly NoticeRecord[] | undefined
  private timer: ReturnType<typeof setTimeout> | undefined

  /** @param storage - this device's storage. */
  constructor(private readonly storage: NoticeStorage) {
    this.lastText = readKept(storage, KEPT_STORAGE_KEY)
  }

  /** @returns the notices kept last time; none when there are none or they cannot be read (old data is not repaired). */
  read(): readonly NoticeRecord[] {
    if (this.lastText === null) return []
    let stored: unknown
    try {
      stored = JSON.parse(this.lastText)
    } catch (error) {
      // Unreadable notices are dropped rather than repaired; the next change writes them anew.
      console.warn('notices: the kept notices cannot be read, starting with none', error)
      return []
    }
    const parsed = keptRecords.safeParse(stored)
    if (!parsed.success) {
      console.warn('notices: the kept notices have another shape, starting with none', parsed.error)
      return []
    }
    // What was read is what is on the device: the same records unchanged are not written again.
    this.written = parsed.data
    return parsed.data
  }

  /**
   * Keep these, written after `KEPT_WRITE_DELAY_MS` unless more come first.
   * @param records - every notice the model holds; the ones still waiting are not kept across a restart.
   */
  write(records: readonly NoticeRecord[]): void {
    const kept = records.filter(record => !isWaiting(record))
    if (this.pending === undefined && sameRecords(kept, this.written)) return
    this.pending = kept
    if (this.timer !== undefined) clearTimeout(this.timer)
    this.timer = setTimeout(() => { this.flush() }, KEPT_WRITE_DELAY_MS)
  }

  /** Write what waits now. */
  flush(): void {
    if (this.timer !== undefined) clearTimeout(this.timer)
    this.timer = undefined
    const pending = this.pending
    this.pending = undefined
    if (pending === undefined || sameRecords(pending, this.written)) return
    // Not written, the list is tried again with the next change.
    if (writeKept(this.storage, KEPT_STORAGE_KEY, JSON.stringify(pending))) this.written = pending
  }
}

function sameRecords(left: readonly NoticeRecord[], right: readonly NoticeRecord[]): boolean {
  return left.length === right.length && left.every((record, index) => record === right[index])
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
