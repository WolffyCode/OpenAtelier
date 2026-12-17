/**
 * Browser contract of the shell: the slots it declares after it occupies `root`, the island item order, and the two
 * global overlays every plugin shows through it (G3): the bar at the bottom centre and the confirmation.
 * @module @openatelier/shell/client/contract
 */
import type { ReactNode } from 'react'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'

/** The stage the shell declares; the canvas registers its single occupant. */
export const SHELL_STAGE_SLOT = 'oa.shell.stage'
/** Attribute on the island's root element, so an item can place what it opens against the island. */
export const ISLAND_ATTRIBUTE = 'data-oa-island'
/** The island's leading segment, right after the grip: the shown canvas. The shell draws a divider after it. */
export const ISLAND_CANVAS_SLOT = 'oa.shell.island.canvas'
/** The island item list slot after the divider, ordered by `order`. */
export const ISLAND_ITEM_SLOT = 'oa.shell.island.item'
/** The `order` of the island items after the divider: Sessions, new Session, search, settings. */
export const ISLAND_ORDER = { sessions: 20, newSession: 30, search: 40, settings: 90 } as const

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /** The window content under the island. The canvas registers the single occupant; without one the window is empty. */
    'oa.shell.stage': { kind: 'single'; scope: 'root' }
    /** The canvas segment at the start of the island. The canvas registers the single occupant. */
    'oa.shell.island.canvas': { kind: 'single'; scope: 'root' }
    /**
     * One island item, ordered by `order` from `ISLAND_ORDER`. Each plugin registers its own items with an `id`;
     * without registrations the island is empty.
     */
    'oa.shell.island.item': { kind: 'list'; scope: 'root' }
  }
}

/**
 * One bar at the bottom centre of the window (S11 1.8, S6 §4). `undo`: a countdown ring, `text`, an Undo button and
 * a close button; `hint`: `text`, then `detail` after a divider. The one who shows it decides how long it stays.
 */
export interface ToastRequest {
  readonly kind: 'undo' | 'hint'
  readonly text: string
  /** The second half of a hint, in the secondary text color. */
  readonly detail?: string
  /**
   * The hint's icon: a lock for what does nothing here (default), a warning for what goes wrong, a link chain for
   * what a link is waiting on (picking the card to link to, L1).
   */
  readonly icon?: 'lock' | 'warning' | 'link'
  /**
   * How long it stays; the countdown stops while the pointer is on it. Left out, it stays until `dismiss()`, as a
   * hint that holds while the user picks something (L1).
   */
  readonly ms?: number
  /** What Undo does; the bar goes away with it. */
  readonly onUndo?: () => void
  /** The Undo button's tooltip (卡片实现规格 8.1: "6 秒内有效；之后用 ⇧⌘T 重开"). */
  readonly undoTitle?: string
}

/** A shown bar. */
export interface ToastHandle {
  /** Take it away now; nothing happens when another bar has replaced it already. */
  dismiss(): void
  /**
   * Shake it once to catch the eye, as after a press where the hint says nothing happens; with reduced motion its
   * border flashes instead. Nothing happens when another bar has replaced it already.
   */
  nudge(): void
}

/** `ctx.toasts`: the bar at the bottom centre. Only one shows at a time: a new one replaces the one before. */
export interface ToastService {
  show(toast: ToastRequest): ToastHandle
}

/** A screen rectangle a confirmation grows from (viewport pixels). */
export interface ConfirmAnchor {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** One thing the confirmation lists: what it is, where, what is going on, and what happens to it. */
export interface ConfirmItem {
  /** Its kind's icon, drawn at 14px. */
  readonly icon?: ReactNode
  readonly label: string
  /** Where it is ("in the session.ts card"). */
  readonly where?: string
  /** What is going on with it ("not saved · 3 changes"). */
  readonly state: string
  /** `attention` for what is lost or stopped, `muted` for what only stops. */
  readonly tone: 'attention' | 'muted'
  /** What happens to it afterwards ("kept, back on restore"). */
  readonly after?: string
}

/** A question before something the user may not mean (S6 §4b, S13 §6, 卡片实现规格 8.1). */
export interface ConfirmRequest {
  readonly title: string
  /** An amber warning before the title: something unfinished is listed (S13 §6.3). */
  readonly warning?: boolean
  readonly body?: string
  /** A fainter paragraph under the body. */
  readonly note?: string
  readonly items?: readonly ConfirmItem[]
  /** The heading over the items ("Still unfinished:"). */
  readonly itemsTitle?: string
  readonly confirmLabel: string
  /** A destructive answer is drawn in the danger color; Cancel keeps the keyboard either way. */
  readonly danger: boolean
  /** What it grows from, and whether it lines up with its start (left) or its end (right) edge. */
  readonly anchor: ConfirmAnchor
  readonly align: 'start' | 'end'
  /** Wider or narrower than the default 420. */
  readonly width?: number
}

/** `ctx.confirm`: one question at a time; a new one answers the open one with no. */
export interface ConfirmService {
  /**
   * Ask, with Cancel focused.
   * @param question - what to ask and where.
   * @returns true when the user confirms; false on Cancel, Escape, or a click outside.
   */
  ask(question: ConfirmRequest): Promise<boolean>
}

/** The service name of {@link ToastService}. */
export const TOASTS_SERVICE = 'toasts'

/** The service name of {@link ConfirmService}. */
export const CONFIRM_SERVICE = 'confirm'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The bar at the bottom centre, provided by `@openatelier/shell`. */
    toasts: ToastService
    /** The confirmation, provided by `@openatelier/shell`. */
    confirm: ConfirmService
  }
}
