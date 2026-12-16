/**
 * What the canvas view does with gestures, kept out of React so each rule reads and tests on its own
 * (0310 §6.2, frozen spec「交互规则 · 手势」):
 * - ⌘ + left drag on the empty canvas pans, from 4 pixels on, until the button or ⌘ is released (1a: empty canvas only);
 * - ⌘ + wheel and pinch zoom around the pointer; a plain wheel on the empty canvas does nothing;
 * - a click on the empty canvas clears the focus; a pointer or focus inside a card makes its shown tab the focused
 *   component, and only a click on its header or a tab asks the body for the keyboard;
 * - dragging a header moves the card, dragging an edge or a corner resizes it, never below its kinds' minimum size.
 * @module
 */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ContextMenuTarget } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import { CANVAS_CARD_MENU_TARGET, CANVAS_MENU_TARGET } from '../contract.ts'
import { CANVAS_ZOOM_MENU_TARGET } from './menus.ts'
import {
  cameraFitting, nextZoomStep, wheelZoomedCamera, zoomAroundCenter, zoomTier, type WheelDelta, type WheelZoom, type ZoomTier,
} from '../layout/camera.ts'
import { snapMove, snapResize, type SnapGuide } from '../layout/snap.ts'
import { isPinned } from '../records.ts'
import {
  ACTUAL_SIZE, pannedCamera, rectsOverlap, viewportOf, worldPointAt, type AreaSize, type Extent, type Point, type WorldRect,
} from '../layout/world.ts'
import { ValueSource } from './observable.ts'
import { clampedIntoArea, screenRectOf, worldRectOf } from './screen-rect.ts'
import type { CanvasId, CardId, ComponentId, PinnedPlace } from '../types.ts'
import type { CanvasModel, DrawnCard, Viewport } from './canvas-model.ts'
import type { TypeRegistry } from './registry.ts'

/** A pointer has to move this far before a press becomes a drag (spec「平移」). */
export const DRAG_THRESHOLD_PX = 4
/** Minimum card size when none of its kinds names one (spec 4-07, 卡片实现规格 10.2: 260 × 180). */
export const DEFAULT_MIN_SIZE: Extent = { w: 260, h: 180 }
/** How near an edge of the canvas area the pointer of a moved card scrolls the canvas that way (演示页 EDGE_PAN_ZONE). */
export const EDGE_PAN_ZONE_PX = 28
/**
 * How far the canvas scrolls in one frame with the pointer at the edge or past it, in screen pixels. Nearer the edge is
 * faster (owner 2026-12-16): the step falls off in a straight line to nothing at {@link EDGE_PAN_ZONE_PX} from it.
 */
export const EDGE_PAN_MAX_STEP_PX = 18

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
 * @returns the pan delta in screen pixels, for {@link StageController.panBy}.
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

/** The view's handle on the canvas: the model plus the gestures that change it. */
export class StageController {
  /**
   * @param model - the canvas.
   * @param registry - the registered types.
   * @param viewport - camera and canvas area.
   * @param foreground - whether the window is in front.
   * @param openMenu - opens the shared context menu for a target at a viewport point.
   */
  constructor(
    readonly model: CanvasModel,
    readonly registry: TypeRegistry,
    readonly viewport: Viewport & { readonly area: HostObservable<AreaSize> & { set(area: AreaSize): void } },
    readonly foreground: HostObservable<boolean>,
    private readonly openMenu: (target: ContextMenuTarget, point: Point) => void,
  ) {}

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
   * Open the header menu from the card's More button.
   * @param cardId - the card that owns the button.
   * @param point - the button anchor in viewport pixels.
   */
  openCardMenu(cardId: CardId, point: Point): void {
    this.openMenu({ kind: CANVAS_CARD_MENU_TARGET, value: { canvasId: this.canvasId, cardId } }, point)
  }

  /**
   * @param cardId - the card receiving a new tab.
   * @returns The shown kind if it provides a creation view.
   */
  creatableKind(cardId: CardId): string | undefined {
    const card = this.drawnCard(cardId)
    if (card === undefined) return undefined
    const shown = card.tabs.find((tab) => {
      const id = tab.kind === 'component' ? tab.record.id : tab.placeholder.id
      return id === card.selected
    })
    if (shown === undefined) return undefined
    const kind = shown.kind === 'component' ? shown.record.kind : shown.placeholder.type.kind
    if (this.registry.effective(kind)?.create === undefined) return undefined
    return kind
  }

  /**
   * Open the zoom chip's menu.
   * @param point - where, in viewport pixels.
   */
  openZoomMenu(point: Point): void {
    this.openMenu({ kind: CANVAS_ZOOM_MENU_TARGET, value: { canvasId: this.canvasId } }, point)
  }

  /**
   * Open the empty canvas's menu.
   * @param screen - the pointer relative to the canvas area, for the world point new cards go to.
   * @param point - the pointer in viewport pixels, where the menu opens.
   */
  openCanvasMenu(screen: Point, point: Point): void {
    this.openMenu({ kind: CANVAS_MENU_TARGET, value: { canvasId: this.canvasId, at: this.worldAt(screen) } }, point)
  }

  /**
   * A new empty card where the user right-clicked.
   * @param at - the world point.
   */
  newCardAt(at: Point): void {
    this.model.createCard({ at, userInitiated: true }).catch(reportFailure)
  }

  /**
   * The world point under a screen point of the canvas area.
   * @param screen - pixels relative to the canvas area's top-left corner.
   * @returns the world point.
   */
  worldAt(screen: Point): Point {
    return worldPointAt(this.viewport.camera.getSnapshot(), screen)
  }

  /**
   * Pan by a pointer movement.
   * @param delta - screen pixels moved since the last call.
   */
  panBy(delta: Point): void {
    // A maximized card covers the canvas; the camera under it stays put (spec 4-11).
    if (this.isMaximized()) return
    const { camera } = this.viewport
    camera.set(pannedCamera(camera.getSnapshot(), delta))
  }

  private lastWheelZoom: WheelZoom | undefined

  /**
   * Zoom by one ⌘ + wheel or pinch event.
   * @param wheel - the event's delta.
   * @param anchor - the pointer relative to the canvas area.
   */
  wheelZoom(wheel: WheelDelta, anchor: Point): void {
    if (this.isMaximized()) return
    const { camera } = this.viewport
    const current = camera.getSnapshot()
    const last = this.lastWheelZoom
    // The pinch goes on from the hand's zoom only while nothing else moved the camera since its last event.
    const handZoom = last !== undefined && last.camera === current ? last.handZoom : current.zoom
    const zoomed = wheelZoomedCamera(current, wheel, anchor, handZoom)
    camera.set(zoomed.camera)
    // The camera keeps its old value when the new one is the same, as while a pinch rests at 100%.
    this.lastWheelZoom = { camera: camera.getSnapshot(), handZoom: zoomed.handZoom }
  }

  /**
   * Counts the camera moves that should glide rather than jump (演示页 applyView glide): a key or menu zoom, framing all
   * cards and bringing one into view. The stage animates the move that follows each count.
   */
  readonly glides = new ValueSource(0)

  /** The tier cards draw in at the camera's zoom (spec「缩放三档」). */
  readonly tier = new ValueSource<ZoomTier>('normal')

  /**
   * Keep {@link tier} following the camera.
   * @returns stop following.
   */
  followZoomTier(): () => void {
    const { camera } = this.viewport
    const update = (): void => { this.tier.set(zoomTier(camera.getSnapshot().zoom, this.tier.getSnapshot())) }
    update()
    return camera.subscribe(update)
  }

  private glideNext(): void {
    this.glides.set(this.glides.getSnapshot() + 1)
  }

  /**
   * Zoom one 10% step around the middle of the canvas area.
   * @param direction - 1 in, -1 out.
   */
  zoomStep(direction: 1 | -1): void {
    const { camera, area } = this.viewport
    const current = camera.getSnapshot()
    this.glideNext()
    camera.set(zoomAroundCenter(current, area.getSnapshot(), nextZoomStep(current.zoom, direction)))
  }

  /** Back to 100% around the middle of the canvas area. */
  actualSize(): void {
    const { camera, area } = this.viewport
    this.glideNext()
    camera.set(zoomAroundCenter(camera.getSnapshot(), area.getSnapshot(), ACTUAL_SIZE))
  }

  /** Frame every open card; with none, nothing moves. */
  fitAll(): void {
    const { camera, area } = this.viewport
    const worldCards = this.model.drawn.getSnapshot().map(card => card.record).filter(card => !isPinned(card))
    const fitted = cameraFitting(worldCards, area.getSnapshot())
    if (fitted === undefined) return
    this.glideNext()
    camera.set(fitted)
  }

  /**
   * Bring a card into view the way every opening does (spec 2-06 ⇧⌘2): no move when it shows whole, else the least
   * move, and back to 100% first when zoomed below readable; a maximized other card is restored first.
   * @param cardId - the card.
   */
  revealCard(cardId: CardId): void {
    this.glideNext()
    // The card is already the focused one; moving the camera must not take the keyboard from where it is.
    this.model.reveal(cardId, { userInitiated: true, focus: false }).catch(reportFailure)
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
   * Add a component of a kind to a card, from the grid or the header's "+".
   * @param cardId - the card.
   * @param kind - the kind.
   */
  addTab(cardId: CardId, kind: string): void {
    this.model.addCreated(cardId, kind).catch(reportFailure)
  }

  /**
   * Close one tab: the tab's × button.
   * @param tabId - the tab.
   */
  closeTab(tabId: ComponentId): void {
    this.model.close(tabId).catch(reportFailure)
  }

  /**
   * Close a card, keeping its record to reopen: the header's × button and the card menu.
   * @param cardId - the card.
   */
  closeCard(cardId: CardId): void {
    this.model.close(cardId).catch(reportFailure)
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
      return moved
    }
    const snapped = snapMove(moved, this.othersInSight(cardId), this.viewport.camera.getSnapshot().zoom)
    this.guides.set(snapped.guides)
    return snapped.rect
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
      return resized
    }
    const sides = { across: sideOf(edge, 'w', 'e'), down: sideOf(edge, 'n', 's') }
    const snapped = snapResize(resized, sides, least, this.othersInSight(cardId), this.viewport.camera.getSnapshot().zoom)
    this.guides.set(snapped.guides)
    return snapped.rect
  }

  /** The other open cards in the world that are in sight: what a moved or resized card snaps to (演示页 viewportShare). */
  private othersInSight(cardId: CardId): WorldRect[] {
    const { camera, area } = this.viewport
    const inSight = viewportOf(camera.getSnapshot(), area.getSnapshot())
    return this.model.drawn.getSnapshot()
      .filter(card => card.record.id !== cardId && card.record.status === 'open' && !isPinned(card.record))
      .map(card => ({ x: card.record.x, y: card.record.y, w: card.record.w, h: card.record.h }))
      .filter(rect => rectsOverlap(rect, inSight))
  }

  /** The move ended: take the guides, the merge preview and a dragged-out tab away and stop scrolling at the edge. */
  endMove(): void {
    this.stopEdgePan()
    this.clearMerge()
    this.guides.set([])
    this.detachedTab.set(undefined)
  }

  /** The merge a release makes now; undefined while the pointer has not rested on a header that takes the card. */
  readonly mergePreview = new ValueSource<MergePreview | undefined>(undefined)
  /** Where the merge chip follows the pointer, relative to the canvas area. */
  readonly mergePointer = new ValueSource<Point>({ x: 0, y: 0 })
  private mergeCandidate: CardId | undefined
  private mergeTimer: ReturnType<typeof setTimeout> | undefined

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
    this.mergeTimer = setTimeout(() => {
      this.guides.set([])
      this.mergePreview.set(tabId === undefined ? { sourceId, targetId: candidate } : { sourceId, targetId: candidate, tabId })
    }, MERGE_DELAY_MS)
  }

  /**
   * Merge a card into another as tabs: a release over the merge preview.
   * @param sourceId - the card moved.
   * @param targetId - the card it merges into.
   */
  mergeCard(sourceId: CardId, targetId: CardId): void {
    this.model.mergeCard(sourceId, targetId).catch(reportFailure)
  }

  /** Where a tab dragged out of its card is drawn as the card it becomes; undefined while none is. */
  readonly detachedTab = new ValueSource<DetachedTab | undefined>(undefined)

  /**
   * Put one tab dragged out of its card into another card: a release over the merge preview.
   * @param tabId - the tab.
   * @param targetId - the card it goes into.
   */
  mergeTab(tabId: ComponentId, targetId: CardId): void {
    this.model.mergeTab(tabId, targetId).catch(reportFailure)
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
    clearTimeout(this.mergeTimer)
    this.mergeTimer = undefined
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
    this.edgePanPointer = pointer
    this.afterEdgePan = redraw
    const step = edgePanStep(pointer, this.viewport.area.getSnapshot())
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
    this.panBy(edgePanStep(this.edgePanPointer, this.viewport.area.getSnapshot()))
    this.afterEdgePan()
    this.edgePanFrame = requestAnimationFrame(this.edgePanTick)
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
    const { camera, area } = this.viewport
    const view = camera.getSnapshot()
    const pinned = card.record.pinned
    if (pinned === undefined) {
      const seen = { ...screenRectOf(card.record, view), scale: view.zoom }
      this.model.pinCard(cardId, clampedIntoArea(seen, area.getSnapshot())).catch(reportFailure)
      return
    }
    const min = this.minSizeOf(card)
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
    this.model.pinCard(cardId, clampedIntoArea(pinned, this.viewport.area.getSnapshot())).catch(reportFailure)
  }

  /** Clear the focus: a click on the empty canvas. */
  clearFocus(): void {
    this.model.focus(undefined, false)
  }

  /**
   * The smallest size a card may have: the largest minimum of its tabs' kinds; a kind without one counts as the default.
   * @param card - the card.
   * @returns its minimum size.
   */
  minSizeOf(card: DrawnCard): Extent {
    if (card.tabs.length === 0) return DEFAULT_MIN_SIZE
    const sizes = card.tabs.map((tab) => {
      const kind = tab.kind === 'component' ? tab.record.kind : tab.placeholder.type.kind
      return this.registry.effective(kind)?.minSize ?? DEFAULT_MIN_SIZE
    })
    return { w: Math.max(...sizes.map(size => size.w)), h: Math.max(...sizes.map(size => size.h)) }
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

function reportFailure(error: unknown): void {
  console.error('canvas: a card change failed', error)
}
