/**
 * Browser contract of the shell: the slots it declares after it occupies `root`, the four bars' buttons (S11 一), and
 * the two global overlays every plugin shows through it (G3): the bar at the bottom centre and the confirmation.
 * @module @openatelier/shell/client/contract
 */
import type { ComponentType, ReactNode } from 'react'
import type { MenuAction, MenuPoint } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { PaletteName } from '@openatelier/ui-brand/client/palette'
import type { IconName } from '@openatelier/ui-brand/client/icons'
import type { ProjectColorName } from '@openatelier/ui-brand/client/palette'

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
  sessions: 'sessions', search: 'search', minimap: 'minimap', settings: 'settings', notifications: 'notifications',
  zoom: 'zoom',
} as const
/** A part of a bar: its two ends, left and right on a top or bottom bar, top and bottom on a side bar (S11 1.2). */
export type BarSegment = 'start' | 'end'

/** The buttons on one bar, by part, in order from the start of each, by registration id. */
export type BarRow = Readonly<Record<BarSegment, readonly string[]>>

/** Where the bar buttons are (S11 1.1): every edge, with nothing on an edge whose bar is not drawn. */
export type BarLayout = Readonly<Record<BarEdge, BarRow>>

/**
 * One canvas's bars (S11 1.4 第 6 条): where its buttons are, and whether they are hidden. The windows showing the canvas
 * share it.
 */
export interface BarArrangement {
  /** Where the buttons are, the canvas's own or the user's default; undefined for {@link BarArrangementService.systemLayout}. */
  readonly layout: BarLayout | undefined
  readonly isHidden: boolean
}

/**
 * The bars of the canvas a window shows, kept with the canvas: the canvas's model provides it, the shell draws it and
 * sends what the user changes. It changes when the window shows another canvas.
 */
export interface BarArrangementSource extends HostObservable<BarArrangement> {
  /** Identity changes even when two canvases share the same placement and visibility. */
  readonly currentCanvas: HostObservable<string>
  /**
   * Keep where the shown canvas's buttons are.
   * @param layout - the new layout; undefined puts the canvas back on the default.
   */
  setLayout(layout: BarLayout | undefined): void
  /** @param isHidden - whether the shown canvas's bars are hidden. */
  setHidden(isHidden: boolean): void
  /** Opens where the user designs the canvases, for the menus' 「画布设计…」; undefined while there is no such place. */
  readonly openDesign: HostObservable<(() => void) | undefined>
}

/** The color currently shown, including a preview, or undefined while the canvas loads. */
export type CanvasToneSource = HostObservable<ProjectColorName | undefined>

/** The shell draws the focused card's line and edge in the shown canvas's color. */
export interface CanvasToneService {
  /**
   * Replace the previous color source.
   * @param source - the shown canvas's observable color.
   * @returns a release that restores the default only if this source is still current.
   */
  provide(source: CanvasToneSource): () => void
}

/** The service name of {@link CanvasToneService}. */
export const CANVAS_TONE_SERVICE = 'canvasTone'

/** `ctx.barArrangement`: where the canvas gives the shell the bars of the canvas shown. */
export interface BarArrangementService {
  /**
   * Draw the bars from this source; the newest one provided wins.
   * @param source - the shown canvas's bars.
   * @returns the disposer; the bars stay as they were drawn last until another source comes.
   */
  provide(source: BarArrangementSource): () => void
  /** Where the buttons are when neither the canvas nor the user's default says (S11 1.1). */
  readonly systemLayout: BarLayout
  /**
   * What some bars would take of this window, for a canvas it does not show.
   * @param arrangement - the bars.
   * @returns the insets, with the buttons registered now.
   */
  insetsOf(arrangement: BarArrangement): BarInsets
}

/** The service name of {@link BarArrangementService}. */
export const BAR_ARRANGEMENT_SERVICE = 'barArrangement'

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
 * is too short for it (S11 1.9), and the bar editor. Its name is the label of its slot registration.
 */
export interface BarButtonInfo {
  /** The registration id of the button in `oa.shell.bar.button`. */
  readonly id: string
  /** Set on the button of a card kind, which the canvas registers for the package that has the kind. */
  readonly cardKind?: {
    /** That package; undefined when it cannot be told. */
    readonly package: string | undefined
    /** The kind's place in the grid. */
    readonly order: number
  }
  readonly color?: PaletteName
  readonly icon: IconName
  /** The command whose keys the row shows; none for a button without a key. */
  readonly command?: ShortcutCommandId
  /**
   * Do what a click on the button does.
   * @param anchor - what it was pressed from: the button, or the 「⋯」 holding it; a panel places itself against it.
   */
  readonly press: (anchor: HTMLElement) => void
}

/** `ctx.barButtons`: how each bar button describes itself to the shell, and where the shell draws it. */
export interface BarButtonsService {
  /**
   * Describe a bar button; one description per id, the newest winning.
   * @param info - its icon, key and what pressing it does.
   * @returns the disposer.
   */
  describe(info: BarButtonInfo): () => void
  /**
   * What a bar button is drawn as now, for what opens from it or keeps near it (a key opening the zoom chip's menu, the
   * minimap's corner): the button, or the 「⋯」 of its bar while it is folded there; the same anchor `press` gets.
   * @param id - its registration id in `oa.shell.bar.button`.
   * @returns the element; undefined while it is on no bar.
   */
  anchorOf(id: string): HTMLElement | undefined
}

/** The service name of {@link BarButtonsService}. */
export const BAR_BUTTONS_SERVICE = 'barButtons'

/** Pixels in from each window edge. */
export interface BarEdgePixels {
  readonly top: number
  readonly right: number
  readonly bottom: number
  readonly left: number
}

/**
 * How many pixels of each window edge the bars take from the canvas (S11 1.3), as the window lays them out now: the
 * top row always, a side or the bottom bar only while it has buttons. With the bars hidden only the top row counts.
 * The canvas keeps what it frames inside the rest.
 */
export interface BarInsets extends BarEdgePixels {
  /**
   * Where cards under the bars are cut off (S11 1.3, owner 2026-12-19), and where the card area of a bounded canvas
   * ends (S14 二): 4 past the inner edge of each bar's buttons, so 38 down from the top, 40 in from a side and the
   * bottom bar's top edge; 0 on an edge without a bar.
   */
  readonly clip: BarEdgePixels
}

/** The service name of `ctx.barInsets`, a `HostObservable<BarInsets>`. */
export const BAR_INSETS_SERVICE = 'barInsets'

/** Whether the bars are hidden (S11 1.4 第 8 条, ⇧⌘\): only the window buttons and the canvas button show then. */
export interface BarVisibility {
  readonly isHidden: boolean
}

/**
 * The service name of `ctx.barVisibility`, a `HostObservable<BarVisibility>`. The bars take nothing of the edges while
 * hidden ({@link BarInsets}), so what lies over the canvas changes when this does.
 */
export const BAR_VISIBILITY_SERVICE = 'barVisibility'

/**
 * `ctx.barsAside`: every bar set aside while something fills the whole window, a maximized card (卡片实现规格 7): none
 * shows, the canvas button and the zoom chip included, and the top row moves the window no more; the bell's line still
 * rolls out from where the bell is, as while the bars are hidden. It is not the canvas's 隐藏边栏 and is kept nowhere:
 * what the bars take ({@link BarInsets}) stays, and once released the bars are as they were.
 */
export interface BarsAsideService {
  /**
   * Set the bars aside, for as long as the caller holds them.
   * @returns what gives them back; calling it again does nothing.
   */
  setAside(): () => void
}

/** The service name of {@link BarsAsideService}. */
export const BARS_ASIDE_SERVICE = 'barsAside'

/**
 * Put on what a bar button draws that still shows while the bars are hidden (S11 1.4 第 8 条): the bell's line rolling
 * out, from where the bell is when the bars show. The rest of the bars is laid out as usual but not drawn.
 */
export const BAR_SHOWN_WHILE_HIDDEN_ATTRIBUTE = 'data-oa-bar-shown-while-hidden'

/** `ctx.barControls`: the bars' own items for a menu outside the bars (S11 1.4 第 9 条), named by the shell. */
export interface BarControlsService {
  /**
   * The items, for the canvas's blank space: 「显示边栏」 or 「隐藏边栏」 as the bars are now, with ⇧⌘\, and
   * 「画布设计…」; the menu re-reads them as {@link BarVisibility} changes.
   * @returns the items, in order.
   */
  menuItems(): readonly MenuAction[]
  /** @returns what 「画布设计…」 is called in the window's language, for copy that sends the user there. */
  designName(): string
}

/** The service name of {@link BarControlsService}. */
export const BAR_CONTROLS_SERVICE = 'barControls'

/** The bars being edited, and the canvas they are drawn around. */
export interface BarEditorView {
  /** Tells one canvas, or the default, from another: a drag under way ends when it changes. */
  readonly subject: string
  readonly layout: BarLayout
  /** Whether the bars are hidden: they are drawn faint and can still be edited. */
  readonly isHidden: boolean
  readonly name: string
  /** The canvas's color; undefined for the default, which has none. */
  readonly color: ProjectColorName | undefined
  /** Whether the canvas's mode has no zoom: a lock goes before the zoom, as on the bar. */
  readonly isZoomLocked: boolean
}

/** Whose bars the editor shows, and where what the user changes goes. */
export interface BarEditorSource extends HostObservable<BarEditorView> {
  /** @param layout - the new layout of the bars shown. */
  setLayout(layout: BarLayout): void
  /** Go to where plugins are installed from. */
  readonly openMarket: () => void
}

/** The parts of the page the editor is on that it draws with, so that it looks like the rest of the page. */
export interface BarEditorParts {
  /** The head of a run of icons: its title, a note after it and something at its end. */
  readonly Heading: ComponentType<{ readonly title: string; readonly note?: string; readonly children?: ReactNode }>
  readonly Button: ComponentType<{ readonly children: ReactNode; readonly onClick: () => void }>
  readonly SearchField: ComponentType<{ readonly label: string; readonly value: string; readonly onChange: (value: string) => void }>
}

/** What the page hands the bar editor. */
export interface BarEditorProps {
  readonly source: BarEditorSource
  readonly parts: BarEditorParts
}

/**
 * The slot of the bar editor: a small picture of the window whose bars take icons by dragging or by a click and a click,
 * over every icon there is. The page showing it declares the slot; the shell registers the single occupant. It fills a
 * flex column: the picture keeps its height and the icons under it scroll in what is left.
 */
export const BAR_EDITOR_SLOT = 'oa.shell.bar.editor'

/** How far past a side bar's inner edge a menu from one of its buttons opens (S11 图 24: left = 栏宽 + 6). */
const SIDE_MENU_GAP_PX = 6
/**
 * The shared menu keeps this far from the point it opens at, below it or, flipped, above it (ui-primitives
 * Menu.module.css `anchor(bottom) + 4px`); the point is set off by it so the menu lands on the line.
 */
const MENU_ANCHOR_GAP_PX = 4
/** The end segment of a bar: its right end, or a side bar's bottom (S11 1.4). */
const END_SEGMENT = '[data-segment="end"]'

/**
 * Where a menu opened from a bar button goes (S11 1.5): from the bar's inner edge into the canvas, lined up with the
 * button. On the top or bottom bar it starts at the button's left, or ends at the right of a button in the right
 * segment; beside the left bar it starts past the bar, beside the right bar it ends short of it; level with the
 * button's top, or, for a button in the bottom segment, with its bottom. Outside a bar it opens under the button.
 * @param anchor - the button, or the 「⋯」 holding it.
 * @returns the point to open the shared menu at, in viewport pixels, and which edge of the menu it is.
 */
export function barMenuPoint(anchor: HTMLElement): MenuPoint {
  const button = anchor.getBoundingClientRect()
  const barElement = anchor.closest<HTMLElement>(`[${BAR_ATTRIBUTE}]`)
  const bar = barElement?.getBoundingClientRect() ?? button
  const edge = barElement?.getAttribute(BAR_ATTRIBUTE) ?? 'top'
  const isAtEnd = anchor.closest(END_SEGMENT) !== null
  const along = isAtEnd ? { x: button.right, align: 'end' as const } : { x: button.left, align: 'start' as const }
  // The menu keeps its distance below the point, or flips above it where it has no room: its bottom meets the point.
  const y = isAtEnd ? button.bottom + MENU_ANCHOR_GAP_PX : button.top - MENU_ANCHOR_GAP_PX
  if (edge === 'bottom') return { ...along, y: bar.top + MENU_ANCHOR_GAP_PX }
  if (edge === 'left') return { x: bar.right + SIDE_MENU_GAP_PX, y, align: 'start' }
  if (edge === 'right') return { x: bar.left - SIDE_MENU_GAP_PX, y, align: 'end' }
  return { ...along, y: bar.bottom - MENU_ANCHOR_GAP_PX }
}

/**
 * Put on a bar button that is an icon alone (S11 1.2): the bar draws it 28 × 28, rounded 6, pressed while what it opened
 * shows (`aria-pressed`), the same on all four bars; the button only gives its icon.
 */
export const BAR_ICON_BUTTON_ATTRIBUTE = 'data-oa-bar-icon-button'

/**
 * Put on a panel hanging off a bar button (S11 1.5, 2.7: the sessions panel, the notice center): the shell draws it in
 * the material of a card, its fill, rim and floating shadow, 392 wide and rounded 10; the panel only places itself.
 */
export const BAR_PANEL_ATTRIBUTE = 'data-oa-bar-panel'
/** Put on such a panel's head row: 40 high in the card's head fill, a line under it, its buttons 26 × 26. */
export const BAR_PANEL_HEAD_ATTRIBUTE = 'data-oa-bar-panel-head'

/** From a top or bottom bar, a panel keeps this far from the window edge on its button's side (S11 1.5). */
const PANEL_EDGE_INSET = 8
/** …and runs to this far from the opposite window edge. */
const PANEL_FAR_INSET = 12
/** The space between a panel and the bar it hangs off; along a side bar also at both of its ends. */
const PANEL_BAR_GAP = 4

/** A rectangle relative to the window frame. */
export interface FrameRect {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

/** Where a panel is held from the window edges. */
export interface PanelInsets {
  readonly left?: number
  readonly right?: number
  readonly top?: number
  readonly bottom?: number
}

/**
 * Where a panel opened from a bar button goes (S11 1.5, the Sessions panel and the notice center): from a top or bottom
 * bar it hangs down (or up) off the bar, against the window edge on the button's side, as tall as the window allows;
 * from a side bar it slides out beside the bar and runs its length, like a tool window.
 * @param edge - the edge of the button's bar.
 * @param bar - the bar, relative to the window frame.
 * @param opener - the button, relative to the window frame.
 * @param size - the window frame's size.
 * @returns the panel's inset from each window edge it is held by.
 */
export function placeOffBar(
  edge: BarEdge, bar: FrameRect, opener: FrameRect, size: { readonly width: number; readonly height: number },
): PanelInsets {
  if (edge === 'left') return { left: bar.right + PANEL_BAR_GAP, top: bar.top + PANEL_BAR_GAP, bottom: size.height - bar.bottom + PANEL_BAR_GAP }
  if (edge === 'right') return { right: size.width - bar.left + PANEL_BAR_GAP, top: bar.top + PANEL_BAR_GAP, bottom: size.height - bar.bottom + PANEL_BAR_GAP }
  const isOnLeftHalf = (opener.left + opener.right) / 2 < size.width / 2
  const side = isOnLeftHalf ? { left: PANEL_EDGE_INSET } : { right: PANEL_EDGE_INSET }
  if (edge === 'bottom') return { ...side, top: PANEL_FAR_INSET, bottom: size.height - bar.top + PANEL_BAR_GAP }
  return { ...side, top: bar.bottom + PANEL_BAR_GAP, bottom: PANEL_FAR_INSET }
}

/**
 * @param element - an element in the window.
 * @param frame - the window frame's box.
 * @returns the element's box relative to the frame.
 */
function frameRect(element: Element, frame: DOMRect): FrameRect {
  const box = element.getBoundingClientRect()
  return { left: box.left - frame.left, top: box.top - frame.top, right: box.right - frame.left, bottom: box.bottom - frame.top }
}

/**
 * Place a panel off the bar its opener is on, from where both are drawn now; an opener on no bar counts as on the top.
 * @param anchor - the button that opened the panel.
 * @param panel - the panel, positioned in the window frame.
 * @returns its insets from the window edges.
 */
export function placeAgainstBar(anchor: HTMLElement, panel: HTMLElement): PanelInsets {
  const frame = panel.offsetParent?.getBoundingClientRect() ?? new DOMRect()
  const bar = anchor.closest(`[${BAR_ATTRIBUTE}]`)
  const edge = (bar?.getAttribute(BAR_ATTRIBUTE) ?? 'top') as BarEdge
  return placeOffBar(edge, frameRect(bar ?? anchor, frame), frameRect(anchor, frame), { width: frame.width, height: frame.height })
}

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
    /** The bar editor on a page of the settings; the shell registers the single occupant. */
    'oa.shell.bar.editor': { kind: 'single'; scope: 'root'; owner: BarEditorProps }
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

/** A run of a confirmation's text: plain, or strong for what the question is about (S14 图 08: the cards and their count). */
export interface ConfirmTextPart {
  readonly text: string
  readonly isStrong?: boolean
}

/** A paragraph of a confirmation's text, in runs; the shell alone decides how a strong run looks. */
export type ConfirmParagraph = readonly ConfirmTextPart[]

/** The pattern of a named value in a translated template (「有 {count}在范围外：{names}」). */
const TEMPLATE_VALUE = /\{(\w+)\}/gu

/**
 * A translated template as a paragraph whose filled-in values are strong, so a translation keeps its own word order.
 * @param template - the template as translated, its values still named (`t(key)` with no values).
 * @param values - what each named value is; a name not given stays as written.
 * @returns the paragraph.
 */
export function strongValues(template: string, values: Readonly<Record<string, string>>): ConfirmParagraph {
  const parts: ConfirmTextPart[] = []
  let plainFrom = 0
  for (const match of template.matchAll(TEMPLATE_VALUE)) {
    const value = values[match[1] ?? '']
    if (value === undefined) continue
    if (match.index > plainFrom) parts.push({ text: template.slice(plainFrom, match.index) })
    parts.push({ text: value, isStrong: true })
    plainFrom = match.index + match[0].length
  }
  if (plainFrom < template.length) parts.push({ text: template.slice(plainFrom) })
  return parts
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

/** One line under a confirmation's body: a dot of its colour, then its words (S9 五: a link the close breaks). */
export interface ConfirmLine {
  /** The dot's CSS colour, such as a kind's colour variable. */
  readonly color: string
  readonly text: string
}

/** A question before something the user may not mean (S6 §4b, S13 §6, 卡片实现规格 8.1). */
export interface ConfirmRequest {
  readonly title: string
  /** An amber warning before the title: something unfinished is listed (S13 §6.3). */
  readonly warning?: boolean
  /**
   * An icon before the title, in the primary tone, naming what the question is about (S14 图 08: the mode switched to).
   * The amber warning takes its place when both are given.
   */
  readonly titleIcon?: ReactNode
  /** A picture under the title, before the body: what the change does, drawn by the asker (S14 图 08: now → after). */
  readonly figure?: ReactNode
  /** The text under the title: one paragraph, or several with strong runs (S14 图 08). */
  readonly body?: string | readonly ConfirmParagraph[]
  /** Lines right under the body, each after a dot of its colour (S9 五: 「代码文件 → 「session.ts」」). */
  readonly lines?: readonly ConfirmLine[]
  /** A fainter paragraph under the body. */
  readonly note?: string
  readonly items?: readonly ConfirmItem[]
  /** The heading over the items ("Still unfinished:"). */
  readonly itemsTitle?: string
  readonly confirmLabel: string
  /**
   * Whether the answer closes, deletes or loses something (closing cards and tabs, deleting a canvas): it is drawn in
   * the danger color and neither answer has the keyboard, so ↩ does nothing. Otherwise the answer is solid in the
   * primary tone, has the keyboard and says ↩, and Cancel says Esc (S13 新建画布, S14 图 08).
   */
  readonly danger: boolean
  /**
   * Whether both answers look the same and neither has the keyboard, so ↩ does nothing: for what loses nothing but
   * cannot be taken back, such as merging. `danger` is false then.
   */
  readonly isEven?: boolean
  /** What it grows from, and whether it lines up with its start (left) or its end (right) edge. */
  readonly anchor: ConfirmAnchor
  readonly align: 'start' | 'end'
  /** A fixed width; without it the box is as wide as its content, from 300 to 420. */
  readonly width?: number
}

/** `ctx.confirm`: one question at a time; a new one answers the open one with no. */
export interface ConfirmService {
  /**
   * Ask.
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
    /** What the bars take of each window edge, provided by `@openatelier/shell`. */
    barInsets: HostObservable<BarInsets>
    /** Whether the bars are hidden, provided by `@openatelier/shell`. */
    barVisibility: HostObservable<BarVisibility>
    /** The bars set aside while something fills the window, provided by `@openatelier/shell`. */
    barsAside: BarsAsideService
    /** The bars' items for menus outside the bars, provided by `@openatelier/shell`. */
    barControls: BarControlsService
    /** Provided by the shell and fed by the canvas. */
    canvasTone: CanvasToneService
    /** Where the shown canvas's bars come from, provided by `@openatelier/shell` and fed by the canvas. */
    barArrangement: BarArrangementService
  }
}
