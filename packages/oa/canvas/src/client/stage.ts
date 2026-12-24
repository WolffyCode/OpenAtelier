/**
 * What the canvas view does with the cards' gestures, kept out of React so each rule reads and tests on its own
 * (0310 §6.2, frozen spec「交互规则 · 手势」); the camera's moves are in `camera-controller.ts`:
 * - a click on the empty canvas clears the focus; a pointer or focus inside a card makes its shown tab the focused
 *   component, and only a click on its header or a tab asks the body for the keyboard;
 * - dragging a header moves the card, dragging an edge or a corner resizes it, never below its kinds' minimum size.
 * @module
 */
import { createElement } from 'react'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ConfirmAnchor, ConfirmLine } from '@openatelier/shell/client/contract'
import type { ContextMenus, ContextMenuTarget, MenuPoint } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import {
  CANVAS_CARD_MENU_TARGET, CANVAS_CARD_TABS_MENU_TARGET, CANVAS_FILES_MENU_TARGET, CANVAS_MENU_TARGET,
  CANVAS_TAB_MENU_TARGET, type CanvasTabMenuItem, type SceneKind, type SceneRequest,
  type UnfinishedTab,
} from '../contract.ts'
import { CHAT_KIND, CHAT_SCENES, type ChatState } from '@openatelier/component-chat/contract'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import { placeHeadAt } from '../layout/placement.ts'
import { SessionDrops, type SessionOverCard } from './session-drop.ts'
import { FileDrops } from './file-drop.ts'
import { HINT_SHOWN_MS } from './gesture-hints.ts'
import { MinimapModel } from './minimap.ts'
import type { CameraController } from './camera-controller.ts'
import { CANVAS_ZOOM_MENU_TARGET, ZOOM_CHIP_OPENER } from './zoom-menu.ts'
import { boundsHitsOf, clampIntoBounds, clampResizeIntoBounds, type BoundsHit, type FitMove } from '../layout/placement.ts'
import { DRAG_MS, type ScreenBox } from './ui/drag-motion.ts'
import { PINNED_Z_BASE } from './ui/screen-placement.ts'
import { snapMove, snapResize, type SnapGuide } from '../layout/snap.ts'
import { isPinned } from '../records.ts'
import { CARD_HEAD_HEIGHT, rectsOverlap, type AreaSize, type Extent, type Point, type WorldRect } from '../layout/world.ts'
import { derived, sameItemsBy, sameSet, ValueSource } from './observable.ts'
import { clampedIntoArea, screenRectOf, worldRectOf } from './screen-rect.ts'
import type { CanvasId, CardId, ComponentId, PinnedPlace, ScreenRect } from '../types.ts'
import type { LinkEdge } from './link-model.ts'
import { paletteVar } from '@openatelier/ui-brand/client/palette'
import type { CanvasModel, DrawnCard, DrawnTab, IntoCardPlan } from './canvas-model.ts'
import type { TypeRegistry, ShownLinkItem } from './registry.ts'
import { KindGlyph, type TabIcon } from './ui/KindGlyph.tsx'
import { CARD_CLOSE_MS, CLOSE_UNDO_MS, type CloseOrigin } from './card-closing.ts'
import type { StageShellServices } from './stage-services.ts'
import type { PageCommandTarget } from './page-commands.ts'

/** A pointer has to move this far before a press becomes a drag (spec「平移」). */
export const DRAG_THRESHOLD_PX = 4
/** How long a card a change of mode moves into the range slides there (S14 三「换的时候」). */
export const FIT_SLIDE_MS = 240
/** A tab's glyph on a row of the close question: the shell's confirm draws row icons at 14 (卡片实现规格 8.1 第 3 条). */
const CONFIRM_ROW_GLYPH_SIZE = 14

/** How near an edge of the canvas area the pointer of a moved card scrolls the canvas that way (演示页 EDGE_PAN_ZONE). */
export const EDGE_PAN_ZONE_PX = 28
/**
 * How far the canvas scrolls in one frame with the pointer at the edge or past it, in screen pixels. Nearer the edge is
 * faster (owner 2026-12-16): the step falls off in a straight line to nothing at {@link EDGE_PAN_ZONE_PX} from it.
 */
export const EDGE_PAN_MAX_STEP_PX = 18
/** A right-click menu, or the 「去哪一张」 chooser, opens this far below the pointer (卡片实现规格 第 18 节 gap 2). */
export const POINTER_MENU_GAP = 2
/** The shared menu opens this far below the point it is given. */
const MENU_OWN_DROP = 4

/** A card as it is drawn on the screen: its box, how high it stacks, where its header ends (stage.headerCardAt). */
interface StackedCard {
  readonly id: CardId
  readonly box: ScreenRect
  readonly z: number
  readonly headBottom: number
}

/**
 * Whether a point lies on a box; the right and bottom edges belong to what is next to it.
 * @param point - the point.
 * @param box - the box, in the same pixels.
 * @returns true when on it.
 */
function isInside(point: Point, box: ScreenRect): boolean {
  return point.x >= box.x && point.x < box.x + box.w && point.y >= box.y && point.y < box.y + box.h
}

/**
 * The point to open a right-click menu at, so it lands {@link POINTER_MENU_GAP} below the pointer.
 * @param pointer - the pointer in viewport pixels.
 * @returns the point for the shared menu.
 */
function belowPointer(pointer: Point): Point {
  return { x: pointer.x, y: pointer.y + POINTER_MENU_GAP - MENU_OWN_DROP }
}

/**
 * @param cardId - the card owning the menu.
 * @returns the id used to keep its head open while the menu has focus.
 */
export function cardMenuOpenerOf(cardId: CardId): string {
  return 'canvas-card-menu:' + cardId
}

/**
 * The opener id a tab's right-click menu publishes while it is open, so the tab can be outlined (卡片实现规格 9.2).
 * @param tabId - the tab.
 * @returns its id as an opener.
 */
export function tabMenuOpenerOf(tabId: ComponentId): string {
  return `canvas-tab-menu:${tabId}`
}

/**
 * The scroll along one axis: toward the near edge positive, the far edge negative, as a pan by the pointer would.
 * @param position - the pointer along the axis, relative to the area's near edge.
 * @param length - the area's length along the axis.
 * @returns whole screen pixels for this frame.
 */
function edgePanAlong(position: number, length: number): number {
  const fromNear = Math.max(0, position)
  const fromFar = Math.max(0, length - position)
  // Whole pixels: at 100% a camera between pixels would blur every card's text.
  if (fromNear < EDGE_PAN_ZONE_PX) return Math.round(EDGE_PAN_MAX_STEP_PX * (1 - fromNear / EDGE_PAN_ZONE_PX))
  if (fromFar < EDGE_PAN_ZONE_PX) return -Math.round(EDGE_PAN_MAX_STEP_PX * (1 - fromFar / EDGE_PAN_ZONE_PX))
  return 0
}

/**
 * One frame of the scroll while a moved card's pointer is near an edge of the canvas area: a pan delta that shows more
 * of the world beyond that edge, zero away from the edges.
 * @param pointer - the pointer relative to the canvas area; it may be outside it.
 * @param area - the canvas area.
 * @returns the pan delta in screen pixels, for {@link CameraController.panBy}.
 */
export function edgePanStep(pointer: Point, area: AreaSize): Point {
  return { x: edgePanAlong(pointer.x, area.width), y: edgePanAlong(pointer.y, area.height) }
}

/** How long a moved card's pointer rests on another card's header before a release merges them (演示页 MERGE_DELAY). */
export const MERGE_DELAY_MS = 120

/**
 * A moved card, or one tab dragged out of it, that merges into another card as tabs when it is released now (spec
 * 4-09, 卡片设计稿 动画二).
 */
export interface MergePreview {
  readonly plan: IntoCardPlan
  readonly sourceId: CardId
  readonly targetId: CardId
  /** The one tab dragged out of `sourceId`; undefined when the whole card is moved. */
  readonly tabId?: ComponentId
}

/** A tab dragged out of its card, drawn as the new card it becomes where it is released (卡片设计稿 动画二). */
export interface DetachedTab {
  readonly cardId: CardId
  readonly tabId: ComponentId
  readonly rect: WorldRect
}

const NOWHERE: readonly WorldRect[] = []

function sameWorldRect(left: WorldRect, right: WorldRect): boolean {
  return left.x === right.x && left.y === right.y && left.w === right.w && left.h === right.h
}

// Without plugins the canvas compiles with no scenes, so the one it opens itself is named as one here.
const CONVERSATION = CHAT_SCENES.conversation as SceneKind

function conversationRequest(session: OaSessionId): SceneRequest {
  const target: ChatState['target'] = { type: 'session', session }
  return { scene: CHAT_SCENES.conversation, target: { target } } as SceneRequest
}

/** What a gesture draws of a card it holds: the sides it moves of a card in the world, or a pinned card's place. */
export type HeldPlace =
  | { readonly kind: 'world'; readonly sides: Partial<WorldRect> }
  | { readonly kind: 'pinned'; readonly place: PinnedPlace }

/**
 * The cards as a gesture draws them: each card's place with what the gesture holding it draws over it.
 * @param drawn - the cards by their records.
 * @param held - what the gestures hold.
 * @returns the cards, the same objects where nothing is held.
 */
function drawnWithHeld(drawn: readonly DrawnCard[], held: ReadonlyMap<CardId, HeldPlace>): readonly DrawnCard[] {
  if (held.size === 0) return drawn
  return drawn.map((card) => {
    const place = held.get(card.record.id)
    if (place === undefined) return card
    if (place.kind === 'pinned') return { ...card, record: { ...card.record, pinned: place.place } }
    return { ...card, rect: { ...card.rect, ...place.sides } }
  })
}

/** The place a card moved by its header left, drawn as a dashed ghost while the move lasts (卡片实现规格 11.2). */
export interface MoveGhost {
  readonly cardId: CardId
  readonly rect: WorldRect
  /** The card merged into another: the ghost fades instead of going at once. */
  readonly isFading: boolean
}

/** How a move's ghost goes: at once (dropped), fading (merged), or once the card is back on it (cancelled). */
export type GhostEnd = 'now' | 'fade' | 'after-back'

/** The chip's destination on release into a header (K5). */
export interface MergeLanding {
  readonly targetId: CardId
  /**
   * The chip's final box in viewport pixels, at the insertion line, surviving tab or overflow button.
   */
  readonly landsAt: ScreenBox | undefined
}

/** The card a release merged into while its merge tint fades, and its tabs that took in a tab of the same content. */
export interface MergedInto {
  readonly cardId: CardId
  readonly keptIds: readonly ComponentId[]
  /** The overflow button was outlined when the user released the chip. */
  readonly onMore?: boolean
}

/** An edge or corner being dragged. */
export type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

/** How much one side grows: by the delta on the far side, by its opposite on the near side. */
function growthOf(movesFar: boolean, movesNear: boolean, delta: number): number {
  if (movesFar) return delta
  if (movesNear) return -delta
  return 0
}

/**
 * The rectangle a resize produces: never below the minimum size, the opposite edges staying where they are.
 * @param start - the card when the drag began.
 * @param edge - the edge or corner dragged.
 * @param delta - how far it moved, in world pixels.
 * @param min - the card's minimum size.
 * @returns the new rectangle.
 */
export function resizedRect(start: WorldRect, edge: ResizeEdge, delta: Point, min: Extent): WorldRect {
  const movesWest = edge.includes('w')
  const movesNorth = edge.includes('n')
  const w = Math.max(min.w, start.w + growthOf(edge.includes('e'), movesWest, delta.x))
  const h = Math.max(min.h, start.h + growthOf(edge.includes('s'), movesNorth, delta.y))
  return {
    x: movesWest ? start.x + start.w - w : start.x,
    y: movesNorth ? start.y + start.h - h : start.y,
    w,
    h,
  }
}

/**
 * Which side of one axis a resize from an edge or corner moves.
 * @param edge - the edge or corner dragged.
 * @param near - the edge letter of the axis's near side (w, n).
 * @param far - the edge letter of the axis's far side (e, s).
 * @returns the side it moves; undefined when it moves neither.
 */
function sideOf(edge: ResizeEdge, near: 'w' | 'n', far: 'e' | 's'): 'near' | 'far' | undefined {
  if (edge.includes(near)) return 'near'
  if (edge.includes(far)) return 'far'
  return undefined
}

/**
 * The sides a resize from an edge or corner changes. Only these are written: a side another window changed while
 * this one dragged stays as that window left it.
 * @param rect - the rectangle the resize produced.
 * @param edge - the edge or corner dragged.
 * @returns the changed fields of the rectangle.
 */
export function resizedFields(rect: WorldRect, edge: ResizeEdge): Partial<WorldRect> {
  return {
    ...edge.includes('w') ? { x: rect.x, w: rect.w } : {},
    ...edge.includes('e') ? { w: rect.w } : {},
    ...edge.includes('n') ? { y: rect.y, h: rect.h } : {},
    ...edge.includes('s') ? { h: rect.h } : {},
  }
}

/** What the stage needs of the shared menu: opening one, closing it, and which control opened it. */
export type StageMenus = Pick<ContextMenus, 'open' | 'close' | 'opener'>

/** One tab in its card's 「⌄ n」 list. */
export interface TabListEntry {
  readonly tabId: ComponentId
  readonly name: string
  readonly kind: string
  /** The path of the file it shows, for a kind whose tabs are files. */
  readonly file: string | undefined
  readonly isShown: boolean
}

/** A tab to scroll into sight in its card's strip. */
export interface TabToReveal {
  readonly cardId: CardId
  readonly tabId: ComponentId
}

/** The view's handle on the canvas: the model plus the gestures that change it. */
export class StageController {
  private disposed = false
  private readonly pending = new Set<() => void>()

  /** Cancel the stage's work before the plugin disconnects the model. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.stopEdgePan()
    for (const cancel of this.pending) cancel()
    this.pending.clear()
    this.cancelLanding = undefined
    this.cancelPreview = undefined
  }

  /** Each cancellation handle also identifies its own release, even if a browser reuses timer ids. */
  private later(ms: number, run: () => void, onCancel?: () => void): (() => void) | undefined {
    if (this.disposed) {
      onCancel?.()
      return undefined
    }
    const cancel = (): void => {
      if (!this.pending.delete(cancel)) return
      clearTimeout(timer)
      onCancel?.()
    }
    const timer = setTimeout(() => {
      this.pending.delete(cancel)
      run()
    }, ms)
    this.pending.add(cancel)
    return cancel
  }

  /**
   * @param model - the canvas.
   * @param registry - the registered types.
   * @param camera - the window's camera.
   * @param foreground - whether the window is in front.
   * @param openMenu - opens the shared context menu for a target at a viewport point.
   */
  constructor(
    readonly model: CanvasModel,
    readonly registry: TypeRegistry,
    readonly camera: CameraController,
    readonly foreground: HostObservable<boolean>,
    private readonly menus: StageMenus,
    private readonly shell: StageShellServices,
  ) {
    const held = derived([model.focused, this.renamingCard, this.renaming, this.detachedTab, model.links.panel], () => {
      const renamedTab = this.renaming.getSnapshot()
      const cards = [
        model.focused.getSnapshot()?.cardId,
        this.renamingCard.getSnapshot(),
        renamedTab === undefined ? undefined : model.component(renamedTab)?.cardId,
        this.detachedTab.getSnapshot()?.cardId,
        model.links.panel.getSnapshot()?.cardId,
      ]
      return new Set(cards.filter(cardId => cardId !== undefined))
    }, sameSet)
    this.mounted = model.view.mountedAround(held)
    this.drawnNow = derived([model.drawn, this.heldPlaces], () => drawnWithHeld(model.drawn.getSnapshot(), this.heldPlaces.getSnapshot()))
    this.minimap = new MinimapModel({
      storage: shell.storage,
      drawn: model.drawn, focused: model.focused, maximized: model.maximized, extent: model.extent, registry,
      pointed: derived([model.links.preview, model.drawn], () => this.pointedOutOfSight(), sameItemsBy(sameWorldRect)),
    })
    this.sessionDrops = new SessionDrops((point) => {
      const type = registry.effective(CHAT_KIND)
      if (!type || this.isMaximized()) return
      return placeHeadAt(type.defaultSize, camera.worldAt(point), model.bounds())
    }, (session, point) => {
      const state: ChatState = { target: { type: 'session', session } }
      const first = { kind: CHAT_KIND, mode: 'state', state } as const
      model.createDroppedCard(first, camera.worldAt(point)).catch(reportFailure)
    }, {
      over: drag => this.lightSessionDrop(drag),
      drop: (drag) => { this.openSessionInCard(drag) },
    })
    this.fileDrops = new FileDrops({
      labelOf: cardId => model.filesDropLabelOf(cardId),
      isOutOfReach: cardId => model.isShownTabOutOfReach(cardId),
      onRefusedDrop: () => {
        this.shell.toasts.show({ kind: 'hint', text: this.shell.outOfReachDrop(), ms: HINT_SHOWN_MS })
      },
      // Files let go on the empty canvas: the menu asks where they go (S9 L6).
      onBlankDrop: (files, point) => {
        this.openMenu({ kind: CANVAS_FILES_MENU_TARGET, value: { canvasId: this.canvasId, files } }, point)
      },
    })
  }

  /** Where the open the pointer is on goes, as far as that is out of sight. */
  private pointedOutOfSight(): readonly WorldRect[] {
    const preview = this.model.links.preview.getSnapshot()
    if (preview === undefined) return NOWHERE
    const cards = this.model.drawn.getSnapshot().filter(card => preview.cards.includes(card.record.id) && !isPinned(card.record))
    const rects = [...cards.map(card => card.rect), ...preview.landing === undefined ? [] : [preview.landing]]
    const seen = this.camera.usableViewport()
    return rects.filter(rect => !rectsOverlap(rect, seen))
  }

  /**
   * Light the card a conversation dragged out of a directory is over.
   * @param drag - the conversation and the cards; undefined lights none.
   * @returns whether the card takes it: it shows conversations, and the drag came from a tab that lists them.
   */
  private lightSessionDrop(drag: SessionOverCard | undefined): boolean {
    const from = drag === undefined || this.isMaximized() ? undefined : this.listingTabOf(drag.from)
    if (drag === undefined || from === undefined || !this.model.links.isPickable(from.item, drag.over)) {
      this.model.links.drop.set(undefined)
      return false
    }
    const open = { request: conversationRequest(drag.session), into: drag.over }
    const isOpenThere = this.model.linkDestination({ from: from.tabId, scene: from.item.scene, open })?.kind === 'switch'
    this.model.links.drop.set({ item: from.item, cardId: drag.over, label: this.shell.sessionDropLabel(isOpenThere) })
    return true
  }

  private openSessionInCard(drag: SessionOverCard): void {
    const from = this.listingTabOf(drag.from)
    if (from === undefined) return
    this.model.open(conversationRequest(drag.session), {
      from: from.tabId, card: drag.over, alwaysNew: true, userInitiated: true,
    }).catch(reportFailure)
  }

  /** The tab a card shows, when it lists conversations for the user to open. */
  private listingTabOf(cardId: CardId): { readonly tabId: ComponentId; readonly item: ShownLinkItem } | undefined {
    const tabId = this.model.drawn.getSnapshot().find(card => card.record.id === cardId)?.selected
    const item = tabId === undefined ? undefined : this.model.links.openingOf(tabId, CONVERSATION)
    return tabId === undefined || item?.listing === undefined ? undefined : { tabId, item }
  }

  /** Files dragged in from the system: the card that would take them now. */
  readonly fileDrops: FileDrops
  readonly sessionDrops: SessionDrops

  /** The map of the canvas that comes up while it or a card is moved (C4). */
  readonly minimap: MinimapModel

  /**
   * The cards drawn now (C11): the ones near the viewport, and the ones the window works with wherever they are — the
   * focused card (its keyboard and what is half typed), a card or tab being renamed, the linkage panel's card, the card
   * a tab is dragged out of.
   */
  readonly mounted: HostObservable<ReadonlySet<CardId>>

  /**
   * The cards a move or a resize holds, and what it draws of them: a gesture draws its card every frame and writes the
   * record once, on release (0313 第六单), so until then the record alone does not say where the card is.
   */
  readonly heldPlaces = new ValueSource<ReadonlyMap<CardId, HeldPlace>>(new Map())

  /**
   * The cards where they are drawn now: their records with what a gesture holding them draws over them. Whatever is
   * drawn along with a card during a gesture reads this, the link lines' ends (主人 12-19: the arrow stayed where the
   * dragged card had been).
   */
  readonly drawnNow: HostObservable<readonly DrawnCard[]>

  /**
   * Draw a card as a gesture holds it, until {@link letGo}.
   * @param cardId - the card.
   * @param place - what the gesture draws of it.
   */
  hold(cardId: CardId, place: HeldPlace): void {
    this.heldPlaces.set(new Map([...this.heldPlaces.getSnapshot(), [cardId, place]]))
  }

  /**
   * The gesture let the card go: it is drawn by its record again, the one the release wrote if it wrote one.
   * @param cardId - the card.
   */
  letGo(cardId: CardId): void {
    const held = this.heldPlaces.getSnapshot()
    if (!held.has(cardId)) return
    const rest = new Map(held)
    rest.delete(cardId)
    this.heldPlaces.set(rest)
  }

  /**
   * Open the shared menu for a target.
   * @param target - what the menu is about.
   * @param point - where it opens, in viewport pixels.
   */
  private openMenu(target: ContextMenuTarget, point: Point): void {
    this.menus.open(target, point)
  }

  /** The control whose menu is open now, as its opener id; null without one. */
  get menuOpener(): HostObservable<string | null> {
    return this.menus.opener
  }

  /** The canvas shown now; a card's header reads it when its menu opens. */
  get canvasId(): CanvasId {
    return this.model.currentCanvas.getSnapshot()
  }

  /**
   * Read a card id off the DOM.
   * @param raw - the `data-oa-card` value.
   * @returns the card id.
   */
  cardIdOf(raw: string): CardId {
    return brandString<CardId>(raw)
  }

  /**
   * Read a tab id off the DOM.
   * @param raw - the `data-tab` value.
   * @returns the component id.
   */
  componentIdOf(raw: string): ComponentId {
    return brandString<ComponentId>(raw)
  }

  /**
   * Open 「卡片公共」 where the header's blank was right-clicked (卡片实现规格 9.2 D6), 2 below the pointer and across to the
   * right (第 18 节); the card takes the focus.
   * @param cardId - the card.
   * @param pointer - the pointer in viewport pixels.
   */
  openCardMenu(cardId: CardId, pointer: Point): void {
    this.focusCard(cardId, false)
    this.menus.open(
      { kind: CANVAS_CARD_MENU_TARGET, value: { canvasId: this.canvasId, cardId } },
      belowPointer(pointer),
      { opener: cardMenuOpenerOf(cardId) },
    )
  }

  /**
   * Open a tab's menu where it was right-clicked, 2 below the pointer (卡片实现规格 第 18 节); its card takes the focus,
   * the tab shown stays as it is, and the tab is outlined while the menu is open (9.2 右键时). The point is kept: a
   * question one of its items asks grows from there.
   * @param cardId - the tab's card.
   * @param tabId - the tab right-clicked.
   * @param pointer - the pointer in viewport pixels.
   */
  openTabMenu(cardId: CardId, tabId: ComponentId, pointer: Point): void {
    this.tabMenuPoint = pointer
    this.focusCard(cardId, false)
    this.menus.open(
      { kind: CANVAS_TAB_MENU_TARGET, value: { canvasId: this.canvasId, cardId, tabId } },
      belowPointer(pointer),
      { opener: tabMenuOpenerOf(tabId) },
    )
  }

  /** Where the last tab menu opened, in viewport pixels. */
  tabMenuPoint: Point = { x: 0, y: 0 }

  /**
   * Open the list of a card's tabs from its 「⌄ n」, from the button's bottom-left corner across to the right
   * (卡片实现规格 4.3, 第 18 节).
   * @param cardId - the card.
   * @param anchor - the button's bottom-left corner in viewport pixels.
   */
  openCardTabsMenu(cardId: CardId, anchor: Point): void {
    this.openMenu({ kind: CANVAS_CARD_TABS_MENU_TARGET, value: { canvasId: this.canvasId, cardId } }, anchor)
  }

  /**
   * Show a tab picked from its card's 「⌄ n」 and scroll it into sight, even when it is shown already.
   * @param cardId - the card.
   * @param tabId - the tab.
   */
  pickTab(cardId: CardId, tabId: ComponentId): void {
    this.clickTab(cardId, tabId)
    this.tabToReveal.set({ cardId, tabId })
  }

  /** The tab last picked from a 「⌄ n」, for its strip to scroll into sight: a new value each pick. */
  readonly tabToReveal = new ValueSource<TabToReveal | undefined>(undefined)

  /**
   * The stored tabs of a card, in strip order.
   * @param cardId - the card.
   * @returns their ids; none for a card not drawn.
   */
  tabsOf(cardId: CardId): readonly ComponentId[] {
    return this.drawnCard(cardId)?.tabs.flatMap(tab => tab.kind === 'component' ? [tab.record.id] : []) ?? []
  }

  /**
   * A card's stored tabs as 「⌄ n」 lists them, in strip order (卡片实现规格 4.3).
   * @param cardId - the card.
   * @returns each tab's name, kind and file, and whether it is the one shown; none for a card not drawn.
   */
  tabListOf(cardId: CardId): readonly TabListEntry[] {
    const card = this.drawnCard(cardId)
    if (card === undefined) return []
    return card.tabs.flatMap(tab => tab.kind === 'component'
      ? [{
        tabId: tab.record.id, name: this.tabNameOf(tab.record.id), kind: tab.record.kind, file: this.tabIconOf(tab.record.id).file,
        isShown: tab.record.id === card.selected,
      }]
      : [])
  }

  /**
   * The name a tab shows: the one the user gave it, else its kind's live title, else its kind's name.
   * @param tabId - a stored tab.
   * @returns the name; the id for a tab that is gone.
   */
  tabNameOf(tabId: ComponentId): string {
    const tab = this.model.component(tabId)
    if (tab === undefined) return tabId
    const type = this.registry.effective(tab.kind)
    const title = type?.title({ id: tab.id, cardId: tab.cardId, hostId: tab.hostId }, tab.state)?.getSnapshot()
    return tab.alias ?? title ?? type?.label() ?? tab.kind
  }

  /**
   * Whether a tab can be copied: its kind says how to start a new one (卡片实现规格 10.4 内容是新实例).
   * @param tabId - the tab.
   * @returns true when it can.
   */
  canDuplicate(tabId: ComponentId): boolean {
    const tab = this.model.component(tabId)
    return tab !== undefined && this.registry.effective(tab.kind)?.hasStart === true
  }

  /**
   * What a tab's kind puts first in its menu (卡片实现规格 3.3): none for a grid tab or a tab whose kind is gone.
   * @param tabId - the tab.
   * @returns the kind's items, or a promise of them.
   */
  kindTabMenuOf(tabId: ComponentId): readonly CanvasTabMenuItem[] | Promise<readonly CanvasTabMenuItem[]> {
    const tab = this.model.component(tabId)
    const type = tab === undefined ? undefined : this.registry.effective(tab.kind)
    if (tab === undefined || type === undefined) return []
    return type.tabMenu({ id: tab.id, cardId: tab.cardId, hostId: tab.hostId }, tab.state)
  }

  /**
   * The kind of a stored tab and its name (卡片实现规格 3.1 菜单小标题); an uninstalled kind is named by its id.
   * @param tabId - the tab.
   * @returns the kind and its name; undefined for a tab that is gone.
   */
  kindOfTab(tabId: ComponentId): { readonly kind: string; readonly name: string } | undefined {
    const tab = this.model.component(tabId)
    if (tab === undefined) return undefined
    return { kind: tab.kind, name: this.registry.effective(tab.kind)?.label() ?? tab.kind }
  }

  /**
   * 复制页签: a new tab of the same kind right of this one.
   * @param tabId - the tab.
   */
  duplicateTab(tabId: ComponentId): void {
    this.model.duplicateTab(tabId).catch(reportFailure)
  }

  /**
   * 拆成新卡: the tab into a card of its own beside its card.
   * @param tabId - the tab.
   */
  splitTab(tabId: ComponentId): void {
    this.model.splitTab(tabId).catch(reportFailure)
  }

  /**
   * 关闭其他页签 (卡片实现规格 8.3): every other tab of its card closes; when one of them has not finished something,
   * after asking once, from where the tab's menu opened.
   * @param tabId - the tab kept.
   */
  closeOtherTabs(tabId: ComponentId): void {
    this.closeOtherTabsAsking(tabId).catch(reportFailure)
  }

  private async closeOtherTabsAsking(tabId: ComponentId): Promise<void> {
    const cardId = this.model.component(tabId)?.cardId
    const unfinished = this.model.unfinishedOn(this.canvasId).filter(tab => tab.cardId === cardId && tab.componentId !== tabId)
    if (unfinished.length > 0) {
      const copy = this.shell.closingCopy
      const point = this.tabMenuPoint
      const anchor = { x: point.x, y: point.y, width: MENU_POINT_SIZE, height: MENU_POINT_SIZE }
      const question: CloseQuestion = { title: copy.otherTabsQuestion(), confirmLabel: copy.closeOthers(), unfinished, anchor, align: 'start' }
      const isSure = await this.askToClose(question)
      if (!isSure) return
    }
    if (!this.disposed) await this.model.closeOtherTabs(tabId)
  }

  /**
   * Open the zoom menu from the zoom chip, or shut it when the chip opened it (S11 1.6).
   * @param point - where it opens, in viewport pixels.
   */
  toggleZoomMenu(point: MenuPoint): void {
    if (this.menus.opener.getSnapshot() === ZOOM_CHIP_OPENER) {
      this.menus.close()
      return
    }
    this.menus.open({ kind: CANVAS_ZOOM_MENU_TARGET, value: { canvasId: this.canvasId } }, point, { opener: ZOOM_CHIP_OPENER })
  }

  /**
   * Open the empty canvas's menu.
   * @param screen - the pointer relative to the canvas area, for the world point new cards go to.
   * @param point - the pointer in viewport pixels, where the menu opens.
   */
  openCanvasMenu(screen: Point, point: Point): void {
    this.openMenu({ kind: CANVAS_MENU_TARGET, value: { canvasId: this.canvasId, at: this.camera.worldAt(screen) } }, point)
  }

  /**
   * A new card with a grid tab where the user right-clicked (卡片实现规格 9.4): its header's centre on the point.
   * @param pointer - the world point.
   */
  newCardAt(pointer: Point): void {
    this.model.createCard({ pointer, userInitiated: true }).catch(reportFailure)
  }

  /** Where the pointer is over the canvas area, in its pixels; undefined while it is elsewhere (on a bar, out of the window). */
  private pointerInArea: Point | undefined = undefined

  /**
   * Follow the pointer over the canvas area, for ⇧⌘D.
   * @param screen - where it is in the area's pixels; undefined once it leaves.
   */
  trackPointer(screen: Point | undefined): void {
    this.pointerInArea = screen
  }

  /**
   * Where the pointer is over the canvas area now, in its pixels: the 「去哪一张」 chooser opens there.
   * @returns the point; undefined while the pointer is elsewhere.
   */
  pointerOverArea(): Point | undefined {
    return this.pointerInArea
  }

  /**
   * ⇧⌘D (S10 第四节): a blank card with its header's centre under the pointer, or in the middle of the view when the
   * pointer is not on the canvas; a maximized card is restored first (卡片实现规格 7).
   */
  newCardFromKeys(): void {
    const maximized = this.model.maximized.getSnapshot()
    if (maximized !== undefined) this.toggleMaximize(maximized)
    const screen = this.pointerInArea
    if (screen === undefined) {
      this.model.createBlankCardInView().catch(reportFailure)
      return
    }
    this.newCardAt(this.camera.worldAt(screen))
  }

  /**
   * Aim at a card (spec 2-06 ⇧⌘2, S3): the camera flies it to the middle, back to 100% first when zoomed below
   * readable; a maximized other card is restored first.
   * @param cardId - the card.
   */
  aimAtCard(cardId: CardId): void {
    this.model.aimAt(cardId).catch(reportFailure)
  }

  /**
   * Make a card's shown tab the focused component; an empty card only comes to the front.
   * @param cardId - the card.
   * @param requestKeyboard - a click on the header or a tab.
   */
  focusCard(cardId: CardId, requestKeyboard: boolean): void {
    const selected = this.drawnCard(cardId)?.selected
    if (selected === undefined) {
      this.model.focus(undefined, false)
      this.model.raise(cardId)
      return
    }
    this.model.focus({ cardId, componentId: selected }, requestKeyboard)
  }

  /**
   * Show a tab and ask its body for the keyboard: a click on a tab.
   * @param cardId - the card.
   * @param tabId - the tab.
   */
  clickTab(cardId: CardId, tabId: ComponentId): void {
    this.model.selectTab(cardId, tabId).catch(reportFailure)
    this.model.focus({ cardId, componentId: tabId }, true)
  }

  /**
   * Add a grid tab after a card's last tab and show it: the header's 新增页签 and the card menu's (卡片实现规格 10.1).
   * @param cardId - the card.
   */
  addTab(cardId: CardId): void {
    this.model.addGridTab(cardId).catch(reportFailure)
  }

  /**
   * Turn a grid tab into a component of the kind whose icon was picked (卡片实现规格 10.3).
   * @param gridId - the grid tab.
   * @param kind - the kind.
   */
  pickInGrid(gridId: ComponentId, kind: string): void {
    this.model.convertGrid(gridId, kind).catch(reportFailure)
  }

  /**
   * Make again a tab whose content could not be made (「没建成，请重试」).
   * @param placeholderId - the tab.
   */
  retryStart(placeholderId: ComponentId): void {
    this.model.retryStart(placeholderId)
  }

  /**
   * Close one tab (卡片实现规格 8.2): its ×, 「关闭页签」 and ⌘W. A tab that has not finished something, or sends a link
   * line out to another card, asks first (S9 规则表「关有联动的卡」); the only tab of its card closes the card (D13), with
   * the card's question and its undo.
   * @param tabId - the tab.
   */
  closeTab(tabId: ComponentId): void {
    this.closeTabAsking(tabId).catch(reportFailure)
  }

  /**
   * What ⌘W acts on once the right Sidebar hands it to the canvas (G6): the focused tab, closed the way its × does.
   * @returns the target for `resolvePageCommand`.
   */
  pageCommandTarget(): PageCommandTarget {
    const { model } = this
    return {
      focused: model.focused,
      isShown: focus => model.isShown(focus),
      isClosing: focus => model.isClosing(focus),
      close: (tabId) => { this.closeTab(tabId) },
    }
  }

  /**
   * Close a card, keeping its record to reopen (卡片实现规格 8.1): its ×, ⇧⌘W and 「关闭卡片」. When a tab of it has not
   * finished something it asks first; the card fades out, and a bar offers to undo it for six seconds.
   * @param cardId - the card.
   */
  closeCard(cardId: CardId): void {
    this.closeCardAsking(cardId).catch(reportFailure)
  }

  /** Cards fading out on their way to closing (8.1 第 4 条): drawn still, going. */
  readonly closingCards = new ValueSource<ReadonlySet<CardId>>(new Set(), sameSet)

  /**
   * Open a closed card again as it was, as the focused card: the undo of a close.
   * @param cardId - the card.
   */
  reopenCard(cardId: CardId): void {
    this.model.reopenCard(cardId).catch(reportFailure)
  }

  /**
   * ⇧⌘T (画布交互规格 6.2): open the card of this canvas closed last again, however long ago.
   * @returns whether there was one.
   */
  reopenLastClosed(): boolean {
    const cardId = this.model.lastClosedCard()
    if (cardId === undefined) return false
    this.reopenCard(cardId)
    return true
  }

  private async closeTabAsking(tabId: ComponentId): Promise<void> {
    const cardId = this.model.component(tabId)?.cardId ?? this.cardIdOfShownTab(tabId)
    const card = this.model.drawn.getSnapshot().find(drawn => drawn.record.id === cardId)
    if (card !== undefined && card.tabs.length === 1) {
      await this.closeCardAsking(card.record.id)
      return
    }
    const work = this.model.unfinishedOf(tabId)
    if (cardId !== undefined) {
      // Only the lines this tab sends out break: the lines into its card stay with the card (S9 规则表「关有联动的卡」).
      const brokenLinks = this.brokenLinksOfTab(tabId, cardId)
      const unfinished = work === undefined ? [] : [{ cardId, componentId: tabId, work }]
      if (unfinished.length > 0 || brokenLinks.lines.length > 0) {
        const title = this.shell.closingCopy.tabQuestion(this.tabNameOf(tabId))
        const isSure = await this.askToClose({ ...this.closeButtonQuestion(title, unfinished, { cardId, tabId }), brokenLinks })
        if (!isSure) return
      }
    }
    if (!this.disposed) await this.model.close(tabId)
  }

  private async closeCardAsking(cardId: CardId): Promise<void> {
    const name = this.cardNameOf(cardId)
    const unfinished = this.model.unfinishedOn(this.canvasId).filter(tab => tab.cardId === cardId)
    const brokenLinks = this.brokenLinksOf(cardId)
    if (unfinished.length > 0 || brokenLinks.lines.length > 0) {
      const question = this.closeButtonQuestion(this.shell.closingCopy.cardQuestion(name), unfinished, { cardId })
      const isSure = await this.askToClose({ ...question, brokenLinks })
      if (!isSure) return
    }
    const canClose = await this.fadeOut(cardId)
    if (!canClose || this.disposed) return
    const isClosed = await this.model.closeHere(cardId)
    if (isClosed) this.offerUndo(cardId, name)
  }

  private offerUndo(cardId: CardId, name: string): void {
    if (this.disposed) return
    const copy = this.shell.closingCopy
    this.shell.toasts.show({
      kind: 'undo', text: copy.closed(name), ms: CLOSE_UNDO_MS, undoTitle: copy.undoTip(), onUndo: () => { this.reopenCard(cardId) },
    })
  }

  /**
   * Ask before closing tabs that have not finished something (8.1 第 3 条, 8.3): one list for every close, each tab with
   * its glyph, its name and 「没保存」 or 「进程在跑」, under 「下面这些会一起关掉：」.
   */
  private async askToClose(question: CloseQuestion): Promise<boolean> {
    const cancelled = Promise.withResolvers<boolean>()
    const cancel = () => { cancelled.resolve(false) }
    if (this.disposed) return false
    this.pending.add(cancel)
    try {
      return await Promise.race([this.confirmClose(question), cancelled.promise])
    } finally {
      this.pending.delete(cancel)
    }
  }

  private confirmClose(question: CloseQuestion): Promise<boolean> {
    const copy = this.shell.closingCopy
    const hasUnfinished = question.unfinished.length > 0
    const links = question.brokenLinks
    const hasLinks = links !== undefined && links.lines.length > 0
    // Links alone are no warning: only something unfinished is (S9 规则表「关有联动的卡」).
    return this.shell.confirm.ask({
      title: question.title,
      warning: hasUnfinished,
      ...hasLinks ? { body: copy.linkedBody(links.cardCount), lines: links.lines } : {},
      ...hasUnfinished ? { itemsTitle: copy.goingWith() } : {},
      items: question.unfinished.map(tab => ({
        icon: createElement(KindGlyph, { ...this.tabIconOf(tab.componentId), size: CONFIRM_ROW_GLYPH_SIZE }),
        label: this.tabNameOf(tab.componentId),
        state: tab.work.kind === 'unsaved' ? copy.unsaved() : copy.running(),
        tone: tab.work.kind === 'unsaved' ? 'attention' : 'muted',
      })),
      confirmLabel: question.confirmLabel,
      danger: true,
      anchor: question.anchor,
      align: question.align,
    })
  }

  /** The close button a question grows from, its end edge on the button's (第 18 节). */
  private closeButtonQuestion(title: string, unfinished: readonly UnfinishedTab[], origin: CloseOrigin): CloseQuestion {
    const area = this.camera.area.getSnapshot()
    // A card off the screen has no button to grow from: the question opens at the top right of the canvas.
    const anchor = this.shell.closeAnchorOf(origin) ?? { x: area.width, y: 0, width: 0, height: 0 }
    return { title, confirmLabel: this.shell.closingCopy.close(), unfinished, anchor, align: 'end' }
  }

  /**
   * The links closing a card breaks (S9 五): a line per card its tabs open into, 「类、类 → 『去处』」, then one per card
   * whose tabs open into it, 「『来源』 → 类」; each in the colour of its first kind in source order. The cards stay.
   * @param cardId - the card closing.
   * @returns the lines, none when it is linked with no other card, and how many cards it is linked with.
   */
  private brokenLinksOf(cardId: CardId): BrokenLinks {
    const goingTo = new Map<CardId, LinkEdge['items']>()
    const comingFrom = new Map<CardId, LinkEdge['items']>()
    for (const edge of this.model.links.edges.getSnapshot()) {
      const items = askedItemsOf(edge)
      const isOut = edge.fromCard === cardId && edge.toCard !== cardId
      const isIn = edge.toCard === cardId && edge.fromCard !== cardId
      if (items !== undefined && isOut) addItems(goingTo, edge.toCard, items)
      if (items !== undefined && isIn) addItems(comingFrom, edge.fromCard, items)
    }
    const linkedCards = new Set([...goingTo.keys(), ...comingFrom.keys()])
    return { cardCount: linkedCards.size, lines: this.linkLines(goingTo, comingFrom) }
  }

  /**
   * The links closing one tab of a card with others breaks (S9 规则表「关有联动的卡」, 主人 12-19): only the lines it sends
   * out, one per card it opens into; the lines into its card stay, as the card does.
   * @param tabId - the tab closing.
   * @param cardId - its card.
   * @returns the lines and how many cards they go to; none when the tab sends no line out.
   */
  private brokenLinksOfTab(tabId: ComponentId, cardId: CardId): BrokenLinks {
    const goingTo = new Map<CardId, LinkEdge['items']>()
    for (const edge of this.model.links.edges.getSnapshot()) {
      const items = askedItemsOf(edge)
      const isOut = edge.fromComponent === tabId && edge.toCard !== cardId
      if (items !== undefined && isOut) addItems(goingTo, edge.toCard, items)
    }
    return { cardCount: goingTo.size, lines: this.linkLines(goingTo, new Map()) }
  }

  /** A line per linked card, 「类、类 → 『去处』」 out then 「『来源』 → 类」 in, each in the colour of its first kind in source order. */
  private linkLines(
    goingTo: ReadonlyMap<CardId, LinkEdge['items']>, comingFrom: ReadonlyMap<CardId, LinkEdge['items']>,
  ): ConfirmLine[] {
    const copy = this.shell.closingCopy
    return [
      ...[...goingTo].map(([other, items]) => ({
        color: paletteVar(items[0].color), text: copy.linkOut(items, this.cardNameOf(other)),
      })),
      ...[...comingFrom].map(([other, items]) => ({
        color: paletteVar(items[0].color), text: copy.linkIn(this.cardNameOf(other), items),
      })),
    ]
  }

  /** Let a card fade out before it closes; with reduced motion it goes at once. */
  private async fadeOut(cardId: CardId): Promise<boolean> {
    if (this.disposed) return false
    if (this.shell.isMotionReduced()) return true
    this.closingCards.set(new Set([...this.closingCards.getSnapshot(), cardId]))
    const completed = await new Promise<boolean>((resolve) => {
      this.later(CARD_CLOSE_MS, () => { resolve(true) }, () => { resolve(false) })
    })
    this.closingCards.set(new Set([...this.closingCards.getSnapshot()].filter(closing => closing !== cardId)))
    return completed
  }

  /**
   * What stands for a tab where a question lists it (卡片实现规格 8.1 第 3 条).
   * @param tabId - the tab.
   * @returns its icon, without a kind when it is gone or its kind is not installed.
   */
  tabIconOf(tabId: ComponentId): TabIcon {
    const tab = this.model.component(tabId)
    if (tab === undefined) return { type: undefined }
    const type = this.registry.effective(tab.kind)
    return { type, file: type?.iconFileOf(tab.state) }
  }

  /** Cards sliding to a new place, drawn with their place eased: into the range a change of mode gives (S14 三). */
  readonly slidingCards = new ValueSource<ReadonlySet<CardId>>(new Set(), sameSet)

  /**
   * What the zoom chip is drawn as on its bar now, as the shell says: the minimap keeps to the corner near it (S11 1.7).
   * @returns the element; undefined while the chip is off the bars.
   */
  zoomChip(): HTMLElement | undefined {
    return this.shell.zoomChip()
  }

  /** Let cards ease to their new place; with reduced motion they jump. */
  private slide(cardIds: readonly CardId[]): void {
    if (this.shell.isMotionReduced()) return
    this.slidingCards.set(new Set([...this.slidingCards.getSnapshot(), ...cardIds]))
    this.later(FIT_SLIDE_MS, () => {
      this.slidingCards.set(new Set([...this.slidingCards.getSnapshot()].filter(cardId => !cardIds.includes(cardId))))
    })
  }

  /**
   * Move cards of the canvas shown into the range a change of mode gives (S14 三): they slide there, or jump with reduced motion.
   * @param moves - from the model's planFitInto, once the mode is changed.
   * @returns the write.
   */
  moveCardsIn(moves: readonly FitMove<CardId>[]): Promise<void> {
    this.slide(moves.map(move => move.id))
    return this.model.moveCards(this.model.currentCanvas.getSnapshot(), moves)
  }

  /** The card a tab being made is shown in: a placeholder has no stored record yet. */
  private cardIdOfShownTab(tabId: ComponentId): CardId | undefined {
    const isTheTab = (tab: DrawnTab): boolean => (tab.kind === 'component' ? tab.record.id : tab.placeholder.id) === tabId
    return this.model.drawn.getSnapshot().find(card => card.tabs.some(isTheTab))?.record.id
  }

  /** The name a card goes by in the question and the bar (8.1 卡名). */
  private cardNameOf(cardId: CardId): string {
    return this.model.cardNameOf(cardId)?.name ?? cardId
  }

  /**
   * Maximize a card, or restore the maximized one (spec 4-11): the header's buttons, a double click on the header,
   * ⇧⌘↩ and the card menu.
   * @param cardId - the card asking.
   */
  toggleMaximize(cardId: CardId): void {
    if (this.isMaximized()) {
      this.model.restore()
      return
    }
    this.model.maximize(cardId)
  }

  /** @returns whether a card fills the canvas. */
  isMaximized(): boolean {
    return this.model.maximized.getSnapshot() !== undefined
  }

  /** The guides of the card being moved, in world coordinates; empty when no card snaps. */
  readonly guides = new ValueSource<readonly SnapGuide[]>([])
  /** The range's sides a moved or resized card is stopped at now: each lights along the card (S14 五, 图 11). */
  readonly boundsHits = new ValueSource<readonly BoundsHit[]>([])
  /** The range's edges the arrow keys' move of the canvas is stopped at now: each lights as long as it shows (C3b). */
  readonly keyPanEdges = new ValueSource<readonly BoundsHit[]>([])

  /** The tab whose name is being typed in, in this window. */
  readonly renaming = new ValueSource<ComponentId | undefined>(undefined)

  /**
   * Turn a tab's name into a field to type its new name in: a double click on it, 重命名页签….
   * @param tabId - a stored tab.
   */
  startRename(tabId: ComponentId): void {
    if (this.model.component(tabId) !== undefined) this.renaming.set(tabId)
  }

  /**
   * Leave the name field: with what was typed (↩, a click elsewhere), or without (Esc).
   * @param tabId - the tab.
   * @param typed - the new name, undefined to keep the old one.
   * @param given - the name its kind gives it now.
   */
  finishRename(tabId: ComponentId, typed: string | undefined, given: string): void {
    if (this.renaming.getSnapshot() === tabId) this.renaming.set(undefined)
    if (typed !== undefined) this.model.renameTab(tabId, typed, given).catch(reportFailure)
  }

  /** The card whose name is being typed in, in this window (S7 重命名卡片). */
  readonly renamingCard = new ValueSource<CardId | undefined>(undefined)

  /**
   * Turn a card's tab strip into a field to type the card's name in (重命名卡片…).
   * @param cardId - the card.
   */
  startCardRename(cardId: CardId): void {
    if (this.drawnCard(cardId) !== undefined) this.renamingCard.set(cardId)
  }

  /**
   * Leave the card's name field: with what was typed (↩, a click elsewhere), or without (Esc).
   * @param cardId - the card.
   * @param typed - the new name, undefined to keep the old one; nothing typed gives the card back the name its tabs give.
   */
  finishCardRename(cardId: CardId, typed: string | undefined): void {
    if (this.renamingCard.getSnapshot() === cardId) this.renamingCard.set(undefined)
    if (typed !== undefined) this.model.renameCard(cardId, typed).catch(reportFailure)
  }

  /**
   * Whether a card's tab strip is folded to the tab shown and 「⌄ n」 (卡片实现规格 21).
   * @param cardId - the card.
   * @returns true when it is.
   */
  isTabStripCollapsed(cardId: CardId): boolean {
    return this.drawnCard(cardId)?.record.tabStripCollapsed === true
  }

  /**
   * 收起页签条 / 展开页签条.
   * @param cardId - the card.
   */
  toggleTabStrip(cardId: CardId): void {
    this.model.collapseTabStrip(cardId, !this.isTabStripCollapsed(cardId)).catch(reportFailure)
  }

  /**
   * Where a moved card goes: snapped to the cards in sight, unless ⌘ is held (spec 4-06). Shows the guides it snaps to.
   * @param cardId - the card being moved.
   * @param moved - where the drag puts it.
   * @param isSnapping - false while ⌘ is held.
   * @returns the place to draw it and, on release, to write.
   */
  movedPlace(cardId: CardId, moved: WorldRect, isSnapping: boolean): WorldRect {
    if (!isSnapping) {
      this.guides.set([])
      return this.keptInBounds(moved, clampIntoBounds(moved, this.model.bounds()))
    }
    const snapped = snapMove(moved, this.othersInSight(cardId), this.camera.camera.getSnapshot().zoom)
    this.guides.set(snapped.guides)
    return this.keptInBounds(snapped.rect, clampIntoBounds(snapped.rect, this.model.bounds()))
  }

  /**
   * Where a resized card goes: the sides the drag moves snap to the cards in sight, never making it smaller than
   * `least`, unless ⌘ is held (spec 4-07). Shows the guides it snaps to.
   * @param cardId - the card being resized.
   * @param resized - where the drag puts it, already no smaller than `least`.
   * @param edge - the edge or corner dragged.
   * @param least - the least size its kinds allow.
   * @param isSnapping - false while ⌘ is held.
   * @returns the rectangle to draw it at and, on release, to write.
   */
  resizedPlace(cardId: CardId, resized: WorldRect, edge: ResizeEdge, least: Extent, isSnapping: boolean): WorldRect {
    if (!isSnapping) {
      this.guides.set([])
      return this.keptInBounds(resized, clampResizeIntoBounds(resized, this.model.bounds()))
    }
    const sides = { across: sideOf(edge, 'w', 'e'), down: sideOf(edge, 'n', 's') }
    const snapped = snapResize(resized, sides, least, this.othersInSight(cardId), this.camera.camera.getSnapshot().zoom)
    this.guides.set(snapped.guides)
    return this.keptInBounds(snapped.rect, clampResizeIntoBounds(snapped.rect, this.model.bounds()))
  }

  /** Light the sides the range stopped a card at, and give the place it was kept at (S14 五). */
  private keptInBounds(wanted: WorldRect, kept: WorldRect): WorldRect {
    this.boundsHits.set(boundsHitsOf(wanted, kept, this.model.bounds()))
    return kept
  }

  /** The other open cards in the world that are in sight: what a moved or resized card snaps to (演示页 viewportShare). */
  private othersInSight(cardId: CardId): WorldRect[] {
    const inSight = this.camera.viewport()
    return this.model.drawn.getSnapshot()
      .filter(card => card.record.id !== cardId && card.record.status === 'open' && !isPinned(card.record))
      .map(card => card.rect)
      .filter(rect => rectsOverlap(rect, inSight))
  }

  /** The move ended: take the guides, the merge preview and a dragged-out tab away and stop scrolling at the edge. */
  endMove(): void {
    this.stopEdgePan()
    this.clearMerge()
    this.guides.set([])
    this.boundsHits.set([])
    this.detachedTab.set(undefined)
  }

  /** The ghost of a card being moved; undefined while none is. */
  readonly moveGhost = new ValueSource<MoveGhost | undefined>(undefined)

  /**
   * A card has started moving by its header: its place is kept as a ghost.
   * @param cardId - the card.
   * @param rect - where it was.
   */
  startMove(cardId: CardId, rect: WorldRect): void {
    this.moveGhost.set({ cardId, rect, isFading: false })
  }

  /**
   * The move ended: the ghost goes at once when the card is dropped, fades when it merged into another, and goes once
   * the card has flown back to it when the move was cancelled.
   * @param end - how the move ended.
   */
  endMoveGhost(end: GhostEnd): void {
    const ghost = this.moveGhost.getSnapshot()
    if (ghost === undefined) return
    if (end === 'fade') {
      this.moveGhost.set({ ...ghost, isFading: true })
      return
    }
    if (end === 'now') {
      this.moveGhost.set(undefined)
      return
    }
    this.later(DRAG_MS.back, () => { if (this.moveGhost.getSnapshot() === ghost) this.moveGhost.set(undefined) })
  }

  /** The card a release merged into, while its merge tint fades (K5); undefined while none does. */
  readonly landingCard = new ValueSource<MergedInto | undefined>(undefined)
  /** The last release into a header, for the chip to fly to; taken once read. */
  private landing: MergeLanding | undefined
  private cancelLanding: (() => void) | undefined

  /**
   * A release puts tabs into a header: the chip flies to the insertion line, the tabs open there one after another,
   * and the header's merge tint fades a little later; a tab one merges into flashes as the tint fades, and the chip
   * flies to it when every tab merges (卡片实现规格 11.2「并入」).
   * @param landing - the header, the plan the preview showed and where the chip lands.
   */
  land(landing: MergeLanding & { readonly plan: IntoCardPlan; readonly onMore?: boolean }): void {
    const { targetId, landsAt, plan } = landing
    this.landing = { targetId, landsAt }
    this.landingCard.set({
      cardId: targetId, keptIds: plan.merged.map(merge => merge.kept),
      ...landing.onMore && { onMore: true },
    })
    this.cancelLanding?.()
    this.cancelLanding = this.later(DRAG_MS.tabInDelay + DRAG_MS.tint, () => { this.landingCard.set(undefined) })
    this.expectArrivals(plan.moved, DRAG_MS.tabInDelay)
  }

  /**
   * Take the release the chip flies to; the chip asks once, when it goes.
   * @returns where it lands; undefined when the chip goes for any other reason.
   */
  takeLanding(): MergeLanding | undefined {
    const landing = this.landing
    this.landing = undefined
    return landing
  }

  /**
   * Consume a tab's opening delay once, when it mounts after a drop.
   * @param tabId - the arriving tab.
   * @returns its delay or undefined if it did not arrive in this drop.
   */
  arrivalOf(tabId: ComponentId): number | undefined {
    const arrival = this.arrivals.get(tabId)
    if (arrival === undefined) return undefined
    this.arrivals.delete(tabId)
    return Math.max(0, arrival - performance.now())
  }

  /**
   * Tabs that arrive in a strip by a release open one after another from a moment on (K5).
   * @param tabIds - the tabs, in their order.
   * @param after - when the first opens, in milliseconds from now.
   */
  expectArrivals(tabIds: readonly ComponentId[], after: number): void {
    const now = performance.now()
    for (const [index, tabId] of tabIds.entries()) this.arrivals.set(tabId, now + after + index * DRAG_MS.tabStagger)
  }

  private readonly arrivals = new Map<ComponentId, number>()

  /**
   * Open each tab that a press in a list puts into a card's strip to its width, as one merged into it opens.
   * @returns stop following.
   */
  followListedArrivals(): () => void {
    const { arrival } = this.model.links
    return arrival.subscribe(() => {
      const arrived = arrival.getSnapshot()
      if (arrived === undefined || arrived.wasOpen || arrived.item.listing === undefined) return
      const isInStrip = this.tabsOf(arrived.cardId).length > 1
      if (isInStrip) this.expectArrivals([arrived.componentId], 0)
    })
  }

  /** The merge a release makes now; undefined while the pointer has not rested on a header that takes the card. */
  readonly mergePreview = new ValueSource<MergePreview | undefined>(undefined)
  /** Where the merge chip follows the pointer, relative to the canvas area. */
  readonly mergePointer = new ValueSource<Point>({ x: 0, y: 0 })
  private mergeCandidate: CardId | undefined
  private cancelPreview: (() => void) | undefined

  /**
   * The card whose header is under a point, apart from one card: the topmost card there decides (演示页 mergeTargetAt),
   * so a dragged card or tab lying over a header does not hide it, and a header half under another card counts only
   * where it shows. It is read from where the model draws each card and how they stack, not from the page: asking the
   * page means laying it all out again and hit-testing every element, on every frame a drag moves or scrolls at an edge
   * (拖出页签 spent half its frames in elementsFromPoint).
   * @param at - the point, relative to the canvas area.
   * @param exceptId - the card moved, or the card a tab is dragged out of.
   * @param covers - what lies over the canvas and takes presses (the bars, a menu, a question, a panel), relative to the
   *   canvas area: a point on one of them is on no card.
   * @returns the card, when the point is on its header; undefined on any other card's body, a cover or the empty canvas.
   */
  headerCardAt(at: Point, exceptId: CardId, covers: readonly ScreenRect[]): CardId | undefined {
    if (covers.some(cover => isInside(at, cover))) return undefined
    let topmost: StackedCard | undefined
    for (const card of this.model.drawn.getSnapshot()) {
      if (card.record.id === exceptId) continue
      const stacked = this.stackedCardOf(card)
      if (!isInside(at, stacked.box)) continue
      if (topmost !== undefined && topmost.z > stacked.z) continue
      topmost = stacked
    }
    if (topmost === undefined || at.y >= topmost.headBottom) return undefined
    return topmost.id
  }

  /**
   * Where a card is drawn on the screen, how high it stacks and where its header ends, as the card layer draws it.
   * @param card - the card.
   * @returns its box relative to the canvas area, its stacking and the bottom of its header there.
   */
  private stackedCardOf(card: DrawnCard): StackedCard {
    const { id, pinned, z } = card.record
    const camera = this.camera.camera.getSnapshot()
    if (this.model.maximized.getSnapshot() === id) {
      // A maximized card fills the whole window at 100%, above everything (卡片实现规格 7).
      const area = this.camera.area.getSnapshot()
      const box = { x: 0, y: 0, w: area.width, h: area.height }
      return { id, box, z: Number.POSITIVE_INFINITY, headBottom: box.y + CARD_HEAD_HEIGHT }
    }
    if (pinned !== undefined) {
      // Pinned cards sit above every card in the world (PINNED_Z_BASE), in their own order, at the zoom they were pinned at.
      const box = clampedIntoArea(pinned, this.camera.area.getSnapshot())
      return { id, box, z: PINNED_Z_BASE + z, headBottom: box.y + CARD_HEAD_HEIGHT * pinned.scale }
    }
    // Where the card is drawn, scaled on a range that follows the window (C8b); its header keeps its height.
    const box = screenRectOf(card.rect, camera)
    // From far away a card is one face, all of it header (C1, C5).
    const tier = this.camera.tier.getSnapshot()
    const isAllHead = tier === 'summary' || tier === 'block'
    return { id, box, z, headBottom: isAllHead ? box.y + box.h : box.y + CARD_HEAD_HEIGHT * camera.zoom }
  }

  /**
   * Follow the card header under a moved card's pointer (spec 4-09): resting {@link MERGE_DELAY_MS} on the header of a
   * card that takes it shows the merge preview; another header or none takes the preview away.
   * @param sourceId - the card moved, or the card a dragged-out tab comes from.
   * @param targetId - the card whose header is under the pointer; undefined over anything else.
   * @param pointer - the pointer relative to the canvas area.
   * @param tabId - the tab dragged out of `sourceId`; undefined when the whole card is moved.
   */
  hoverHeader(sourceId: CardId, targetId: CardId | undefined, pointer: Point, tabId?: ComponentId): void {
    this.mergePointer.set(pointer)
    const isTarget = targetId !== undefined && this.isMergeTarget(sourceId, targetId, tabId)
    const candidate = isTarget ? targetId : undefined
    if (candidate === this.mergeCandidate) return
    this.clearMerge()
    this.mergeCandidate = candidate
    if (candidate === undefined) return
    // About to merge, the card is a chip that lines up with nothing: its guides go with the preview.
    this.cancelPreview = this.later(MERGE_DELAY_MS, () => {
      this.guides.set([])
      const source = this.model.cards.getSnapshot().find(card => card.id === sourceId)
      const shown = tabId ?? source?.selected
      if (!source || !shown || !this.isMergeTarget(sourceId, candidate, tabId)) return
      const tabIds = tabId === undefined ? source.componentIds : [tabId]
      const plan = this.model.planIntoCard(sourceId, tabIds, candidate, shown)
      this.mergePreview.set({ sourceId, targetId: candidate, plan, ...tabId === undefined ? {} : { tabId } })
    })
  }

  /**
   * Merge a card into another as tabs: a release over the merge preview.
   * @param sourceId - the card moved.
   * @param targetId - the card it merges into.
   */
  mergeCard(sourceId: CardId, targetId: CardId): void {
    this.trackMerge(this.model.mergeCard(sourceId, targetId))
  }

  /** Where a tab dragged out of its card is drawn as the card it becomes; undefined while none is. */
  readonly detachedTab = new ValueSource<DetachedTab | undefined>(undefined)
  /** Where the card a dragged-out tab was drawn as last showed on the screen, for the chip it turns into (K5). */
  lastDetachedBox: ScreenBox | undefined

  /**
   * Put one tab dragged out of its card into another card: a release over the merge preview.
   * @param tabId - the tab.
   * @param targetId - the card it goes into.
   */
  mergeTab(tabId: ComponentId, targetId: CardId): void {
    this.trackMerge(this.model.mergeTab(tabId, targetId))
  }

  private trackMerge(write: Promise<void>): void {
    const cancel = this.cancelLanding
    void write.catch((error: unknown) => {
      // An older refusal must not cancel a later release, even into the same card.
      if (cancel !== undefined && cancel === this.cancelLanding) {
        cancel()
        this.cancelLanding = undefined
        this.landing = undefined
        this.arrivals.clear()
        this.landingCard.set(undefined)
      }
      reportFailure(error)
    })
  }

  /**
   * Take a tab out of its card into a new card: a release of a dragged-out tab anywhere but a header that takes it.
   * @param tabId - the tab.
   * @param rect - the new card, as large as the card the tab left.
   */
  detachTab(tabId: ComponentId, rect: WorldRect): void {
    this.model.detachTab(tabId, rect).catch(reportFailure)
  }

  /**
   * Move a tab to another place in its own strip: a release of a tab dragged along it.
   * @param tabId - the tab.
   * @param before - the tab it now comes before; null for the end.
   */
  moveTab(tabId: ComponentId, before: ComponentId | null): void {
    this.model.moveTab(tabId, before).catch(reportFailure)
  }

  private clearMerge(): void {
    this.cancelPreview?.()
    this.cancelPreview = undefined
    this.mergeCandidate = undefined
    if (this.mergePreview.getSnapshot() !== undefined) this.mergePreview.set(undefined)
  }

  /**
   * Whether a card takes a moved card as tabs: the model allows the merge and the tab it shows opens (an archived or
   * broken card takes nothing, 演示页 mergeTargetAt).
   */
  private isMergeTarget(sourceId: CardId, targetId: CardId, tabId: ComponentId | undefined): boolean {
    const target = this.drawnCard(targetId)
    const isAllowed = tabId === undefined ? this.model.canMerge(sourceId, targetId) : this.model.canMergeTab(tabId, targetId)
    if (target === undefined || !isAllowed) return false
    const shown = target.tabs.find(tab => tab.kind === 'component' && tab.record.id === target.selected)
    if (shown?.kind !== 'component') return false
    const { record } = shown
    const type = this.registry.effective(record.kind)
    if (type === undefined || !type.parse(record.state).ok) return false
    const availability = type.availability({ id: record.id, cardId: record.cardId, hostId: record.hostId }, record.state)
    return (availability?.getSnapshot().kind ?? 'ok') === 'ok'
  }

  private edgePanFrame: number | undefined
  private edgePanPointer: Point = { x: 0, y: 0 }
  private afterEdgePan: () => void = () => {}

  /**
   * Scroll the canvas while a moved card's pointer is near an edge of the canvas area, faster nearer it, until it
   * leaves the edge or the move ends ({@link endMove}). Call it on every move. The scroll goes on without new pointer
   * events, so after each frame the card is drawn again under the pointer, which now covers another world point.
   * @param pointer - the pointer relative to the canvas area.
   * @param redraw - places the moved card again.
   */
  edgePan(pointer: Point, redraw: () => void): void {
    if (this.disposed) return
    this.edgePanPointer = pointer
    this.afterEdgePan = redraw
    const step = edgePanStep(pointer, this.camera.area.getSnapshot())
    const isAtEdge = step.x !== 0 || step.y !== 0
    if (!isAtEdge) {
      this.stopEdgePan()
      return
    }
    this.edgePanFrame ??= requestAnimationFrame(this.edgePanTick)
  }

  /** Stop scrolling at the edge. */
  stopEdgePan(): void {
    if (this.edgePanFrame !== undefined) cancelAnimationFrame(this.edgePanFrame)
    this.edgePanFrame = undefined
    this.afterEdgePan = () => {}
  }

  private readonly edgePanTick = (): void => {
    this.camera.panBy(edgePanStep(this.edgePanPointer, this.camera.area.getSnapshot()))
    this.afterEdgePan()
    if (this.edgePanFrame !== undefined) this.edgePanFrame = requestAnimationFrame(this.edgePanTick)
  }

  /**
   * Pin a card to the screen where it is seen, at the zoom it is seen at, or put a pinned card back in the world where
   * it is seen (no smaller than its kinds allow). A pinned card is kept wholly inside the canvas area. Back in the world
   * it takes the zoom of the moment, so it changes size only when the canvas was zoomed meanwhile (owner 2026-12-16).
   * @param cardId - the card.
   */
  togglePin(cardId: CardId): void {
    const card = this.drawnCard(cardId)
    if (card === undefined) return
    const { camera, area } = this.camera
    const view = camera.getSnapshot()
    const pinned = card.record.pinned
    if (pinned === undefined) {
      const seen = { ...screenRectOf(card.rect, view), scale: view.zoom }
      this.model.pinCard(cardId, clampedIntoArea(seen, area.getSnapshot())).catch(reportFailure)
      return
    }
    const min = card.minSize
    const world = worldRectOf(clampedIntoArea(pinned, area.getSnapshot()), view)
    this.model.unpinCard(cardId, { ...world, w: Math.max(world.w, min.w), h: Math.max(world.h, min.h) }).catch(reportFailure)
  }

  /**
   * @param cardId - the card.
   * @returns whether it is pinned to the screen.
   */
  isPinned(cardId: CardId): boolean {
    const card = this.drawnCard(cardId)
    return card !== undefined && isPinned(card.record)
  }

  /**
   * Move or resize a pinned card on the screen.
   * @param cardId - the card.
   * @param pinned - its new place on the screen.
   */
  placePinned(cardId: CardId, pinned: PinnedPlace): void {
    this.model.pinCard(cardId, clampedIntoArea(pinned, this.camera.area.getSnapshot())).catch(reportFailure)
  }

  /** Clear the focus: a click on the empty canvas. */
  clearFocus(): void {
    this.model.focus(undefined, false)
  }

  /**
   * Store where a card's drag or resize ended.
   * @param cardId - the card.
   * @param moved - the sides the gesture moved: x and y for a drag, {@link resizedFields} for a resize.
   */
  placeCard(cardId: CardId, moved: Partial<WorldRect>): void {
    this.model.moveCard(cardId, moved).catch(reportFailure)
  }

  private drawnCard(cardId: CardId): DrawnCard | undefined {
    return this.model.drawn.getSnapshot().find(card => card.record.id === cardId)
  }
}

/** A question before closing tabs that have not finished something: what it says and where it grows from. */
interface BrokenLinks {
  readonly cardCount: number
  readonly lines: readonly ConfirmLine[]
}

interface CloseQuestion {
  readonly title: string
  readonly confirmLabel: string
  readonly unfinished: readonly UnfinishedTab[]
  /** The links the close breaks (S9 五): how many other cards it is linked with, and a line per card. */
  readonly brokenLinks?: BrokenLinks
  readonly anchor: ConfirmAnchor
  readonly align: 'start' | 'end'
}

/** A question asked from a menu grows from the point the menu opened at. */
const MENU_POINT_SIZE = 1

/** The links of a line a close asks about: listed content is opened again by the next press, so losing its line costs nothing. */
function askedItemsOf(edge: LinkEdge): LinkEdge['items'] | undefined {
  const [first, ...rest] = edge.items.filter(item => item.listing === undefined)
  return first === undefined ? undefined : [first, ...rest]
}

function addItems(byCard: Map<CardId, LinkEdge['items']>, cardId: CardId, items: LinkEdge['items']): void {
  const kept = byCard.get(cardId)
  if (kept === undefined) {
    byCard.set(cardId, items)
    return
  }
  const added = items.filter(item => !kept.includes(item))
  if (added.length > 0) byCard.set(cardId, [...kept, ...added])
}

function reportFailure(error: unknown): void {
  console.error('canvas: a card change failed', error)
}
