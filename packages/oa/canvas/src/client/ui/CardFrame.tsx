/**
 * One card: its frame, header (a title row with one tab, a tab strip with several; spec「对话卡用标题行式卡头」),
 * edges to resize and the content of its shown tab. Dragging moves only the element's style; the record is written
 * once when the pointer is released.
 * @module
 */
import {
  useEffect, useLayoutEffect, useMemo, useRef, useState,
  type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent,
} from 'react'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { ContextMenuBindings } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { CanvasId, CardId, ComponentId, PinnedPlace } from '../../types.ts'
import { TAB_NAME_MAX_LENGTH } from '../../records.ts'
import type { Extent, Point, WorldRect } from '../../layout/world.ts'
import type { CardFlightRole } from '../camera-controller.ts'
import type { DrawnCard, DrawnTab } from '../canvas-model.ts'
import { resizedFields, resizedRect, type ResizeEdge } from '../stage.ts'
import { CANVAS_CARD_MENU_TARGET, type ContentPlace } from '../../contract.ts'
import { GRID_KIND } from '../grid-kind.ts'
import { ComponentContent, GridContent, PlaceholderContent, type CardContext } from './CardContent.tsx'
import css from './Canvas.module.css'
import { followDrag } from './pointer-drag.ts'
import { PINNED_Z_BASE, placementStyle, screenPlacement, type ScreenPlacement } from './screen-placement.ts'
import { clampedIntoArea } from '../screen-rect.ts'
import { insertionBefore, type TabSpan } from './tab-strip.ts'
import { useObserved } from './use-observed.ts'
import { useTabStrip, type TabStripFit } from './use-tab-strip.ts'
import { KindGlyph } from './KindGlyph.tsx'

const EDGES: readonly ResizeEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']
/** How far below 「⌄ n」 its list opens (卡片实现规格 第 18 节). */
const TABS_MENU_GAP = 6
/** A tab leaves its place once it is pulled this far (卡片设计稿 动画二: 挪 > 6px 脱出). */
const TAB_DRAG_THRESHOLD_PX = 6
/** The style property each side of a card's world rectangle is drawn with. */
const STYLE_OF_FIELD: readonly (readonly [keyof WorldRect, 'left' | 'top' | 'width' | 'height'])[] = [
  ['x', 'left'], ['y', 'top'], ['w', 'width'], ['h', 'height'],
]
const NO_TITLE: HostObservable<string | undefined> = { getSnapshot: () => undefined, subscribe: () => () => {} }

/**
 * The strip's ends that fade, as its stylesheet reads them.
 * @param fades - the fading ends.
 * @returns the attribute value; none without a fade.
 */
function fadeAttributeOf(fades: TabStripFit['fades']): 'both' | 'left' | 'right' | undefined {
  if (fades.left && fades.right) return 'both'
  if (fades.left) return 'left'
  return fades.right ? 'right' : undefined
}

/**
 * @param tab - a drawn tab.
 * @returns its component or placeholder id.
 */
export function tabIdOf(tab: DrawnTab): ComponentId {
  return tab.kind === 'component' ? tab.record.id : tab.placeholder.id
}

// IntelliJ Platform expui icons adapted to JSX and currentColor. See packages/oa/NOTICE.
function CloseIcon({ size }: { readonly size: number }) {
  return <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden>
    <path d="M3.5 12.5L12.5 3.5M12.5 12.5L3.5 3.5" stroke="currentColor" strokeLinecap="round" />
  </svg>
}

// OpenIDEA's fullscreen and window-restore glyphs, adapted to JSX and currentColor. See packages/oa/NOTICE.
function MaximizeIcon() {
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
    <path d="M6 2.5H3.5C2.94772 2.5 2.5 2.94772 2.5 3.5V6" stroke="currentColor" strokeLinecap="round" />
    <path d="M10 2.5H12.5C13.0523 2.5 13.5 2.94772 13.5 3.5V6" stroke="currentColor" strokeLinecap="round" />
    <path d="M13.5 10V12.5C13.5 13.0523 13.0523 13.5 12.5 13.5H10" stroke="currentColor" strokeLinecap="round" />
    <path d="M6 13.5H3.5C2.94772 13.5 2.5 13.0523 2.5 12.5V10" stroke="currentColor" strokeLinecap="round" />
  </svg>
}

// IntelliJ Platform expui general/pin, adapted to JSX and currentColor. See packages/oa/NOTICE.
function PinIcon() {
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
    <path fillRule="evenodd" clipRule="evenodd" fill="currentColor" d="M6.48057 5.70711L6.26727 7.20016C6.19763 7.68767 5.90122 8.07205 5.53634 8.29289C4.78518 8.74751 4.39847 9.41436 4.19857 10H11.8015C11.6016 9.41434 11.2149 8.74746 10.4637 8.29284C10.0988 8.07201 9.80236 7.68762 9.73272 7.20009L9.51943 5.70711C9.39072 4.80611 10.0899 4 11 4V3L5 3V4C5.91014 4 6.60928 4.80611 6.48057 5.70711ZM5.27732 7.05873C5.25463 7.2176 5.15585 7.35428 5.01856 7.43737C3.84968 8.14481 3.35768 9.22759 3.15058 10.0138C3.0099 10.5478 3.44776 11 4.00005 11H12C12.5523 11 12.9902 10.5478 12.8495 10.0138C12.6424 9.22757 12.1504 8.14475 10.9814 7.43732C10.8442 7.35423 10.7454 7.21754 10.7227 7.05867L10.5094 5.56569C10.4667 5.26712 10.6984 5 11 5C11.5523 5 12 4.55228 12 4V3C12 2.44772 11.5523 2 11 2H5C4.44772 2 4 2.44772 4 3V4C4 4.55228 4.44772 5 5 5C5.3016 5 5.53327 5.26712 5.49062 5.56569L5.27732 7.05873Z" />
    <path fill="currentColor" d="M7.5 11H8.5V14.5C8.5 14.7761 8.27614 15 8 15C7.72386 15 7.5 14.7761 7.5 14.5V11Z" />
  </svg>
}

function RestoreIcon() {
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
    <rect x="3.5" y="5.5" width="7" height="7" rx="1" stroke="currentColor" />
    <path d="M5.5 3.5H11.5C12.0523 3.5 12.5 3.94772 12.5 4.5V10.5" stroke="currentColor" />
  </svg>
}

/**
 * Where a content is open besides here, for the sync badge's tip: this canvas first, then each other canvas by name.
 * @param places - every tab showing the content.
 * @param shownCanvas - the canvas in front.
 * @param context - the card context (model, words).
 * @returns the tip, e.g. 「开在 2 张卡里：这张画布 1 张、『周报』1 张」.
 */
function syncTipOf(places: readonly ContentPlace[], shownCanvas: CanvasId, context: CardContext): string {
  const { stage, t } = context
  const cardsByCanvas = new Map<CanvasId, Set<CardId>>()
  for (const place of places) cardsByCanvas.set(place.canvasId, (cardsByCanvas.get(place.canvasId) ?? new Set()).add(place.cardId))
  const canvases = [...cardsByCanvas.keys()].sort((left, right) => Number(right === shownCanvas) - Number(left === shownCanvas))
  const parts = canvases.map((canvasId) => {
    const count = cardsByCanvas.get(canvasId)?.size ?? 0
    if (canvasId === shownCanvas) return t('tab.sync.here', { count })
    return t('tab.sync.there', { count, name: stage.model.canvasName(canvasId) ?? '' })
  })
  const cardCount = new Set(places.map(place => place.cardId)).size
  return t('tab.sync.title', { count: cardCount, where: parts.join(t('tab.sync.separator')) })
}

/**
 * The sync badge after a tab's title: how many cards show the same content, on every canvas (S12 6.1, K12). Nothing
 * while only this card shows it.
 * @param props - the tab and the card context.
 * @returns the badge, or nothing.
 */
function SyncBadge({ componentId, context }: { readonly componentId: ComponentId; readonly context: CardContext }) {
  const { stage } = context
  const placesSource = useMemo(() => stage.model.placesOfComponent(componentId), [stage, componentId])
  const places = useObserved(placesSource)
  const cardCount = new Set(places.map(place => place.cardId)).size
  if (cardCount < 2) return null
  const tip = syncTipOf(places, stage.canvasId, context)
  return <span className={css.syncBadge} data-oa-sync-badge={cardCount} title={tip} aria-label={tip}>
    <Icon name='sync-cards' size={11} />
    {cardCount}
  </span>
}

/**
 * What a tab's label says: its own title (a Session's name), else its kind's name; while it is made, that it is.
 * @param tab - the tab.
 * @param name - its title or its kind's name.
 * @param t - the canvas's copy.
 * @returns the text.
 */
function tabTextOf(tab: DrawnTab, name: string, t: CardContext['t']): string {
  if (tab.kind === 'component') return name
  return tab.failed ? t('tab.failed') : t('tab.creating')
}

/**
 * A tab's name as a field (卡片实现规格 4.2 重命名): all of it selected, at most 60 characters; ↩ or a click elsewhere
 * keeps what was typed, Esc keeps the old name. Pointer presses stay in the field so they never drag the tab.
 * @param props - the tab, the name it shows, the name its kind gives, and the card context.
 * @returns the field.
 */
function TabNameField({ tabId, shown, given, context }: {
  readonly tabId: ComponentId
  readonly shown: string
  readonly given: string
  readonly context: CardContext
}) {
  const { stage, t } = context
  const isDone = useRef(false)
  const field = useRef<HTMLInputElement>(null)
  // The field takes the keyboard with its whole text selected once, when it opens.
  useLayoutEffect(() => {
    field.current?.focus()
    field.current?.select()
  }, [])
  const finish = (typed: string | undefined): void => {
    if (isDone.current) return
    isDone.current = true
    stage.finishRename(tabId, typed, given)
  }
  return <input
    className={css.tabNameField}
    data-oa-tab-name-field=''
    aria-label={t('tab.rename')}
    defaultValue={shown}
    maxLength={TAB_NAME_MAX_LENGTH}
    ref={field}
    onPointerDown={(event) => { event.stopPropagation() }}
    onClick={(event) => { event.stopPropagation() }}
    onDoubleClick={(event) => { event.stopPropagation() }}
    onKeyDown={(event) => {
      event.stopPropagation()
      if (event.key === 'Enter') finish(event.currentTarget.value)
      if (event.key === 'Escape') finish(undefined)
    }}
    onBlur={(event) => { finish(event.currentTarget.value) }}
  />
}

/**
 * A tab's kind glyph in its kind's color; the warning in its place for a kind whose plugin is gone or a tab that could
 * not be made (卡片实现规格 3.4).
 * @param props - the tab and the card context.
 * @returns the glyph.
 */
function TabGlyph({ tab, context }: { readonly tab: DrawnTab; readonly context: CardContext }) {
  const { stage } = context
  useObserved(stage.registry.revision)
  const kind = tab.kind === 'component' ? tab.record.kind : tab.placeholder.type.kind
  const hasFailed = tab.kind === 'placeholder' && tab.failed
  return <KindGlyph type={hasFailed ? undefined : stage.registry.effective(kind)} />
}

/**
 * A tab's icon and title, in the header and on the merge chip.
 * @param props - the tab and the card context.
 * @returns the label.
 */
export function TabLabel({ tab, context }: { readonly tab: DrawnTab; readonly context: CardContext }) {
  const { stage, t } = context
  useObserved(stage.registry.revision)
  const kind = tab.kind === 'component' ? tab.record.kind : tab.placeholder.type.kind
  const type = stage.registry.effective(kind)
  const record = tab.kind === 'component' ? tab.record : undefined
  const titleSource = useMemo(() => {
    if (record === undefined) return NO_TITLE
    return type?.title({ id: record.id, cardId: record.cardId, hostId: record.hostId }, record.state) ?? NO_TITLE
  }, [type, record])
  const title = useObserved(titleSource)
  const renaming = useObserved(stage.renaming)
  const given = title ?? type?.label() ?? kind
  const shown = record?.alias ?? given
  const isRenaming = record !== undefined && renaming === record.id
  return <>
    <TabGlyph tab={tab} context={context} />
    {isRenaming && <TabNameField tabId={record.id} shown={shown} given={given} context={context} />}
    {!isRenaming && <span
      className={css.title}
      onDoubleClick={(event) => {
        // A double click on the name renames the tab; on the header around it, it maximizes the card.
        if (record === undefined) return
        event.stopPropagation()
        stage.startRename(record.id)
      }}
    >{tabTextOf(tab, shown, t)}</span>}
    {record !== undefined && <SyncBadge componentId={record.id} context={context} />}
  </>
}

/** A pointer position in viewport pixels, as pointer events give it. */
interface ClientPoint {
  readonly clientX: number
  readonly clientY: number
}

/**
 * A pointer position relative to the canvas area's top-left corner.
 * @param canvas - the canvas stage element.
 * @param pointer - the pointer.
 * @returns the point in canvas-area pixels.
 */
function areaPointIn(canvas: HTMLElement, pointer: ClientPoint): Point {
  const bounds = canvas.getBoundingClientRect()
  return { x: pointer.clientX - bounds.left, y: pointer.clientY - bounds.top }
}

/**
 * The card whose header is under a point, apart from one card: the topmost element there that is not inside it decides
 * (演示页 mergeTargetAt), so a dragged card or tab lying over a header does not hide it.
 * @param canvas - the canvas stage element.
 * @param ownId - the card being dragged, or the card a tab is dragged out of.
 * @param client - the point, in viewport pixels.
 * @returns that card's id as the page holds it; undefined when the point is on no other card's header.
 */
function otherHeaderCardAt(canvas: HTMLElement, ownId: CardId, client: Point): string | undefined {
  const underPointer = canvas.ownerDocument.elementsFromPoint(client.x, client.y)
  const topmost = underPointer.find(element => element.closest<HTMLElement>('[data-oa-card]')?.dataset.oaCard !== ownId)
  return topmost?.closest('[data-oa-card-head]')?.closest<HTMLElement>('[data-oa-card]')?.dataset.oaCard
}

/**
 * One card on the canvas.
 * @param props - the drawn card, whether it is focused, where it fills the canvas when maximized, the menu bindings and
 * the card context.
 * @returns the card.
 */
export function CardFrame({ card, isFocused, maximized, flight, menus, context }: {
  readonly card: DrawnCard
  readonly isFocused: boolean
  /** Where the card fills the canvas while it is maximized (spec 4-11). */
  readonly maximized: ScreenPlacement | undefined
  /** Its part in a camera flight (C9, S3), drawn by the stylesheet. */
  readonly flight: CardFlightRole | undefined
  readonly menus: ContextMenuBindings
  readonly context: CardContext
}) {
  const { stage, t } = context
  const frame = useRef<HTMLDivElement>(null)
  const suppressClick = useRef(false)
  const strip = useRef<HTMLDivElement>(null)
  const grow = useRef<HTMLSpanElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const { record, tabs, selected } = card
  const cardId: CardId = record.id
  const rect: WorldRect = { x: record.x, y: record.y, w: record.w, h: record.h }
  const shown = tabs.find(tab => tabIdOf(tab) === selected)
  // The strip's 新增页签 shows once there is a strip; a title row adds tabs from the card menu (K3 moves it to the header).
  const hasTabStrip = tabs.length > 1
  const isMaximized = maximized !== undefined
  const pinned = isMaximized ? undefined : record.pinned
  // Every property a pinned card's drawing writes (below) is set here too, so a card that stops being pinned, or is
  // maximized while pinned, is drawn by React alone.
  const placedStyle = {
    left: rect.x, top: rect.y, width: rect.w, height: rect.h, zIndex: record.z, transform: 'none', transformOrigin: '0 0',
  }
  // A pinned card's place is written outside React (below); React leaves those properties alone.
  const cardStyle = maximized === undefined ? (pinned === undefined ? placedStyle : undefined) : placementStyle(maximized)
  // While a pinned card is dragged on the screen, where it is drawn before the write lands.
  const pinnedDrag = useRef<PinnedPlace | undefined>(undefined)
  const drawPinned = useRef<() => void>(() => {})
  // Where a tab dragged along the strip would go, in pixels from the header's left edge; and which tab is dragged.
  const [tabInsert, setTabInsert] = useState<number | undefined>(undefined)
  const [draggedTab, setDraggedTab] = useState<ComponentId | undefined>(undefined)
  // The size a resize gives the card, shown beside it while the drag lasts (演示页 .guide.size).
  const [resizedSize, setResizedSize] = useState<Extent | undefined>(undefined)
  // The focused tab's content is open here too (S12 6.1): a dashed ring says the two cards are one.
  const isPaired = useObserved(stage.model.pairedCards).has(cardId)
  const merge = useObserved(stage.mergePreview)
  // Only a whole card moved gives way to the chip; a card a tab is dragged out of stays.
  const isMergeSource = merge?.sourceId === cardId && merge.tabId === undefined
  const isMergeTarget = merge?.targetId === cardId

  // A pinned card stays put on the screen whatever the camera does, so it follows the camera outside React, as the
  // world itself does (CanvasStage), drawn at the zoom it was pinned at and kept inside the canvas area.
  useLayoutEffect(() => {
    const element = frame.current
    if (pinned === undefined || element === null) return undefined
    const { camera, area } = stage.camera
    const draw = (): void => {
      const screen = clampedIntoArea(pinnedDrag.current ?? pinned, area.getSnapshot())
      const placement = screenPlacement(camera.getSnapshot(), screen, PINNED_Z_BASE + record.z, screen.scale)
      element.style.left = `${String(placement.left)}px`
      element.style.top = `${String(placement.top)}px`
      element.style.width = `${String(placement.width)}px`
      element.style.height = `${String(placement.height)}px`
      element.style.transform = `scale(${String(placement.scale)})`
      element.style.transformOrigin = '0 0'
      element.style.zIndex = String(placement.z)
    }
    drawPinned.current = draw
    draw()
    const releaseCamera = camera.subscribe(draw)
    const releaseArea = area.subscribe(draw)
    // The style React gives the card next overwrites all of it: clearing it here would undo a maximized card's scale,
    // which React has already set by the time this runs.
    return () => {
      releaseCamera()
      releaseArea()
      drawPinned.current = () => {}
    }
  }, [stage, pinned, record.z])
  const maximizeLabel = isMaximized ? t('card.restore') : t('card.maximize')

  const picked = useObserved(stage.tabToReveal)
  const fit = useTabStrip(strip, grow, {
    tabKey: tabs.map(tabIdOf).join(' '), selected: String(selected), picked: picked?.cardId === cardId ? picked : undefined,
  })
  // A vertical wheel over the strip scrolls it sideways (卡片实现规格 4.3); not passive, to keep it from the content.
  useEffect(() => {
    const element = strip.current
    if (element === null) return undefined
    const onWheel = (event: WheelEvent): void => {
      const isVertical = Math.abs(event.deltaY) > Math.abs(event.deltaX)
      if (!isVertical || event.metaKey || event.ctrlKey) return
      event.preventDefault()
      element.scrollLeft += event.deltaY
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => { element.removeEventListener('wheel', onWheel) }
  }, [hasTabStrip])

  // A gesture holds only the sides it moves: the preview writes those, and React keeps the others on the card record,
  // so a size or place another window sets meanwhile shows at once and stays after the release (review R4).
  const preview = (moved: Partial<WorldRect>): void => {
    const style = frame.current?.style
    /* v8 ignore next -- a drag only starts on a mounted card */
    if (style === undefined) return
    for (const [field, property] of STYLE_OF_FIELD) {
      const value = moved[field]
      if (value !== undefined) style[property] = `${String(value)}px`
    }
  }
  const zoom = (): number => stage.camera.camera.getSnapshot().zoom
  // The canvas shows its dot grid only while a card is moved or resized (Canvas.module.css .stage[data-arranging]).
  const markArranging = (isArranging: boolean): void => {
    const canvas = frame.current?.closest<HTMLElement>('[data-oa-canvas]')
    /* v8 ignore next -- a mounted card is always inside the canvas stage */
    if (canvas === null || canvas === undefined) return
    if (isArranging) canvas.dataset.arranging = ''
    else delete canvas.dataset.arranging
  }
  // Ends a header move without writing it: Escape, or the card going away mid-move (another window closed it).
  const cancelMove = useRef<(() => void) | undefined>(undefined)
  useEffect(() => () => { cancelMove.current?.() }, [])

  const onHeadPointerDown = (event: ReactPointerEvent<HTMLElement>): void => {
    const isOnControl = event.target instanceof Element && event.target.closest('button[data-control]') !== null
    // A maximized card cannot be moved or resized (spec 4-11). A press with ⌘ pans the canvas (CanvasStage.tsx).
    if (event.button !== 0 || event.metaKey || isOnControl || isMaximized) return
    // A drag swallows the click that follows it; a fresh press starts clean even if that click never came.
    suppressClick.current = false
    if (pinned !== undefined) {
      followPinnedDrag(event, (dx, dy) => ({ ...pinned, x: pinned.x + dx, y: pinned.y + dy }))
      return
    }
    const canvas = event.currentTarget.closest<HTMLElement>('[data-oa-canvas]')
    /* v8 ignore next -- a card header is always inside the canvas stage */
    if (canvas === null) return
    const areaPointOf = (pointer: ClientPoint): Point => areaPointIn(canvas, pointer)
    // The card keeps the world point it was grabbed at under the pointer, so it stays there while the canvas scrolls
    // at an edge (演示页 05-手势.js edgePan) as well as when the pointer moves.
    const grab = stage.camera.worldAt(areaPointOf(event))
    const headerCardAt = (client: Point): CardId | undefined => {
      const raw = otherHeaderCardAt(canvas, cardId, client)
      return raw === undefined ? undefined : stage.cardIdOf(raw)
    }
    let pointer = { at: areaPointOf(event), client: { x: event.clientX, y: event.clientY }, isSnapping: true }
    let place: WorldRect = rect
    let isMoving = false
    let isCancelled = false
    const follow = (): void => {
      const under = stage.camera.worldAt(pointer.at)
      stage.hoverHeader(cardId, headerCardAt(pointer.client), pointer.at)
      // The card snaps to the cards in sight; holding ⌘ moves it freely (spec 4-06), as does a card about to merge.
      const isMerging = stage.mergePreview.getSnapshot()?.sourceId === cardId
      const moved = { ...rect, x: rect.x + under.x - grab.x, y: rect.y + under.y - grab.y }
      place = stage.movedPlace(cardId, moved, pointer.isSnapping && !isMerging)
      preview({ x: place.x, y: place.y })
    }
    const view = canvas.ownerDocument.defaultView
    // Escape puts the card back where the move began; the canvas stays where it scrolled (演示页 cancelDrag).
    const onKeyDown = (key: KeyboardEvent): void => {
      if (key.key !== 'Escape' || !isMoving) return
      key.preventDefault()
      key.stopPropagation()
      preview({ x: rect.x, y: rect.y })
      cancelMove.current?.()
    }
    const stopFollowing = followDrag(event, {
      move: (_dx, _dy, next) => {
        isMoving = true
        canvas.dataset.arranging = ''
        pointer = { at: areaPointOf(next), client: { x: next.clientX, y: next.clientY }, isSnapping: !next.metaKey }
        follow()
        stage.edgePan(pointer.at, follow)
      },
      // The canvas is the one found at the press: when the card goes away mid-move, the frame is gone already.
      end: (hasMoved) => {
        view?.removeEventListener('keydown', onKeyDown, true)
        cancelMove.current = undefined
        delete canvas.dataset.arranging
        const merge = stage.mergePreview.getSnapshot()
        const mergeTarget = merge?.sourceId === cardId ? merge.targetId : undefined
        stage.endMove()
        suppressClick.current = hasMoved
        if (!hasMoved || isCancelled) return
        if (mergeTarget === undefined) {
          stage.placeCard(cardId, { x: place.x, y: place.y })
          return
        }
        // The card goes with the merge; should the Host refuse it, the card is back where it was.
        preview({ x: rect.x, y: rect.y })
        stage.mergeCard(cardId, mergeTarget)
      },
    })
    view?.addEventListener('keydown', onKeyDown, true)
    cancelMove.current = () => {
      isCancelled = true
      stopFollowing()
    }
  }
  // A tab dragged along the header moves in its strip; dragged off it, the tab becomes a card of its own, as large as
  // this one, under the pointer where the tab was grabbed; resting on another card's header puts it into that card
  // (卡片设计稿 动画二). The tabs of a pinned or a maximized card do not drag this round (owner via the lead, 2026-12-16).
  const onTabPointerDown = (tabId: ComponentId) => (event: ReactPointerEvent<HTMLElement>): void => {
    const isOnControl = event.target instanceof Element && event.target.closest('button[data-control]') !== null
    const isStored = stage.model.component(tabId) !== undefined
    const isHeldInPlace = pinned !== undefined || isMaximized
    if (event.button !== 0 || event.metaKey || isOnControl || !isStored || isHeldInPlace) return
    // The header's own press moves the whole card.
    event.stopPropagation()
    suppressClick.current = false
    const canvas = event.currentTarget.closest<HTMLElement>('[data-oa-canvas]')
    const stripElement = strip.current
    const headElement = head.current
    /* v8 ignore next -- a tab is always inside a mounted strip, header and canvas stage */
    if (canvas === null || stripElement === null || headElement === null) return
    const grabbed = stage.camera.worldAt(areaPointIn(canvas, event))
    const grabOffset = { x: grabbed.x - rect.x, y: grabbed.y - rect.y }
    let pointer = { at: areaPointIn(canvas, event), client: { x: event.clientX, y: event.clientY } }
    let before: ComponentId | null | undefined
    let detached: WorldRect | undefined
    let isCancelled = false
    const otherTabs = (): TabSpan[] => [...stripElement.querySelectorAll<HTMLElement>('[role="tab"]')]
      .filter(element => element.dataset.tab !== tabId)
      .map((element) => {
        const box = element.getBoundingClientRect()
        return { id: element.dataset.tab ?? '', left: box.left, width: box.width }
      })
    const followAlong = (): void => {
      const others = otherTabs()
      const next = insertionBefore(others, pointer.client.x)
      before = next === null ? null : stage.componentIdOf(next)
      const beforeSpan = others.find(tab => tab.id === next)
      const lastSpan = others.at(-1)
      const lineX = beforeSpan?.left ?? (lastSpan === undefined ? undefined : lastSpan.left + lastSpan.width)
      const headLeft = headElement.getBoundingClientRect().left
      setTabInsert(lineX === undefined ? undefined : lineX - headLeft)
    }
    const followOut = (): void => {
      const under = stage.camera.worldAt(pointer.at)
      detached = { x: under.x - grabOffset.x, y: under.y - grabOffset.y, w: rect.w, h: rect.h }
      const raw = otherHeaderCardAt(canvas, cardId, pointer.client)
      stage.hoverHeader(cardId, raw === undefined ? undefined : stage.cardIdOf(raw), pointer.at, tabId)
      const isMerging = stage.mergePreview.getSnapshot()?.tabId === tabId
      stage.detachedTab.set(isMerging ? undefined : { cardId, tabId, rect: detached })
    }
    const view = canvas.ownerDocument.defaultView
    const onKeyDown = (key: KeyboardEvent): void => {
      if (key.key !== 'Escape') return
      key.preventDefault()
      key.stopPropagation()
      cancelMove.current?.()
    }
    const stopFollowing = followDrag(event, {
      move: (_dx, _dy, next) => {
        pointer = { at: areaPointIn(canvas, next), client: { x: next.clientX, y: next.clientY } }
        setDraggedTab(tabId)
        const band = headElement.getBoundingClientRect()
        const isAlongHeader = next.clientY >= band.top && next.clientY <= band.bottom
          && next.clientX >= band.left && next.clientX <= band.right
        if (isAlongHeader) {
          stage.endMove()
          detached = undefined
          delete canvas.dataset.arranging
          followAlong()
          return
        }
        before = undefined
        setTabInsert(undefined)
        canvas.dataset.arranging = ''
        followOut()
        stage.edgePan(pointer.at, followOut)
      },
      end: (hasMoved) => {
        view?.removeEventListener('keydown', onKeyDown, true)
        cancelMove.current = undefined
        delete canvas.dataset.arranging
        const merge = stage.mergePreview.getSnapshot()
        const mergeTarget = merge?.tabId === tabId ? merge.targetId : undefined
        stage.endMove()
        setTabInsert(undefined)
        setDraggedTab(undefined)
        suppressClick.current = hasMoved
        if (!hasMoved || isCancelled) return
        if (mergeTarget !== undefined) {
          stage.mergeTab(tabId, mergeTarget)
          return
        }
        if (detached !== undefined) {
          stage.detachTab(tabId, detached)
          return
        }
        const tabIds = tabs.map(tabIdOf)
        const stays = tabIds[tabIds.indexOf(tabId) + 1] ?? null
        if (before !== undefined && before !== stays) stage.moveTab(tabId, before)
      },
    }, TAB_DRAG_THRESHOLD_PX)
    view?.addEventListener('keydown', onKeyDown, true)
    cancelMove.current = () => {
      isCancelled = true
      stopFollowing()
    }
  }
  // A pinned card moves and resizes on the screen and does not snap: it lines up with nothing in the world.
  const followPinnedDrag = (event: ReactPointerEvent<HTMLElement>, moved: (dx: number, dy: number) => PinnedPlace): void => {
    followDrag(event, {
      move: (dx, dy) => {
        markArranging(true)
        pinnedDrag.current = moved(dx, dy)
        drawPinned.current()
      },
      end: (hasMoved, dx, dy) => {
        markArranging(false)
        pinnedDrag.current = undefined
        suppressClick.current = hasMoved
        if (hasMoved) stage.placePinned(cardId, moved(dx, dy))
        else drawPinned.current()
      },
    })
  }
  const onResizePointerDown = (edge: ResizeEdge) => (event: ReactPointerEvent<HTMLElement>): void => {
    if (event.button !== 0 || event.metaKey) return
    event.stopPropagation()
    const min = stage.minSizeOf(card)
    if (pinned !== undefined) {
      // On the screen a pinned card's least size is its kinds' least size drawn at its scale.
      const screenMin = { w: min.w * pinned.scale, h: min.h * pinned.scale }
      followPinnedDrag(event, (dx, dy) => ({ ...pinned, ...resizedRect(pinned, edge, { x: dx, y: dy }, screenMin) }))
      return
    }
    // The sides it moves snap to the cards in sight; holding ⌘ resizes freely (spec 4-07). The size shows beside.
    let place: WorldRect = rect
    followDrag(event, {
      move: (dx, dy, next) => {
        markArranging(true)
        const resized = resizedRect(rect, edge, { x: dx / zoom(), y: dy / zoom() }, min)
        place = stage.resizedPlace(cardId, resized, edge, min, !next.metaKey)
        preview(resizedFields(place, edge))
        setResizedSize({ w: place.w, h: place.h })
      },
      end: (hasMoved) => {
        markArranging(false)
        stage.endMove()
        setResizedSize(undefined)
        if (hasMoved) stage.placeCard(cardId, resizedFields(place, edge))
      },
    })
  }
  // A stored tab in the strip right-clicked opens its own menu; a tab being made has none yet. A one-tab card's title
  // keeps the card menu, with its kind's actions, until K4 puts both into one tab menu (卡片实现规格 9.2).
  const onTabContextMenu = (tab: DrawnTab) => (event: ReactMouseEvent<HTMLElement>): void => {
    if (tab.kind !== 'component') return
    event.preventDefault()
    event.stopPropagation()
    stage.openTabMenu(cardId, tab.record.id, { x: event.clientX, y: event.clientY })
  }
  const onHeadDoubleClick = (event: ReactMouseEvent<HTMLElement>): void => {
    const isOnControl = event.target instanceof Element && event.target.closest('button[data-control], [role="tab"]') !== null
    if (!isOnControl) stage.toggleMaximize(cardId)
  }
  const onHeadClick = (): void => {
    if (suppressClick.current) {
      suppressClick.current = false
      return
    }
    stage.focusCard(cardId, true)
  }
  // The header menu opens below the header, so it never covers the title (spec 4-12): from the pointer across for a
  // right click, from the header's outer corner for ⋮. The keyboard menu keys keep the menu service's own placement.
  const openHeadMenu = (pointerX?: number): void => {
    const header = head.current?.getBoundingClientRect()
    /* v8 ignore next -- the header is mounted while it takes input */
    if (header === undefined) return
    stage.openCardMenu(cardId, { x: pointerX ?? header.right, y: header.bottom })
  }
  const headMenu = menus.getTriggerProps({ kind: CANVAS_CARD_MENU_TARGET, value: { canvasId: stage.canvasId, cardId } }, {
    onContextMenu: (event) => {
      event.preventDefault()
      openHeadMenu(event.clientX)
    },
  })

  return <div
    ref={frame}
    className={css.card}
    data-oa-card={cardId}
    data-focused={isFocused ? '' : undefined}
    data-oa-paired={isPaired ? '' : undefined}
    data-oa-flight={flight}
    data-maximized={isMaximized ? '' : undefined}
    data-pinned={pinned === undefined ? undefined : ''}
    data-merge-source={isMergeSource ? '' : undefined}
    data-merge-target={isMergeTarget ? '' : undefined}
    style={cardStyle}
  >
    <div
      ref={head}
      className={css.head}
      data-oa-card-head=''
      onPointerDown={onHeadPointerDown}
      onClick={onHeadClick}
      onDoubleClick={onHeadDoubleClick}
      {...headMenu}
    >
      {tabs.length > 1
        ? <div
          ref={strip}
          className={css.tabs}
          role='tablist'
          data-fade={fadeAttributeOf(fit.fades)}
          data-crowded-out={fit.isCrowdedOut ? '' : undefined}
        >
          {tabs.map(tab => <div
            key={tabIdOf(tab)}
            className={css.tab}
            role='tab'
            aria-selected={tabIdOf(tab) === selected}
            data-tab={tabIdOf(tab)}
            data-dragged={draggedTab === tabIdOf(tab) ? '' : undefined}
            onPointerDown={onTabPointerDown(tabIdOf(tab))}
            onDoubleClick={() => { if (tab.kind === 'component') stage.startRename(tab.record.id) }}
            onContextMenu={onTabContextMenu(tab)}
            onClick={(event) => {
              event.stopPropagation()
              if (suppressClick.current) {
                suppressClick.current = false
                return
              }
              stage.clickTab(cardId, tabIdOf(tab))
            }}
          >
            <TabLabel tab={tab} context={context} />
            <button
              type='button'
              className={css.tabClose}
              data-control=''
              aria-label={t('tab.close')}
              onClick={(event) => {
                event.stopPropagation()
                stage.closeTab(tabIdOf(tab))
              }}
            ><CloseIcon size={12} /></button>
          </div>)}
        </div>
        : shown !== undefined && <TabLabel tab={shown} context={context} />}
      {hasTabStrip && fit.unseen > 0 && <button
        type='button'
        className={css.tabsMore}
        data-control=''
        data-oa-tabs-more={fit.unseen}
        aria-haspopup='menu'
        aria-label={t('tabs.more')}
        title={t('tabs.more')}
        onClick={(event) => {
          event.stopPropagation()
          const button = event.currentTarget.getBoundingClientRect()
          stage.openCardTabsMenu(cardId, { x: button.left, y: button.bottom + TABS_MENU_GAP })
        }}
      >
        {fit.isCrowdedOut && shown !== undefined && <TabGlyph tab={shown} context={context} />}
        <Icon name='general/chevronDown' size={12} />
        {fit.unseen}
      </button>}
      {isMergeTarget && <span className={css.mergeInsert} data-oa-merge-insert='' />}
      {tabInsert !== undefined && <span className={css.tabInsert} data-oa-tab-insert='' style={{ left: tabInsert }} />}
      {hasTabStrip && <button
        type='button'
        className={css.headButton}
        data-control=''
        data-oa-add-tab=''
        aria-label={t('card.add')}
        title={t('card.add')}
        onClick={(event) => {
          event.stopPropagation()
          stage.addTab(cardId)
        }}
      ><Icon name='general/add' size={16} /></button>}
      <span ref={grow} className={css.grow} data-oa-head-blank='' />
      {!isMaximized && <button
        type='button'
        className={css.headButton}
        data-control=''
        data-hover-only={pinned === undefined ? '' : undefined}
        aria-pressed={pinned !== undefined}
        aria-label={pinned === undefined ? t('card.pin') : t('card.unpin')}
        title={pinned === undefined ? t('card.pin') : t('card.unpin')}
        onClick={(event) => {
          event.stopPropagation()
          stage.togglePin(cardId)
        }}
      ><PinIcon /></button>}
      <button
        type='button'
        className={css.headButton}
        data-control=''
        data-hover-only={isMaximized ? undefined : ''}
        aria-label={maximizeLabel}
        title={maximizeLabel}
        onClick={(event) => {
          event.stopPropagation()
          stage.toggleMaximize(cardId)
        }}
      >{isMaximized ? <RestoreIcon /> : <MaximizeIcon />}</button>
      <button
        type='button'
        className={css.headButton}
        data-control=''
        aria-label={t('card.more')}
        title={t('card.more')}
        aria-haspopup='menu'
        onClick={(event) => {
          event.stopPropagation()
          openHeadMenu()
        }}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
          <circle cx="8" cy="3" r="1" />
          <circle cx="8" cy="8" r="1" />
          <circle cx="8" cy="13" r="1" />
        </svg>
      </button>
      <button
        type='button'
        className={css.headButton}
        data-control=''
        aria-label={t('card.close')}
        title={t('card.close')}
        onClick={(event) => {
          event.stopPropagation()
          stage.closeCard(cardId)
        }}
      ><CloseIcon size={16} /></button>
    </div>
    {shown?.kind === 'component' && shown.record.kind === GRID_KIND && <GridContent key={shown.record.id} record={shown.record} context={context} />}
    {shown?.kind === 'component' && shown.record.kind !== GRID_KIND && <ComponentContent key={shown.record.id} record={shown.record} context={context} />}
    {shown?.kind === 'placeholder' && <PlaceholderContent
      key={shown.placeholder.id}
      placeholder={shown.placeholder}
      failed={shown.failed}
      context={context}
    />}
    {resizedSize !== undefined && <div className={css.sizeBadge} data-oa-size-badge=''>
      {`${String(Math.round(resizedSize.w))} × ${String(Math.round(resizedSize.h))}`}
    </div>}
    {!isMaximized && EDGES.map(edge => (
      <div key={edge} className={css.resize} data-edge={edge} onPointerDown={onResizePointerDown(edge)} />
    ))}
  </div>
}
