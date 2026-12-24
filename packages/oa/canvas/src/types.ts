/**
 * Canvas record ids and records shared by the Host (storage) and browser programs; types only. Every record field later
 * phases need is here from v1, so 1b and later do not bump the domain version and clear the owner's canvas.
 * @module @openatelier/canvas/types
 */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { HostId } from '@openatelier/hosts/types'
import type { CanvasBounds, CanvasMode } from './extent.ts'

/** The id of one canvas. */
export type CanvasId = Branded<'openatelier.canvasId'>
/** The id of one card on a canvas. */
export type CardId = Branded<'openatelier.cardId'>
/** The id of one component (tab) in a card. */
export type ComponentId = Branded<'openatelier.componentId'>

/**
 * A stored canvas. A deleted canvas goes into the recently deleted canvases with its cards and stays there until it is
 * restored: nothing deletes it for good (owner, S13 §7).
 */
export interface CanvasRecord {
  readonly id: CanvasId
  readonly name: string
  /** The stored canvas color name. On read, `projectColorOf` validates it and returns a `ProjectColorName`. */
  readonly color: string
  /** Place in the canvas list, smallest first; fractions, so moving one canvas changes only its own. */
  readonly order: number
  /** The canvas made on first start: it cannot be deleted. Only `ensureCanvas` writes it, on one canvas. */
  readonly isDefault?: true
  readonly status: 'open' | 'deleted'
  /** When it was deleted. */
  readonly deletedAt?: number
  /** How many open canvases came before it when it was deleted: restoring puts it back there. */
  readonly deletedIndex?: number
  /** Where a window left it, so the next window that shows it, and a restore, come back to it (S13 §11). */
  readonly view?: CanvasView
  /** Its mode when it is not the unlimited canvas, which it is without one (S14). */
  readonly extent?: StoredExtent
  /** Where its bar buttons are once the user moved one; without it, where {@link CanvasDefaults} has them. */
  readonly barLayout?: CanvasBarLayout
  /** Its bars are hidden (S11 1.4 第 8 条, ⇧⌘\). */
  readonly barsHidden?: true
}

/**
 * What the user made the default of every canvas, one record for the whole store; without it, what the software comes
 * with. The mode is copied into a canvas when it is made and changes nothing of it later; the bars are followed by every
 * canvas without bars of its own, so changing them here changes those canvases at once.
 */
export interface CanvasDefaults {
  readonly id: 'new-canvas'
  /** The mode a new canvas starts in; the unlimited canvas when left out. */
  readonly mode?: Exclude<CanvasMode, 'free'>
  /** Where the bar buttons are; the shell's own layout when left out. */
  readonly barLayout?: CanvasBarLayout
}

/** The defaults a window changes; `null` goes back to what the software comes with. */
export interface CanvasDefaultsFields {
  readonly mode?: Exclude<CanvasMode, 'free'> | null
  readonly barLayout?: CanvasBarLayout | null
}

/**
 * Where one canvas's bar buttons are, as the shell lays them out (S11 1.1): for each window edge, the registration ids
 * of the buttons at the two ends of its bar, in order. The canvas keeps it; what the ids, edges and
 * parts mean is the shell's.
 */
export type CanvasBarLayout = Readonly<Record<'top' | 'left' | 'right' | 'bottom', CanvasBarRow>>

/** The buttons at the two ends of one bar, by registration id. */
export interface CanvasBarRow {
  readonly start: readonly string[]
  readonly end: readonly string[]
}

/**
 * A bounded canvas's mode and the range set when it was switched to (S14 二): world coordinates, `right` with left, top
 * and bottom, `down` with left, right and top, `fixed` with all four. Later the range keeps this top-left corner and
 * takes the size of the card area the window has now; cards laid out in this range scale with it (C8b).
 */
export interface StoredExtent {
  readonly mode: Exclude<CanvasMode, 'free'>
  readonly base: CanvasBounds
}

/**
 * The camera a canvas was left at and the card that had the focus. Each window moves its own camera; it reads this
 * when it starts showing the canvas, and writes it when it stops, hides, or its camera rests.
 */
export interface CanvasView {
  readonly camera: { readonly x: number; readonly y: number; readonly zoom: number }
  readonly focusCardId?: CardId
}

/** The canvas fields a window changes: renaming, recoloring, or where it left the canvas. Only what changed is sent. */
export interface CanvasPatchFields {
  readonly name?: string
  readonly color?: string
  readonly view?: CanvasView
  /** A new mode and range; `null` takes the canvas back to the unlimited canvas. */
  readonly extent?: StoredExtent | null
  /** Where its bar buttons now are; `null` has it follow {@link CanvasDefaults} again. */
  readonly barLayout?: CanvasBarLayout | null
  /** `true` hides its bars, `null` shows them again. */
  readonly barsHidden?: true | null
}

/** A rectangle on the screen: CSS pixels from the top-left corner of the canvas area. */
export interface ScreenRect {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

/**
 * Where a card pinned to the screen stays, and how large it is drawn there. The card keeps the zoom it was pinned at,
 * so pinning and unpinning at one zoom do not resize its header and content (owner 2026-12-16), and zooming the canvas
 * later leaves it as it is; its layout size is the screen size divided by `scale`.
 */
export interface PinnedPlace extends ScreenRect {
  /** The canvas zoom when the card was pinned. */
  readonly scale: number
}

/**
 * How one tab opens one kind of content it opens (S9, as 1.x's jump rules): a new card each time; the card of a group,
 * opened beside the tab the first time and kept for the group (「新增后固定」, the group may hold kinds of several tabs);
 * or a card the user picked (「选择已有」).
 */
export type LinkRule =
  | { readonly choice: 'new' }
  | { readonly choice: 'pin'; readonly group: string }
  | { readonly choice: 'existing'; readonly cardId: CardId }

/** A tab's own link rules, by scene: only those that differ from what its kind opens them with. */
export type LinkRules = { readonly [scene: string]: LinkRule }

/** A stored card: world rectangle, stacking order, selected tab and lifecycle. */
export interface CardRecord {
  readonly id: CardId
  readonly canvasId: CanvasId
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly z: number
  readonly selected?: ComponentId
  readonly status: 'pending' | 'open' | 'closed'
  readonly closedAt?: number
  /** Pinned to the screen: drawn here whatever the camera does; the world rectangle is not used meanwhile. */
  readonly pinned?: PinnedPlace
  /**
   * The link groups this card is the card of (「新增后固定」): what a tab opens through one of them goes here while the
   * card is open. Written with the card when a group first opens one; a card closed is a card not wanted, so the group
   * opens a new one next time, and reopening the card brings the group back.
   */
  readonly linkGroups?: readonly string[]
  /** The tab strip folded to the tab shown and 「⌄ n」 (卡片实现规格 21); each card keeps its own. */
  readonly tabStripCollapsed?: true
  /** The card's name as the user gave it (重命名卡片…), over the one its tabs give (8.1); it no longer follows them. */
  readonly name?: string
}

/** A stored component, one tab of a card. Only the layout fields are checked here; the kind's own schema checks `state`. */
export interface ComponentRecord {
  readonly id: ComponentId
  readonly cardId: CardId
  readonly order: number
  readonly kind: string
  readonly hostId?: HostId
  /**
   * The project directory on that host the tab works in. Kept for when tabs come from several hosts and projects
   * (S11 四, E5); nothing writes or shows it yet.
   */
  readonly projectDir?: string
  readonly state: JsonValue
  /** The tab's name as the user renamed it, over the one its kind gives. */
  readonly alias?: string
  readonly release: 'none' | 'releasing' | 'released'
  readonly releaseIdentity?: string
  /** The tab that opened this one through a link; going back to it (spec 6-04) starts here. */
  readonly openedFrom?: ComponentId
  /** How this tab opens what it opens, where the user changed it; the tab takes them along to another card. */
  readonly linkRules?: LinkRules
}

/** The table names of the domain. */
export type CanvasTable = 'canvases' | 'cards' | 'components' | 'defaults'

/** Every record of the domain at one moment. */
export interface CanvasSnapshot {
  readonly canvases: readonly CanvasRecord[]
  readonly cards: readonly CardRecord[]
  readonly components: readonly ComponentRecord[]
  /** The defaults the user set; left out while they are what the software comes with. */
  readonly defaults?: CanvasDefaults
}

/**
 * The card fields a window changes on a card that already exists. Only what this window changed is sent, so two windows
 * changing different fields of one card never overwrite each other; `null` removes an optional field. A patch can open a
 * closed card again (`status: 'open'`); closing goes through `close-card`, which the Host settles.
 */
export interface CardPatchFields {
  readonly x?: number
  readonly y?: number
  readonly w?: number
  readonly h?: number
  readonly z?: number
  readonly selected?: ComponentId | null
  readonly status?: CardRecord['status']
  readonly closedAt?: number | null
  readonly pinned?: PinnedPlace | null
  readonly tabStripCollapsed?: true | null
  readonly name?: string | null
}

/** The ownership and state the plugin saw when deciding which tab survives a merge. */
interface MergeParticipant {
  readonly id: ComponentId
  readonly cardId: CardId
  readonly state: JsonValue
}

/**
 * One change of a window's write. A window never sends a whole record over one it already shows: it sends the fields
 * it changed, a new state, a tab's name, or what the user meant (close this tab, close this card). The Host settles each against
 * what is stored when the write's turn comes, so a window acting on an old view cannot undo another window's change.
 * `keepsCard` of `close-tab` says the window still holds a placeholder tab in the card (memory only, 0310 §3.1), so the
 * card stays open when its last stored tab closes. `component-alias` names a tab as the user renamed it, or with `null`
 * gives it back the name its kind gives (卡片实现规格 4.2 重命名). `release-card` takes back a card a window wrote for a placeholder
 * whose tab did not land: the Host deletes it only while it is still pending with no tab, so a window that cannot tell
 * whether its write landed (the reply was lost) never closes a card that did open. `move-tab` moves a tab into a card,
 * before one of its tabs or, with `before: null`, after the last; a card it leaves empty goes (merging a card into
 * another, spec 4-09, moves each of its tabs in one write). The canvas changes say what the user meant too: a new canvas
 * goes after the last, `move-canvas` puts one before another open canvas or last, `delete-canvas` moves one into the
 * recently deleted canvases and `restore-canvas` brings it back. `defaults-patch` changes what new canvases start with and
 * which bars the canvases without their own have.
 */
export type CanvasChange =
  | { readonly type: 'card'; readonly value: CardRecord }
  | { readonly type: 'card-patch'; readonly id: CardId; readonly fields: CardPatchFields }
  | { readonly type: 'component'; readonly value: ComponentRecord }
  | { readonly type: 'component-state'; readonly id: ComponentId; readonly state: JsonValue }
  | { readonly type: 'component-alias'; readonly id: ComponentId; readonly alias: string | null }
  /** Set a tab's link rules by scene; `null` takes one back to its kind's. Scenes not named are kept. */
  | { readonly type: 'component-links'; readonly id: ComponentId; readonly rules: { readonly [scene: string]: LinkRule | null } }
  | { readonly type: 'close-tab'; readonly id: ComponentId; readonly keepsCard: boolean }
  | { readonly type: 'close-card'; readonly id: CardId }
  | { readonly type: 'release-card'; readonly id: CardId }
  | { readonly type: 'move-tab'; readonly id: ComponentId; readonly sourceId: CardId; readonly cardId: CardId; readonly before: ComponentId | null }
  | { readonly type: 'merge-tab'; readonly incoming: MergeParticipant; readonly kept: MergeParticipant; readonly state?: JsonValue }
  | {
    readonly type: 'create-canvas'
    readonly id: CanvasId
    readonly name: string
    readonly color: string
    /** The range it starts in, from the default mode; left out for the unlimited canvas. */
    readonly extent?: StoredExtent
  }
  | { readonly type: 'canvas-patch'; readonly id: CanvasId; readonly fields: CanvasPatchFields }
  | { readonly type: 'move-canvas'; readonly id: CanvasId; readonly before: CanvasId | null }
  | { readonly type: 'delete-canvas'; readonly id: CanvasId }
  | { readonly type: 'restore-canvas'; readonly id: CanvasId }
  | { readonly type: 'defaults-patch'; readonly fields: CanvasDefaultsFields }

/** A change as storage takes it and the follow stream sends it back: a whole record put into its table, or a delete. */
export type StoredChange =
  | { readonly type: 'canvas'; readonly value: CanvasRecord }
  | { readonly type: 'card'; readonly value: CardRecord }
  | { readonly type: 'component'; readonly value: ComponentRecord }
  | { readonly type: 'defaults'; readonly value: CanvasDefaults }
  | { readonly type: 'delete'; readonly table: CanvasTable; readonly id: string }

/**
 * A place in one Host run's commit order: `epoch` names the run, `seq` counts its commits. It is not stored; a window
 * uses it to tell which of its own writes a baseline or a later commit already holds.
 */
export interface CanvasRevision {
  readonly epoch: string
  readonly seq: number
}

/**
 * Where one write stands among the writes of the window sending it. Each call is its own request and two requests may
 * reach the Host in either order, so the Host applies a window's writes by `seq`, not by arrival.
 */
export interface WriteTicket {
  /** The window sending: one id for each window's records. */
  readonly writer: string
  /** The write's place among the window's writes, counting from 1. */
  readonly seq: number
  /** Every write of the window up to this one has had its answer, so none of them is still on its way. */
  readonly answeredThrough: number
}

/** Frames of the follow stream: the whole snapshot first, then each committed change, each with its revision. */
export type CanvasFollowFrame =
  | { readonly type: 'baseline'; readonly value: CanvasSnapshot; readonly revision: CanvasRevision }
  | { readonly type: 'commit'; readonly change: StoredChange; readonly revision: CanvasRevision }
