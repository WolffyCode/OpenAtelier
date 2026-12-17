/**
 * The one-line hints that teach ⌘ (spec 1-03, 1-04): a plain wheel or a plain drag on the empty canvas does nothing, and
 * the first 3 times each says so on the shell's bar at the bottom centre. The count is kept on this device under
 * `openatelier.canvas.hint.<kind>`, so the hints stop for good once learned.
 * @module
 */
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ToastService } from '@openatelier/shell/client/contract'
import type { DeviceStorage } from './device-storage.ts'
import type { CanvasLocaleKey } from './locales.ts'

/** What a hint teaches; `link-lines` the first times linkage lines show (卡片实现规格 20 首次提示). */
export type GestureHint = 'wheel-blank' | 'drag-blank' | 'link-lines'

const KEY_PREFIX = 'openatelier.canvas.hint.'
/** Each kind shows this many times on a device (演示页 05-手势.js HINT_LIMIT). */
export const HINT_LIMIT = 3
/** A hint stays this long (演示页 05-手势.js showHint). */
export const HINT_SHOWN_MS = 2200

/** What just did nothing, and the ⌘ way to do it (演示页 05-手势.js HINTS). */
const HINT_COPY = {
  'wheel-blank': { text: 'hint.wheelBlank', detail: 'hint.wheelBlankDetail' },
  'drag-blank': { text: 'hint.dragBlank', detail: 'hint.dragBlankDetail' },
  'link-lines': { text: 'link.hint.lines' },
} as const satisfies Record<GestureHint, { readonly text: CanvasLocaleKey; readonly detail?: CanvasLocaleKey }>

/** How many times each kind has shown on this device, and showing one. */
export class GestureHints {
  /**
   * @param storage - where the counts are kept.
   * @param toasts - the shell's bar the hints show on.
   * @param t - the canvas copy.
   */
  constructor(
    private readonly storage: DeviceStorage,
    private readonly toasts: ToastService,
    private readonly t: Translate<CanvasLocaleKey>,
  ) {}

  /**
   * Show a hint unless it has shown {@link HINT_LIMIT} times on this device.
   * @param kind - the hint.
   */
  offer(kind: GestureHint): void {
    const shownBefore = this.count(kind)
    if (shownBefore >= HINT_LIMIT) return
    this.write(kind, shownBefore + 1)
    const copy: { readonly text: CanvasLocaleKey; readonly detail?: CanvasLocaleKey } = HINT_COPY[kind]
    const detail = copy.detail === undefined ? {} : { detail: this.t(copy.detail) }
    this.toasts.show({ kind: 'hint', icon: 'lock', text: this.t(copy.text), ...detail, ms: HINT_SHOWN_MS })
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
