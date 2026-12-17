/**
 * Browser contract of the canvas list (C7, S13): which canvases there are, which one this window shows, the recently
 * deleted ones, and the commands the canvas button, its menu, the keys and the search panel send. Types and constants
 * only.
 * @module @openatelier/canvas/client/canvases-contract
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { CanvasId } from './types.ts'

/** One project color a canvas can take. */
export interface CanvasColor {
  /** Names the color in code and tests. */
  readonly name: string
  /** The CSS color stored on the canvas. */
  readonly value: string
}

/** The color of the first canvas, and of a new one once all nine are used (S13 §4). */
export const DEFAULT_CANVAS_COLOR: CanvasColor = { name: 'purple', value: '#955ae0' }

/**
 * The nine project colors of openIdea (owner 12-16, S13 §4), in the order a new canvas takes the next unused one:
 * purple, blue, teal, green, orange, rose, gold, lake, olive. The values are `--project-color-*` of the token sheet.
 */
export const CANVAS_COLORS: readonly CanvasColor[] = [
  DEFAULT_CANVAS_COLOR,
  { name: 'blue', value: '#3574f0' },
  { name: 'teal', value: '#24a394' },
  { name: 'green', value: '#5fad65' },
  { name: 'orange', value: '#e08855' },
  { name: 'rose', value: '#c84d8f' },
  { name: 'gold', value: '#b08b14' },
  { name: 'lake', value: '#3b92b8' },
  { name: 'olive', value: '#a1a359' },
]

/** An open canvas as the list shows it. */
export interface CanvasSummary {
  readonly id: CanvasId
  readonly name: string
  readonly color: string
  /** The canvas made on first start: it cannot be deleted. */
  readonly isDefault: boolean
  /** Its open cards. */
  readonly cardCount: number
}

/** A canvas in the recently deleted canvases. */
export interface DeletedCanvasSummary {
  readonly id: CanvasId
  readonly name: string
  readonly color: string
  /** The open cards it took with it. */
  readonly cardCount: number
  /** When it was deleted (`Date.now()` time). */
  readonly deletedAt: number
}

/** The canvas menu opened to switch canvases (⇧⌘J, S13 §3), and the canvas picked in it. */
export interface CanvasSwitcher {
  readonly selected: CanvasId
}

/**
 * A delete waiting for the user: the confirmation asks about `canvasId`; for the default canvas nothing is asked, a
 * hint says it cannot be deleted (S13 §6, §8).
 */
export interface CanvasRemoval {
  readonly canvasId: CanvasId
  readonly refused?: 'default'
}

/** The outcome of deleting a canvas: the default canvas is never deleted. */
export type CanvasRemoveResult = { readonly status: 'removed' } | { readonly status: 'refused'; readonly reason: 'default' }

/**
 * `ctx.canvases`: the canvas list of this Host, shared by every window, and the canvas this window shows. Each command
 * shows its change in this window at once; one the Host refuses is taken back.
 */
export interface CanvasesService {
  /** The open canvases in list order; the order is the one ⇧⌘J walks. */
  readonly list: HostObservable<readonly CanvasSummary[]>
  /** The canvas this window shows; always one of `list`. */
  readonly current: HostObservable<CanvasId>
  /** The recently deleted canvases, the most recent first. Nothing deletes them for good. */
  readonly trash: HostObservable<readonly DeletedCanvasSummary[]>
  /** The canvas menu opened to switch, while it is open. */
  readonly switcher: HostObservable<CanvasSwitcher | undefined>
  /** A delete waiting for the user's answer. */
  readonly removal: HostObservable<CanvasRemoval | undefined>
  /** ⇧⌘J: open the canvas menu with the canvas shown picked; while it is open, pick the next one. */
  openSwitcher(): void
  /** Pick the next canvas in the open menu, or the first after the last. */
  pickNext(): void
  /** Pick the canvas before, or the last before the first. */
  pickPrevious(): void
  /** Show the canvas picked and close the menu. */
  confirmSwitcher(): void
  /** Close the menu, showing the same canvas. */
  closeSwitcher(): void
  /**
   * Ask before deleting a canvas (⇧⌘⌫ asks about the canvas shown).
   * @param id - the canvas.
   */
  askRemove(id: CanvasId): void
  /** Delete the canvas asked about: the user said yes. */
  confirmRemoval(): Promise<void>
  /** Drop the question: the user said no, or the hint went. */
  dismissRemoval(): void
  /**
   * Show another open canvas in this window; its camera and focused card are as it was left.
   * @param id - the canvas.
   */
  switchTo(id: CanvasId): void
  /**
   * Make an empty canvas named "Canvas n" (the smallest unused n) in the next unused color, after the last, and show it.
   * @returns its id.
   */
  createDefault(): Promise<CanvasId>
  /**
   * Make an empty canvas after the last and show it.
   * @param fields - its name, which must not be blank, and color.
   * @returns its id.
   */
  create(fields: { readonly name: string; readonly color: string }): Promise<CanvasId>
  /**
   * Rename and recolor a canvas, the default canvas too.
   * @param id - the canvas.
   * @param name - its name, which must not be blank.
   * @param color - its color.
   */
  rename(id: CanvasId, name: string, color: string): Promise<void>
  /**
   * Move a canvas into the recently deleted canvases with its cards; the caller asked the user first. A window that
   * showed it shows the canvas above it, or the one below when it was first.
   * @param id - the canvas.
   * @returns whether it was deleted.
   */
  remove(id: CanvasId): Promise<CanvasRemoveResult>
  /**
   * Bring a deleted canvas back to its place, or last when its place is gone, and show it.
   * @param id - the canvas.
   */
  restore(id: CanvasId): Promise<void>
  /**
   * Move a canvas in the list.
   * @param id - the canvas.
   * @param index - its place in the list afterwards.
   */
  move(id: CanvasId, index: number): Promise<void>
}

/** Ids of the canvas list commands; the search panel's commands tab asks which canvas for the switcher in the panel. */
export const CANVAS_LIST_COMMANDS = {
  openSwitcher: 'canvas.openSwitcher' as ShortcutCommandId,
  createDefault: 'canvas.createDefault' as ShortcutCommandId,
  askRemove: 'canvas.askRemove' as ShortcutCommandId,
} as const

/** Service name of {@link CanvasesService}. */
export const CANVASES_SERVICE = 'canvases'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The canvas list and the canvas this window shows, provided by `@openatelier/canvas`. */
    canvases: CanvasesService
  }
}
