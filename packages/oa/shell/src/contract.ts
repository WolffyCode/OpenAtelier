/**
 * Browser contract of the shell: the slots it declares after it occupies `root`, the four bars' buttons (S11 一), and
 * the two global overlays every plugin shows through it (G3): the bar at the bottom centre and the confirmation.
 * @module @openatelier/shell/client/contract
 */
import type { ReactNode } from 'react'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type { IconName } from '@openatelier/ui-brand/client/icons'

/** The stage the shell declares; the canvas registers its single occupant. */
export const SHELL_STAGE_SLOT = 'oa.shell.stage'
/** The canvas button, fixed at the start of the top row (S11 1.1); the canvas registers the single occupant. */
export const BAR_CANVAS_SLOT = 'oa.shell.bar.canvas'
/** The bar buttons (S11 1.1): the shell puts each registration where the layout says, by its registration `id`. */
export const BAR_BUTTON_SLOT = 'oa.shell.bar.button'
/**
 * The registration ids of the built-in bar buttons; the shell's default layout places them. A button registered
 * under any other id is a plugin's, off the bars until the user puts it on one (S11 1.4 第 7 条).
 */
export const BAR_BUTTON_IDS = {
  sessions: 'sessions', newSession: 'new-session', search: 'search', notifications: 'notifications', settings: 'settings',
  zoom: 'zoom',
} as const
/** Attribute on each bar, valued with its edge, so what a button opens can place itself against the bar. */
export const BAR_ATTRIBUTE = 'data-oa-bar'

/** A window edge a bar runs along. */
export type BarEdge = 'top' | 'left' | 'right' | 'bottom'
/** What the shell hands each bar button: the edge of the bar it is on. */
export interface BarButtonProps {
  readonly edge: BarEdge
}

/**
 * What the shell needs to show a bar button where its own drawing does not go: a row of the 「⋯」 menu when its bar
 * is too short for it (S11 1.9), and its row of 「栏里放什么…」. Its name is the label of its slot registration.
 */
export interface BarButtonInfo {
  /** The registration id of the button in `oa.shell.bar.button`. */
  readonly id: string
  readonly icon: IconName
  /** The command whose keys the row shows; none for a button without a key. */
  readonly command?: ShortcutCommandId
  /**
   * Do what a click on the button does.
   * @param anchor - what it was pressed from: the button, or the 「⋯」 holding it; a panel places itself against it.
   */
  readonly press: (anchor: HTMLElement) => void
}

/** `ctx.barButtons`: how each bar button describes itself to the shell. */
export interface BarButtonsService {
  /**
   * Describe a bar button; one description per id, the newest winning.
   * @param info - its icon, key and what pressing it does.
   * @returns the disposer.
   */
  describe(info: BarButtonInfo): () => void
}

/** The service name of {@link BarButtonsService}. */
export const BAR_BUTTONS_SERVICE = 'barButtons'

/** The side of a button its tooltip and menus open toward: into the canvas (S11 1.3). */
const TOWARD_CANVAS = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' } as const satisfies Record<BarEdge, BarEdge>

/**
 * The side a bar button's tooltip and what it opens go to, so they open over the canvas rather than off the window.
 * @param edge - the edge of the button's bar.
 * @returns the side toward the canvas: below a top-bar button, above a bottom-bar one, inward from a side bar.
 */
export function towardCanvas(edge: BarEdge): BarEdge {
  return TOWARD_CANVAS[edge]
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /** The window content under the bars. The canvas registers the single occupant; without one the window is empty. */
    'oa.shell.stage': { kind: 'single'; scope: 'root' }
    /** The canvas button at the start of the top row. The canvas registers the single occupant. */
    'oa.shell.bar.canvas': { kind: 'single'; scope: 'root' }
    /**
     * One bar button, under one of the ids of `BAR_BUTTON_IDS` or a plugin's own; the shell renders it on the bar the
     * layout puts it on, with that bar's edge. A bar with no button placed on it is not drawn.
     */
    'oa.shell.bar.button': { kind: 'list'; scope: 'root'; owner: BarButtonProps }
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
  /**
   * A link at the end of the row to go and look at it ("Go see ›", S13 §6.3): a press answers no, closing the
   * confirmation, and then runs `run`.
   */
  readonly go?: { readonly label: string; readonly run: () => void }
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
  /** A fixed width; without it the box is as wide as its content, from 300 to 420. */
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
    /** How the bar buttons describe themselves, provided by `@openatelier/shell`. */
    barButtons: BarButtonsService
  }
}
