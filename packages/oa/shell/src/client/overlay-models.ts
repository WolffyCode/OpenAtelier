/**
 * The two global overlays (G3): the one bar at the bottom centre (an undo bar or a hint, S11 1.8) and the one
 * confirmation at a time (S6 §4b). The shell draws them from these models only, so any plugin shows them the same way
 * and a second view of a model never disagrees with the first.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  ConfirmAnchor, ConfirmRequest, ConfirmService, ToastHandle, ToastRequest, ToastService,
} from '../contract.ts'

/** A plain observable value. */
class Value<T> implements HostObservable<T> {
  private readonly listeners = new Set<() => void>()

  constructor(private current: T) {}

  readonly getSnapshot = (): T => this.current

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  set(next: T): void {
    if (Object.is(next, this.current)) return
    this.current = next
    for (const listener of [...this.listeners]) listener()
  }
}

/** The bar shown now. `held` while the pointer is on it: its countdown stands still. */
export interface ShownToast {
  readonly seq: number
  readonly request: ToastRequest
  /** How long it has left, as of `at` (`Date.now()` time); undefined for a bar that stays until it is dismissed. */
  readonly leftMs: number | undefined
  readonly at: number
  readonly held: boolean
  /** How many times it was nudged; each one shakes it again. */
  readonly nudges: number
}

/** The bar at the bottom centre: one at a time, a new one replaces the one before. */
export class ToastModel implements ToastService {
  readonly shown = new Value<ShownToast | undefined>(undefined)
  private seq = 0
  private timer: ReturnType<typeof setTimeout> | undefined

  /** @param now - the clock. */
  constructor(private readonly now: () => number = Date.now) {}

  show(request: ToastRequest): ToastHandle {
    const seq = ++this.seq
    this.shown.set({ seq, request, leftMs: request.ms, at: this.now(), held: false, nudges: 0 })
    this.startTimer()
    return { dismiss: () => { this.dismiss(seq) }, nudge: () => { this.nudge(seq) } }
  }

  /**
   * Shake a bar once.
   * @param seq - which one; a bar shown after it is left alone.
   */
  nudge(seq: number): void {
    const shown = this.shown.getSnapshot()
    if (shown?.seq !== seq) return
    this.shown.set({ ...shown, nudges: shown.nudges + 1 })
  }

  /**
   * Take a bar away.
   * @param seq - which one; a bar shown after it stays.
   */
  dismiss(seq: number): void {
    if (this.shown.getSnapshot()?.seq !== seq) return
    this.stopTimer()
    this.shown.set(undefined)
  }

  /**
   * Undo what the bar offers, and take it away.
   * @param seq - the bar the user pressed Undo on.
   */
  undo(seq: number): void {
    const shown = this.shown.getSnapshot()
    if (shown?.seq !== seq) return
    this.dismiss(seq)
    shown.request.onUndo?.()
  }

  /**
   * The pointer is on the bar or left it: the countdown stands still meanwhile (S11 2.1, 卡片实现规格 8.1).
   * @param seq - the bar.
   * @param isHeld - whether the pointer is on it.
   */
  hold(seq: number, isHeld: boolean): void {
    const shown = this.shown.getSnapshot()
    if (shown?.seq !== seq || shown.held === isHeld || shown.leftMs === undefined) return
    const at = this.now()
    const leftMs = isHeld ? Math.max(0, shown.leftMs - (at - shown.at)) : shown.leftMs
    this.shown.set({ ...shown, leftMs, at, held: isHeld })
    if (isHeld) this.stopTimer()
    else this.startTimer()
  }

  /** Stop the countdown for good: the shell goes. */
  dispose(): void {
    this.stopTimer()
  }

  private startTimer(): void {
    this.stopTimer()
    const shown = this.shown.getSnapshot()
    if (shown?.leftMs === undefined) return
    this.timer = setTimeout(() => { this.dismiss(shown.seq) }, shown.leftMs)
  }

  private stopTimer(): void {
    if (this.timer === undefined) return
    clearTimeout(this.timer)
    this.timer = undefined
  }
}

/** The question open now and how it is answered. */
export interface OpenQuestion {
  readonly seq: number
  readonly request: ConfirmRequest
}

/** The confirmation: one question at a time; a new one answers the open one with no. */
export class ConfirmModel implements ConfirmService {
  readonly open = new Value<OpenQuestion | undefined>(undefined)
  private seq = 0
  private resolve: ((answer: boolean) => void) | undefined

  ask(request: ConfirmRequest): Promise<boolean> {
    this.answer(false)
    const { promise, resolve } = Promise.withResolvers<boolean>()
    this.resolve = resolve
    this.open.set({ seq: ++this.seq, request })
    return promise
  }

  /**
   * Answer the open question and close it.
   * @param answer - true to go ahead.
   */
  answer(answer: boolean): void {
    const resolve = this.resolve
    this.resolve = undefined
    this.open.set(undefined)
    resolve?.(answer)
  }

  /** Answer an open question with no: the shell goes. */
  dispose(): void {
    this.answer(false)
  }
}

/** Gap between a confirmation and what it grows from (卡片实现规格 §18). */
export const CONFIRM_GAP_PX = 6
/** How near the window's edges a confirmation may come. */
export const WINDOW_MARGIN_PX = 8

/** Where a confirmation goes, in viewport pixels. */
export interface ConfirmPlace {
  readonly left: number
  readonly top: number
}

/**
 * Place a confirmation against what it grows from (卡片实现规格 §18): below it first, above when it does not fit
 * below; lined up with its start or end edge; never past the window's edges.
 * @param anchor - what it grows from.
 * @param align - which edge it lines up with.
 * @param size - the confirmation's size.
 * @param window - the window's size.
 * @param window.width - its width.
 * @param window.height - its height.
 * @returns its top-left corner.
 */
export function placeConfirm(
  anchor: ConfirmAnchor, align: 'start' | 'end', size: { readonly width: number; readonly height: number },
  window: { readonly width: number; readonly height: number },
): ConfirmPlace {
  const below = anchor.y + anchor.height + CONFIRM_GAP_PX
  const above = anchor.y - CONFIRM_GAP_PX - size.height
  const fitsBelow = below + size.height <= window.height - WINDOW_MARGIN_PX
  const top = fitsBelow || above < WINDOW_MARGIN_PX ? below : above
  const lined = align === 'start' ? anchor.x : anchor.x + anchor.width - size.width
  const left = Math.min(Math.max(WINDOW_MARGIN_PX, lined), window.width - WINDOW_MARGIN_PX - size.width)
  const lowest = window.height - WINDOW_MARGIN_PX - size.height
  return { left, top: Math.max(WINDOW_MARGIN_PX, Math.min(top, lowest)) }
}
