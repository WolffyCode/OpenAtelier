/**
 * Browser contract of the canvas list (C7, S13): which canvases there are, which one this window shows, the recently
 * deleted ones, and the commands the canvas button, its menu, the keys and the search panel send. Types and constants
 * only.
 * @module @openatelier/canvas/client/canvases-contract
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { ProjectColorName } from '@openatelier/ui-brand/client/palette'
import type { ConfirmAnchor } from '@openatelier/shell/client/contract'
import type { IconName } from '@openatelier/ui-brand/client/icons'
import type { CanvasMode } from './extent.ts'
import type { CanvasId } from './types.ts'

/** An open canvas as the list shows it. */
export interface CanvasSummary {
  readonly id: CanvasId
  readonly name: string
  /** Its color's name; the color itself is `projectColorVar(color)` from ui-brand. */
  readonly color: ProjectColorName
  /** The canvas made on first start: it cannot be deleted. */
  readonly isDefault: boolean
  /** Its open cards. */
  readonly cardCount: number
  /** How far it reaches (S14): the second line of its row in the canvas menu says so. */
  readonly mode: CanvasMode
}

/** A canvas in the recently deleted canvases. */
export interface DeletedCanvasSummary {
  readonly id: CanvasId
  readonly name: string
  /** Its color's name; the color itself is `projectColorVar(color)` from ui-brand. */
  readonly color: ProjectColorName
  /** The open cards it took with it. */
  readonly cardCount: number
  /** When it was deleted (`Date.now()` time). */
  readonly deletedAt: number
}

/** The canvas menu under the canvas button (S13 §2, §3, §7), one per window: a click on the button and ⇧⌘J open it. */
export interface CanvasMenu {
  /** The canvas list, or its second page with the recently deleted canvases. */
  readonly page: 'list' | 'trash'
  /** The row picked by the keys or the pointer: an open canvas on the list, a deleted one on the trash page. */
  readonly selected: CanvasId | undefined
}

/**
 * The little card that names a canvas and picks its color (S13 四.2, 五), from under the canvas button: making a
 * canvas, or renaming and recoloring one. Only when editing the displayed canvas does the window follow the card's
 * chosen color. Hovering temporarily overrides it until the pointer leaves the colors. Confirm saves the choice,
 * while dismissing the card restores the saved color.
 */
export interface CanvasNaming {
  readonly mode: 'create' | 'rename'
  /** The canvas renamed; none while making one. */
  readonly canvasId: CanvasId | undefined
  readonly name: string
  /** The color chosen, saved on confirm. */
  readonly color: ProjectColorName
  /** The color the pointer rests on, shown instead of the chosen one meanwhile. */
  readonly preview: ProjectColorName | undefined
}

/**
 * The canvas this window just arrived at by a key or by bringing it back (S13 一): the canvas button flashes once to say
 * where the user is now. `count` tells one arrival from the next at the same canvas.
 */
export interface CanvasArrival {
  readonly canvasId: CanvasId
  readonly count: number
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

/** How much a canvas's news asks of the user (S13 十): something waiting for them, or something to read. */
export type CanvasMarkLevel = 'action' | 'info'

/**
 * Something new on a canvas the window is not showing, as a plugin says it (S13 十). The canvas draws a dot by the
 * level and writes `word` after the card count in the canvas menu (「3 张卡 · 回了话」); it does not know what it is.
 */
export interface CanvasMark {
  readonly level: CanvasMarkLevel
  /** What it is, in a few words of the window's language (「回了话」「等你批准」). */
  readonly word: string
}

/** A mode to choose, worded by the canvas: its name, icon and how far it reaches. */
export interface CanvasModeChoice {
  readonly mode: CanvasMode
  readonly name: string
  readonly icon: IconName
  /** What the mode does, in a few words (S12 图 07: 「只往右长，上下到窗口为止」). */
  readonly description: string
  /** The mode of the canvas shown. */
  readonly isCurrent: boolean
}

/** Where the question before a mode switch grows from (S14 三: from ⇧⌘F it opens where the search panel was). */
export interface CanvasModeQuestionPlace {
  readonly anchor: ConfirmAnchor
  readonly align: 'start' | 'end'
}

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
  /** The canvas menu, while it is open. */
  readonly menu: HostObservable<CanvasMenu | undefined>
  /** A delete waiting for the user's answer. */
  readonly removal: HostObservable<CanvasRemoval | undefined>
  /** The last canvas made by ⇧⌘E or brought back, which the canvas button flashes for. */
  readonly arrival: HostObservable<CanvasArrival | undefined>
  /** The naming card, while it is open. */
  readonly naming: HostObservable<CanvasNaming | undefined>
  /** ⇧⌘J: open the canvas menu with the canvas shown picked; while it is open, pick the next one. */
  openSwitcher(): void
  /** A click on the canvas button: open the menu with the canvas shown picked, or close it when open. */
  toggleMenu(): void
  /** Pick the next row of the page shown, or the first after the last. */
  pickNext(): void
  /** Pick the row before, or the last before the first. */
  pickPrevious(): void
  /**
   * Pick a row, as the pointer does by resting on it.
   * @param id - an open canvas on the list, a deleted one on the trash page.
   */
  pick(id: CanvasId): void
  /** ↩ or a click on the row picked: show that canvas, or bring a deleted one back; the menu closes. */
  confirmPick(): Promise<void>
  /** Turn the menu to the recently deleted canvases. */
  showTrash(): void
  /** Turn the menu back to the canvas list. */
  showList(): void
  /** Close the menu, showing the same canvas. */
  closeMenu(): void
  /** 「新建画布…」: open the naming card with "Canvas n" and the next unused color. */
  openCreating(): void
  /**
   * 「改名字和颜色…」: open the naming card with a canvas's name and color, the default canvas too.
   * @param id - the canvas.
   */
  openRenaming(id: CanvasId): void
  /**
   * Type the name in the naming card.
   * @param name - the name as typed.
   */
  setNamingName(name: string): void
  /**
   * Choose a color in the naming card; it is saved on confirm.
   * @param color - the color.
   */
  chooseNamingColor(color: ProjectColorName): void
  /**
   * Preview a color the pointer rests on, or stop previewing with undefined.
   * @param color - the color, or none.
   */
  previewNamingColor(color: ProjectColorName | undefined): void
  /** Make or rename the canvas as named; a blank name does nothing. A new canvas is shown. */
  confirmNaming(): Promise<void>
  /** Close the naming card, the preview gone, nothing changed. */
  cancelNaming(): void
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
  create(fields: { readonly name: string; readonly color: ProjectColorName }): Promise<CanvasId>
  /**
   * Rename and recolor a canvas, the default canvas too.
   * @param id - the canvas.
   * @param name - its name, which must not be blank.
   * @param color - its color.
   */
  rename(id: CanvasId, name: string, color: ProjectColorName): Promise<void>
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
  /**
   * Switch a canvas to a mode (S14 三), shown or not: to a bounded one its camera goes back to 100% and the range is taken from
   * what is in sight; cards outside it are moved in once the user says yes. Back to the unlimited canvas no card moves.
   * @param id - the canvas.
   * @param mode - the mode.
   * @param from - where the question grows from; under the zoom chip, its right edge on the chip's, when not given.
   */
  setMode(id: CanvasId, mode: CanvasMode, from?: CanvasModeQuestionPlace): Promise<void>
  /** The four modes as the canvas words them, in the zoom menu's order, the canvas shown's marked (S14 三). */
  readonly modeChoices: HostObservable<readonly CanvasModeChoice[]>
  /**
   * Say which canvases have something new (S13 十). Several sources can mark; a canvas shows the highest level, and at
   * the same level the word of the source registered first. The canvas shown draws no dot.
   * @param source - the marks per canvas, now and later.
   * @returns take this source's marks away; the others stay.
   */
  registerMarks(source: HostObservable<ReadonlyMap<CanvasId, CanvasMark>>): () => void
}

/** Ids of the canvas list commands; the search panel's commands tab asks which canvas for the switcher in the panel. */
export const CANVAS_LIST_COMMANDS = {
  openSwitcher: 'canvas.openSwitcher' as ShortcutCommandId,
  createDefault: 'canvas.createDefault' as ShortcutCommandId,
  askRemove: 'canvas.askRemove' as ShortcutCommandId,
  /** 「新建画布…」 from the search panel's commands (S13 四.2); no key of its own. */
  openCreating: 'canvas.openCreating' as ShortcutCommandId,
  /** 「改画布名字和颜色…」 for the canvas shown, from the search panel's commands (S12 图 06); no key of its own. */
  openRenaming: 'canvas.openRenaming' as ShortcutCommandId,
} as const

/** 「换画布模式…」 (S14 三): no key of its own; from the search panel it asks which mode, from a key it opens the zoom menu. */
export const CANVAS_MODE_COMMAND = 'canvas.chooseMode' as ShortcutCommandId

/** Service name of {@link CanvasesService}. */
export const CANVASES_SERVICE = 'canvases'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The canvas list and the canvas this window shows, provided by `@openatelier/canvas`. */
    canvases: CanvasesService
  }
}
