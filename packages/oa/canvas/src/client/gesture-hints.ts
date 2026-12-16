/**
 * The one-line hints that teach ⌘ (spec 1-03, 1-04): a plain wheel or a plain drag on the empty canvas does nothing, and
 * the first 3 times each says so. The count is kept on this device under `openatelier.canvas.hint.<kind>`, so the
 * hints stop for good once learned.
 * @module
 */
import { ValueSource } from './observable.ts'
import type { DeviceStorage } from './device-storage.ts'

/** What a hint teaches. */
export type GestureHint = 'wheel-blank' | 'drag-blank'

/** A hint on show; `seq` tells two showings of the same kind apart, so the stage restarts its timer. */
export interface ShownHint {
  readonly kind: GestureHint
  readonly seq: number
}

const KEY_PREFIX = 'openatelier.canvas.hint.'
/** Each kind shows this many times on a device (演示页 05-手势.js HINT_LIMIT). */
export const HINT_LIMIT = 3

/** The hint on show, and how many times each kind has shown on this device. */
export class GestureHints {
  /** The hint on show, until the stage hides it. */
  readonly shown = new ValueSource<ShownHint | undefined>(undefined)
  private seq = 0

  /** @param storage - where the counts are kept. */
  constructor(private readonly storage: DeviceStorage) {}

  /**
   * Show a hint unless it has shown {@link HINT_LIMIT} times on this device.
   * @param kind - the hint.
   */
  offer(kind: GestureHint): void {
    const shownBefore = this.count(kind)
    if (shownBefore >= HINT_LIMIT) return
    this.write(kind, shownBefore + 1)
    this.seq += 1
    this.shown.set({ kind, seq: this.seq })
  }

  /** Take the hint off. */
  hide(): void {
    this.shown.set(undefined)
  }

  private count(kind: GestureHint): number {
    const stored = Number.parseInt(this.storage.getItem(KEY_PREFIX + kind) ?? '', 10)
    return Number.isFinite(stored) && stored > 0 ? stored : 0
  }

  private write(kind: GestureHint, count: number): void {
    try {
      this.storage.setItem(KEY_PREFIX + kind, String(count))
    } catch (error) {
      // A full or blocked storage only means the hint may show again next time.
      console.warn('canvas: the hint count could not be saved', error)
    }
  }
}
