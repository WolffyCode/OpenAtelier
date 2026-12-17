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

/**
 * What a hint teaches; `link-lines` the first times linkage lines show, `link-always-new` the first times the user opens
 * something by a link rule (卡片实现规格 20 首次提示).
 */
export type GestureHint = 'wheel-blank' | 'drag-blank' | 'link-lines' | 'link-always-new'

const KEY_PREFIX = 'openatelier.canvas.hint.'
/** Each kind shows this many times on a device (演示页 05-手势.js HINT_LIMIT). */
export const HINT_LIMIT = 3
/** A hint stays this long (演示页 05-手势.js showHint). */
export const HINT_SHOWN_MS = 2200

/**
 * How a hint is said: what just did nothing and the ⌘ way to do it (a lock), or what linkage can do (a link chain).
 * A passive hint comes from something appearing rather than from what the user just did.
 */
interface HintCopy {
  readonly icon: 'lock' | 'link'
  readonly text: CanvasLocaleKey
  readonly detail?: CanvasLocaleKey
  readonly isPassive?: true
}

/** 演示页 05-手势.js HINTS, and the linkage hints of 卡片实现规格 20. */
const HINT_COPY = {
  'wheel-blank': { icon: 'lock', text: 'hint.wheelBlank', detail: 'hint.wheelBlankDetail' },
  'drag-blank': { icon: 'lock', text: 'hint.dragBlank', detail: 'hint.dragBlankDetail' },
  'link-lines': { icon: 'link', text: 'link.hint.lines', isPassive: true },
  'link-always-new': { icon: 'link', text: 'link.hint.alwaysNew' },
} as const satisfies Record<GestureHint, HintCopy>

/** How many times each kind has shown on this device, and showing one. */
export class GestureHints {
  private shownAt: number | undefined

  /**
   * @param storage - where the counts are kept.
   * @param toasts - the shell's bar the hints show on.
   * @param t - the canvas copy.
   * @param now - the clock, in milliseconds.
   */
  constructor(
    private readonly storage: DeviceStorage,
    private readonly toasts: ToastService,
    private readonly t: Translate<CanvasLocaleKey>,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * Show a hint unless it has shown {@link HINT_LIMIT} times on this device, or it is passive and another is still in
   * sight.
   * @param kind - the hint.
   */
  offer(kind: GestureHint): void {
    const shownBefore = this.count(kind)
    if (shownBefore >= HINT_LIMIT) return
    const copy: HintCopy = HINT_COPY[kind]
    // The bar holds one hint. One answering what the user just did (a ⌘ hint, ⇧ after an open by a link) shows at once;
    // a passive one (lines that came into sight, often from that same open) waits, uncounted, while another is in sight.
    const now = this.now()
    const isAnotherInSight = this.shownAt !== undefined && now - this.shownAt < HINT_SHOWN_MS
    if (copy.isPassive === true && isAnotherInSight) return
    this.shownAt = now
    this.write(kind, shownBefore + 1)
    const detail = copy.detail === undefined ? {} : { detail: this.t(copy.detail) }
    this.toasts.show({ kind: 'hint', icon: copy.icon, text: this.t(copy.text), ...detail, ms: HINT_SHOWN_MS })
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
