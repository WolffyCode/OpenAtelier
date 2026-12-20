/**
 * One card: its frame, header (a title row with one tab, a tab strip with several; spec「对话卡用标题行式卡头」),
 * edges to resize and the content of its shown tab. Dragging moves only the element's style; the record is written
 * once when the pointer is released.
 * @module
 */
import {
  useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode,
} from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { BarVisibility } from '@openatelier/shell/client/contract'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { ContextMenuBindings } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { CanvasId, CardId, ComponentId, PinnedPlace, ScreenRect } from '../../types.ts'
import { TAB_NAME_MAX_LENGTH } from '../../records.ts'
import type { Extent, Point, WorldRect } from '../../layout/world.ts'
import type { CardFlightRole } from '../camera-controller.ts'
import type { DrawnCard, DrawnTab } from '../canvas-model.ts'
import { resizedFields, resizedRect, tabMenuOpenerOf, type GhostEnd, type ResizeEdge } from '../stage.ts'
import { CANVAS_CARD_MENU_TARGET, type ContentPlace } from '../../contract.ts'
import { GRID_KIND } from '../grid-kind.ts'
import { ComponentContent, GridContent, PlaceholderContent, type CardContext } from './CardContent.tsx'
import { frameStatusAttributes, HiddenTabsMark, StatusChip, StatusFlow, TabStatusMark, useCardStatus } from './CardStatus.tsx'
import css from './Canvas.module.css'
import { followDrag } from './pointer-drag.ts'
import {
  cardElementIn, closeTab, DRAG_MS, fadeToTitleLine, flyCardBack, growTabLook, openTab, RETURN_OPEN_DELAY_MS, returnTabCard,
  landingBox, screenBoxOf, slideTabs, tabElementIn, tabPlacesIn, type LeavingTab, type TabPlaces,
} from './drag-motion.ts'
import { PINNED_Z_BASE, screenPlacement } from './screen-placement.ts'
import { clampedIntoArea } from '../screen-rect.ts'
import { insertionBefore, SELECTED_TAB_LEAST_WIDTH, type TabSpan } from './tab-strip.ts'
import { useObserved } from './use-observed.ts'
import { showMergeTab, useMergeReveal, useTabStrip, type TabStripFit } from './use-tab-strip.ts'
import { KindGlyph } from './KindGlyph.tsx'
import { SummaryFace, type FaceGestures } from './SummaryFace.tsx'
import { LinkButton, LinkCount } from './LinkButton.tsx'
import { holdsCanvasChord } from './canvas-chord.ts'
import { LinkArrival } from './LinkArrival.tsx'
import { LinkPickChip, linkMarkColor, useLinkMark } from './LinkCardMark.tsx'
import { useHeadAtTopEdge } from './use-head-at-top-edge.ts'

const EDGES: readonly ResizeEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']
/**
 * The shared menu opens 4 below the point it is given; 「⋯」's menu is 4 below it (卡片实现规格 5.1), 「⌄ n」's list 6
 * (第 18 节), so the list's point is 2 below its button.
 */
const TABS_MENU_POINT_DROP = 2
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

/**
 * Whether the menu open now was opened from a card's own controls: its 「⋯」 or one of its tabs.
 * @param opener - the open menu's opener; null with none open.
 * @param moreOpener - the card's 「⋯」.
 * @param tabs - the card's tabs.
 * @returns whether the menu is the card's.
 */
function isOpenerOf(opener: string | null, moreOpener: string, tabs: readonly DrawnTab[]): boolean {
  if (opener === null) return false
  return opener === moreOpener || tabs.some(tab => tabMenuOpenerOf(tabIdOf(tab)) === opener)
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
  // The shared tip, as the header's buttons have it, not the system's (审查 1.8).
  return <Tooltip label={tip} portal>
    <span className={css.syncBadge} data-oa-sync-badge={cardCount} aria-label={tip}>
      <Icon name='sync-cards' size={11} />
      {cardCount}
    </span>
  </Tooltip>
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
 * A card's name as a field over its tab strip (S7 重命名卡片): 「卡名」 before it, the name its tabs give after it, all
 * of it selected, at most 60 characters; ↩ or a click elsewhere keeps what was typed (nothing gives the tabs' name
 * back), Esc keeps the old name.
 * @param props - the card, the name it shows, the name its tabs give, and the card context.
 * @returns the field.
 */
function CardNameField({ cardId, shown, given, context }: {
  readonly cardId: CardId
  readonly shown: string
  readonly given: string
  readonly context: CardContext
}) {
  const { stage, t } = context
  const isDone = useRef(false)
  const field = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    field.current?.focus()
    field.current?.select()
  }, [])
  const finish = (typed: string | undefined): void => {
    if (isDone.current) return
    isDone.current = true
    stage.finishCardRename(cardId, typed)
  }
  return <label
    className={css.cardNameField}
    data-oa-card-name-field=''
    onPointerDown={(event) => { event.stopPropagation() }}
    onClick={(event) => { event.stopPropagation() }}
    onDoubleClick={(event) => { event.stopPropagation() }}
  >
    <span className={css.cardNameLabel}>{t('card.nameField')}</span>
    <input
      className={css.cardNameInput}
      aria-label={t('card.nameField')}
      defaultValue={shown}
      maxLength={TAB_NAME_MAX_LENGTH}
      ref={field}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Enter') finish(event.currentTarget.value)
        if (event.key === 'Escape') finish(undefined)
      }}
      onBlur={(event) => { finish(event.currentTarget.value) }}
    />
    <span className={css.cardNameDefault} data-oa-card-name-default=''>{given}</span>
  </label>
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
  return <KindGlyph type={stage.registry.effective(kind)} />
}

/**
 * A tab's icon and title, in the header and on the merge chip.
 * @param props - the tab and the card context.
 * @returns the label.
 */
export function TabLabel({ tab, context }: { readonly tab: DrawnTab; readonly context: CardContext }) {
  const { stage } = context
  useObserved(stage.registry.revision)
  const kind = tab.kind === 'component' ? tab.record.kind : tab.placeholder.type.kind
  const type = stage.registry.effective(kind)
  const record = tab.kind === 'component' ? tab.record : undefined
  const titleSource = useMemo(() => {
    if (record === undefined) return NO_TITLE
    return type?.title({ id: record.id, cardId: record.cardId, hostId: record.hostId }, record.state) ?? NO_TITLE
  }, [type, record])
  const title = useObserved(titleSource)
  const isNamedHere = useObserved(stage.renaming, renaming => renaming === record?.id)
  const isRenaming = record !== undefined && isNamedHere
  const given = title ?? type?.label() ?? kind
  const shown = record?.alias ?? given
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
    >{shown}</span>}
    {record !== undefined && <SyncBadge componentId={record.id} context={context} />}
  </>
}

/**
 * One of the header's buttons on its right (卡片实现规格 5.2): its tip below it, a press that never moves the card; the
 * ones a narrow card folds into 「⋯」 are marked.
 * @param props - its name and the tip's second line, the keys that do the same, whether it folds, is pressed or opens a
 *   menu, an attribute tests find it by, and what a press does.
 * @returns the button.
 */
function HeadButton({
  label, detail, keys, folds = false, isPressed, opensMenu = false, isMenuOpen, marker, onPress, children,
}: {
  readonly label: string
  /** The tip's second line: what the button does (卡片实现规格 5.2). */
  readonly detail?: string
  readonly keys?: readonly string[]
  readonly folds?: boolean
  readonly isPressed?: boolean
  readonly opensMenu?: boolean
  readonly isMenuOpen?: boolean
  readonly marker?: `data-${string}`
  readonly onPress: (button: HTMLButtonElement) => void
  readonly children: ReactNode
}) {
  return <Tooltip label={label} detail={detail} shortcutKeys={keys} portal>
    <button
      type='button'
      className={css.headButton}
      data-control=''
      data-oa-folds={folds ? '' : undefined}
      {...marker === undefined ? {} : { [marker]: '' }}
      aria-label={label}
      aria-pressed={isPressed}
      aria-haspopup={opensMenu ? 'menu' : undefined}
      aria-expanded={opensMenu ? isMenuOpen : undefined}
      // A press on a button that opens a menu must not reach the open menu's outside-press dismissal first.
      onPointerDown={(event) => { if (opensMenu) event.stopPropagation() }}
      onClick={(event) => {
        event.stopPropagation()
        onPress(event.currentTarget)
      }}
    >{children}</button>
  </Tooltip>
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
 * What lies over the canvas and takes presses there — the bars, a menu, a question, the sessions panel — relative to
 * the canvas area: everything after the canvas in document order, at each level up to the body, that takes the pointer;
 * a container that does not (the shell's overlay layer) gives its children's boxes. Read once when a drag starts
 * moving, so a drag does not ask the page to lay itself out on every frame (stage.headerCardAt).
 * @param canvas - the canvas stage element.
 * @returns the boxes; a point on one of them is on no card.
 */
function coversOver(canvas: HTMLElement): ScreenRect[] {
  const origin = canvas.getBoundingClientRect()
  const covers: ScreenRect[] = []
  const collect = (element: Element): void => {
    const style = getComputedStyle(element)
    if (style.display === 'none') return
    const box = element.getBoundingClientRect()
    const hasBox = box.width > 0 && box.height > 0
    // A hidden element covers nothing, but what it holds can still show: the bell's line under hidden bars.
    const isHidden = style.visibility === 'hidden'
    if (isHidden || style.pointerEvents === 'none' || !hasBox) {
      for (const child of element.children) collect(child)
      return
    }
    covers.push({ x: box.left - origin.left, y: box.top - origin.top, w: box.width, h: box.height })
  }
  for (let level: Element | null = canvas; level !== null && level !== canvas.ownerDocument.body; level = level.parentElement) {
    for (let next = level.nextElementSibling; next !== null; next = next.nextElementSibling) collect(next)
  }
  return covers
}

/** What lies over the canvas for a drag: read when it starts moving, again when the bars hide or show. */
interface FollowedCovers {
  /** @returns the boxes as last read. */
  readonly now: () => readonly ScreenRect[]
  /** The drag is over: stop following the bars. */
  readonly stop: () => void
}

/**
 * Keep what lies over the canvas read while a drag lasts (stage.headerCardAt): once now, and again each time the shell
 * hides or shows the bars, so the page is never asked on a drag's own frames.
 * @param canvas - the canvas stage element.
 * @param barVisibility - whether the shell's bars are hidden.
 * @returns the boxes and how to stop.
 */
function followCovers(canvas: HTMLElement, barVisibility: HostObservable<BarVisibility>): FollowedCovers {
  let covers = coversOver(canvas)
  let isStopped = false
  const stopListening = barVisibility.subscribe(() => {
    // The bars are drawn again on the next frame.
    requestAnimationFrame(() => {
      if (!isStopped) covers = coversOver(canvas)
    })
  })
  return {
    now: () => covers,
    stop: () => {
      isStopped = true
      stopListening()
    },
  }
}

/**
 * Finish any pending preview scroll before measuring the chip's destination in viewport pixels (卡片实现规格 11.2):
 * insertion line while tabs move in; the tab they merge into when every one does, or 「⌄ n」 while that tab is out of
 * sight.
 * @param canvas - the canvas stage element.
 * @param cardId - the card merged into.
 * @param shown - the survivor of the dragged selection when all the tabs merge.
 * @returns the chip's final box and whether the overflow button was marked.
 */
function settleLanding(canvas: HTMLElement, cardId: CardId, shown: ComponentId) {
  const card = cardElementIn(canvas, cardId)
  if (!card) return { landsAt: undefined, onMore: false }
  const insert = card.querySelector('[data-oa-merge-insert]')
  const more = card.querySelector('[data-oa-tabs-more][data-oa-tab-merging]')
  const place = insert ?? card.querySelector('[data-oa-title-tab]') ?? showMergeTab(card, shown) ?? more
  return { landsAt: place ? landingBox(place, insert !== null) : undefined, onMore: more !== null && place === more }
}

const NO_TAB_IDS: readonly ComponentId[] = []

/** A card the write leaves as it was keeps its tab: the dragged-out tab opens again after this long. */
const LEFT_TAB_SETTLE_MS = 1000

/**
 * One card on the canvas.
 * @param props - the drawn card, whether it is focused, where it fills the canvas when maximized, the menu bindings and
 * the card context.
 * @returns the card.
 */
export function CardFrame({ card, isFocused, maximized, flight, menus, context }: {
  readonly card: DrawnCard
  readonly isFocused: boolean
  /** The style that fills the canvas with the card while it is maximized (卡片实现规格 7). */
  readonly maximized: CSSProperties | undefined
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
  const tabsMore = useRef<HTMLButtonElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const { record, tabs, selected } = card
  const cardId: CardId = record.id
  const linkMark = useLinkMark(cardId, context)
  const { rect } = card
  const shown = tabs.find(tab => tabIdOf(tab) === selected)
  // The strip's 新增页签 shows once there is a strip; a title row adds tabs from the card menu (K3 moves it to the header).
  const hasTabStrip = tabs.length > 1
  const isMaximized = maximized !== undefined
  // Maximized with one tab, the card shows no head; it comes down from the window's top edge (卡片实现规格 7).
  const isHeadTucked = isMaximized && !hasTabStrip
  const isHeadOut = useHeadAtTopEdge(isHeadTucked, head)
  const pinned = isMaximized ? undefined : record.pinned
  // Every property a pinned card's drawing writes (below) is set here too, so a card that stops being pinned, or is
  // maximized while pinned, is drawn by React alone.
  const placedStyle = {
    left: rect.x, top: rect.y, width: rect.w, height: rect.h, zIndex: record.z, transform: 'none', transformOrigin: '0 0',
  }
  // A maximized card fills the canvas; a pinned card's place is written outside React (below), and React leaves those
  // properties alone; any other card sits at its place in the world.
  let cardStyle: CSSProperties | undefined = placedStyle
  if (maximized !== undefined) cardStyle = maximized
  else if (pinned !== undefined) cardStyle = undefined
  // The colour a link mark is drawn in (LinkCardMark.tsx); a pinned card's place is not React's, its colour is.
  const linkColor = linkMarkColor(linkMark)
  if (linkColor !== undefined) cardStyle = { ...cardStyle, '--link-color': linkColor } as CSSProperties
  // Where a tab dragged along the strip would go, in pixels from the header's left edge; and which tab is dragged.
  const [tabInsert, setTabInsert] = useState<number | undefined>(undefined)
  const [draggedTab, setDraggedTab] = useState<ComponentId | undefined>(undefined)
  // The size a resize gives the card, shown beside it while the drag lasts (演示页 .guide.size).
  const [resizedSize, setResizedSize] = useState<Extent | undefined>(undefined)
  // The focused tab's content is open here too (S12 6.1): a dashed ring says the two cards are one.
  // Each card reads only its own part of what the stage shares, so it redraws only when that part changes.
  const isPaired = useObserved(stage.model.pairedCards, paired => paired.has(cardId))
  const isClosing = useObserved(stage.closingCards, closing => closing.has(cardId))
  const isSliding = useObserved(stage.slidingCards, sliding => sliding.has(cardId))
  // Only a whole card moved gives way to the chip; a card a tab is dragged out of stays.
  const isMergeSource = useObserved(stage.mergePreview, merge => merge?.sourceId === cardId && merge.tabId === undefined)
  const mergeInto = useObserved(stage.mergePreview, merge => (merge?.targetId === cardId ? merge.plan : undefined))
  const isMergeTarget = mergeInto !== undefined
  // While a release would merge in, the tabs that would take in a tab of the same content are outlined and no line is
  // drawn for them; once merged they flash as the tint fades (卡片实现规格 11.2 待并、并入).
  const keptOnRelease = new Set(mergeInto?.merged.map(merge => merge.kept))
  const hasTabsMovingIn = mergeInto !== undefined && mergeInto.moved.length > 0
  // Merged into just now: the merge tint fades a little after the release (卡片实现规格 11.2 并入).
  const landing = useObserved(stage.landingCard, value => value?.cardId === cardId ? value : undefined)
  const isLanding = landing !== undefined
  const keptOnLanding = landing?.keptIds ?? NO_TAB_IDS
  // The tabs after an arriving one slide aside as it opens (slideTabs), from where they were while the card was the one
  // to merge into: read then, once, not on every draw of every card.
  const placesBeforeArrival = useRef<TabPlaces | undefined>(undefined)
  const arrivalDelay = useRef<number | undefined>(undefined)
  // A tab that arrives by a release opens to its width once it is drawn (并入, 放回); the one a title line was grows its
  // tab look.
  const openIfArriving = (tabId: ComponentId) => (element: HTMLDivElement | null): void => {
    if (element === null) return
    const arrival = stage.arrivalOf(tabId)
    if (arrival === undefined) return
    if (!arrival.opens) {
      growTabLook(element, arrival.delay)
      return
    }
    openTab(element, arrival.delay)
    arrivalDelay.current = Math.min(arrivalDelay.current ?? arrival.delay, arrival.delay)
  }
  useLayoutEffect(() => {
    if (isMergeTarget && strip.current !== null) placesBeforeArrival.current = tabPlacesIn(strip.current)
  }, [isMergeTarget])
  // The tabs' refs, which see the arrivals, run before this in the same commit.
  useLayoutEffect(() => {
    const delay = arrivalDelay.current
    const before = placesBeforeArrival.current
    arrivalDelay.current = undefined
    if (delay === undefined || before === undefined || strip.current === null) return
    placesBeforeArrival.current = undefined
    slideTabs(strip.current, before, { duration: DRAG_MS.tabIn, delay })
  })
  // Files dragged in from the system light only the card they would go into, saying where (S9 L6).
  const fileDropLabel = useObserved(stage.fileDrops.target, target => target?.cardId === cardId ? target.label : undefined)
  // From far away a card is drawn by the camera's tier (画布交互规格 2, C1, C5); a pinned or maximized card stays as it is.
  const cameraTier = useObserved(stage.camera.tier)
  const tier = pinned === undefined && !isMaximized ? cameraTier : 'normal'
  const faceTier = tier === 'summary' || tier === 'block' ? tier : undefined
  const isViewOnly = tier === 'view'
  // A face stands for the whole card: its content is not drawn behind it.
  const contentTab = faceTier === undefined ? shown : undefined
  // The card's state is its most urgent tab's, from the model (K9): a one-tab card's chip and every card's frame.
  const cardStatus = useCardStatus(stage, cardId)

  // A pinned card stays put on the screen whatever the camera does, so it follows the camera outside React, as the
  // world itself does (CanvasStage), drawn at the zoom it was pinned at and kept inside the canvas area.
  useLayoutEffect(() => {
    const element = frame.current
    if (pinned === undefined || element === null) return undefined
    const { camera, area } = stage.camera
    const draw = (): void => {
      const held = stage.heldPlaces.getSnapshot().get(cardId)
      const screen = clampedIntoArea(held?.kind === 'pinned' ? held.place : pinned, area.getSnapshot())
      const placement = screenPlacement(camera.getSnapshot(), screen, PINNED_Z_BASE + record.z, screen.scale)
      element.style.left = `${String(placement.left)}px`
      element.style.top = `${String(placement.top)}px`
      element.style.width = `${String(placement.width)}px`
      element.style.height = `${String(placement.height)}px`
      element.style.transform = `scale(${String(placement.scale)})`
      element.style.transformOrigin = '0 0'
      element.style.zIndex = String(placement.z)
    }
    draw()
    const releaseCamera = camera.subscribe(draw)
    const releaseArea = area.subscribe(draw)
    const releaseHeld = stage.heldPlaces.subscribe(draw)
    // The style React gives the card next overwrites all of it: clearing it here would undo a maximized card's scale,
    // which React has already set by the time this runs.
    return () => {
      releaseCamera()
      releaseArea()
      releaseHeld()
    }
  }, [stage, cardId, pinned, record.z])
  // A card in the world that a move or resize holds is drawn where the gesture has it, every frame, outside React: the
  // card is not rendered again while it moves (0313 第六单). Let go, it is drawn by its record again, the one the
  // release wrote; React keeps every side no gesture holds on the record meanwhile (review R4).
  useLayoutEffect(() => {
    const element = frame.current
    if (pinned !== undefined || element === null) return undefined
    let drawnSides: Partial<WorldRect> | undefined
    const draw = (): void => {
      const held = stage.heldPlaces.getSnapshot().get(cardId)
      const sides = held?.kind === 'world' ? held.sides : undefined
      if (sides === drawnSides) return
      const wasHeld = drawnSides !== undefined
      drawnSides = sides
      const stored = stage.model.drawn.getSnapshot().find(drawn => drawn.record.id === cardId)?.rect
      const shown = sides ?? (wasHeld ? stored : undefined)
      if (shown === undefined) return
      for (const [field, property] of STYLE_OF_FIELD) {
        const value = shown[field]
        if (value !== undefined) element.style[property] = `${String(value)}px`
      }
    }
    const releaseHeld = stage.heldPlaces.subscribe(draw)
    return () => {
      releaseHeld()
      stage.letGo(cardId)
    }
  }, [stage, cardId, pinned])
  const maximizeLabel = isMaximized ? t('card.restore') : t('card.maximize')
  const headKeys = useObserved(context.headKeys)
  const maximizeKeys = headKeys.maximize
  // A pinned card stays pinned while it is maximized, so restoring it brings it back on the screen where it was; the
  // button is not drawn then, as maximized offers no pinning (卡片实现规格 6、7).
  const isPinned = record.pinned !== undefined
  const pinDetail = isPinned ? t('card.unpinDetail') : t('card.pinDetail')
  const moreOpener = useId()
  // Which of this card's menus is open, if one is: the 「⋯」's or a tab's.
  const menuOpener = useObserved(stage.menuOpener, opener => isOpenerOf(opener, moreOpener, tabs) ? opener : undefined)
  const isMoreOpen = menuOpener === moreOpener
  const menuOpenOn = (tab: DrawnTab): '' | undefined => menuOpener === tabMenuOpenerOf(tabIdOf(tab)) ? '' : undefined
  // A folded strip keeps the tab shown and 「⌄ n」 (卡片实现规格 21); the field naming the card covers it (S7).
  const isStripCollapsed = hasTabStrip && record.tabStripCollapsed === true
  const mergeTab = hasTabsMovingIn ? undefined : mergeInto?.shown
  const { held, moving } = useMergeReveal(strip, tabsMore, mergeTab, isLanding)
  const headerSelection = held ?? selected
  const headerTab = held === undefined ? shown : tabs.find(tab => tabIdOf(tab) === held)
  const stripTabs = isStripCollapsed ? tabs.filter(tab => tabIdOf(tab) === headerSelection).slice(0, 1) : tabs
  const isRenamingCard = useObserved(stage.renamingCard, renaming => renaming === cardId) && hasTabStrip
  const togglePin = useCallback(() => { stage.togglePin(cardId) }, [stage, cardId])
  const addTab = useCallback(() => { stage.addTab(cardId) }, [stage, cardId])
  const openMore = useCallback((button: HTMLButtonElement) => {
    const box = button.getBoundingClientRect()
    stage.openCardMoreMenu(cardId, { x: box.left, y: box.bottom }, moreOpener)
  }, [stage, cardId, moreOpener])
  const toggleMaximize = useCallback(() => { stage.toggleMaximize(cardId) }, [stage, cardId])
  const closeCard = useCallback(() => { stage.closeCard(cardId) }, [stage, cardId])

  // A title line shows its line underneath once the card's content has scrolled down (卡片实现规格 4.1).
  const [isBodyScrolled, setIsBodyScrolled] = useState(false)
  useEffect(() => {
    const element = frame.current
    if (element === null) return undefined
    const onScroll = (event: Event): void => {
      const scrolled = event.target
      if (!(scrolled instanceof Element) || head.current?.contains(scrolled) === true) return
      setIsBodyScrolled(scrolled.scrollTop > 0)
    }
    element.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => { element.removeEventListener('scroll', onScroll, { capture: true }) }
  }, [])
  const picked = useObserved(stage.tabToReveal, reveal => reveal?.cardId === cardId ? reveal : undefined)
  const fit = useTabStrip({ strip, grow, tabsMore }, {
    tabKey: stripTabs.map(tabIdOf).join(' '), selected: String(selected), picked,
    preview: mergeTab, moving,
  })
  const mergingIntoMore = mergeInto?.merged.some(({ kept }) => fit.isCrowdedOut || (isStripCollapsed && kept !== selected))
  // 「⌄ n」 counts every tab not seen: on a folded strip the others, or all of them once the shown one is crowded out.
  let unseen = fit.unseen
  if (isStripCollapsed) unseen = fit.isCrowdedOut ? tabs.length : tabs.length - 1
  // The tabs 「⌄ n」 stands for, whose most urgent state its dot shows (S7 四): all of them once the shown one is crowded
  // out, else the others (the strip does not say which of those are scrolled out of sight).
  const unseenTabIds = tabs.map(tabIdOf).filter(tabId => fit.isCrowdedOut || tabId !== selected)
  // A vertical wheel over the strip scrolls it sideways (卡片实现规格 4.3); not passive, to keep it from the content.
  useEffect(() => {
    const element = strip.current
    if (element === null) return undefined
    const onWheel = (event: WheelEvent): void => {
      // A pinch or a ⇧⌘ wheel never comes here: the canvas takes those in the capture phase (CanvasStage.tsx).
      const isVertical = Math.abs(event.deltaY) > Math.abs(event.deltaX)
      if (!isVertical) return
      event.preventDefault()
      element.scrollLeft += event.deltaY
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => { element.removeEventListener('wheel', onWheel) }
  }, [hasTabStrip])

  // A gesture holds only the sides it moves, so a size or place another window sets meanwhile shows at once and stays
  // after the release (review R4).
  const preview = (moved: Partial<WorldRect>): void => { stage.hold(cardId, { kind: 'world', sides: moved }) }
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
    // A maximized card cannot be moved or resized (spec 4-11). A press with ⇧⌘ pans the canvas (CanvasStage.tsx).
    if (event.button !== 0 || holdsCanvasChord(event) || isOnControl || isMaximized) return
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
    let pointer = { at: areaPointOf(event), isSnapping: true }
    let place: WorldRect = rect
    let isMoving = false
    let isCancelled = false
    // Read on the first move, once the press has closed any menu it pressed outside of.
    let covers: FollowedCovers | undefined
    const follow = (): void => {
      const under = stage.camera.worldAt(pointer.at)
      covers ??= followCovers(canvas, context.barVisibility)
      stage.hoverHeader(cardId, stage.headerCardAt(pointer.at, cardId, covers.now()), pointer.at)
      // The card snaps to the cards in sight; holding ⌘ moves it freely (spec 4-06), as does a card about to merge.
      const isMerging = stage.mergePreview.getSnapshot()?.sourceId === cardId
      const moved = { ...rect, x: rect.x + under.x - grab.x, y: rect.y + under.y - grab.y }
      place = stage.movedPlace(cardId, moved, pointer.isSnapping && !isMerging)
      preview({ x: place.x, y: place.y })
    }
    const view = canvas.ownerDocument.defaultView
    // Escape puts the card back where the move began; the canvas stays where it scrolled (演示页 cancelDrag). The card
    // flies back there; shown as a chip, it grows back from the chip instead (卡片实现规格 11.2 取消).
    const onKeyDown = (key: KeyboardEvent): void => {
      if (key.key !== 'Escape' || !isMoving) return
      key.preventDefault()
      key.stopPropagation()
      const element = frame.current
      const at = element === null ? undefined : { left: element.offsetLeft, top: element.offsetTop }
      const isChip = stage.mergePreview.getSnapshot()?.sourceId === cardId
      preview({ x: rect.x, y: rect.y })
      if (element !== null && at !== undefined && !isChip) flyCardBack(element, at)
      cancelMove.current?.()
    }
    const stopFollowing = followDrag(event, {
      move: (_dx, _dy, next) => {
        if (!isMoving) {
          stage.startMove(cardId, rect)
          stage.minimap.reportArranging(true)
        }
        isMoving = true
        canvas.dataset.arranging = ''
        if (frame.current !== null) frame.current.dataset.dragging = ''
        pointer = { at: areaPointOf(next), isSnapping: !next.metaKey }
        follow()
        stage.edgePan(pointer.at, follow)
      },
      // The canvas is the one found at the press: when the card goes away mid-move, the frame is gone already.
      end: (hasMoved) => {
        view?.removeEventListener('keydown', onKeyDown, true)
        cancelMove.current = undefined
        covers?.stop()
        delete canvas.dataset.arranging
        if (frame.current !== null) delete frame.current.dataset.dragging
        const merge = stage.mergePreview.getSnapshot()
        const mergeTarget = merge?.sourceId === cardId ? merge.targetId : undefined
        const isMerged = hasMoved && !isCancelled && mergeTarget !== undefined
        if (isMoving) stage.minimap.reportArranging(false)
        // The chip, going with the preview, flies to where the tabs go (卡片实现规格 11.2 并入).
        if (isMerged && merge) {
          stage.land({ targetId: mergeTarget, plan: merge.plan, ...settleLanding(canvas, mergeTarget, merge.plan.shown) })
        }
        stage.endMove()
        let ghostGoes: GhostEnd = 'now'
        if (isMerged) ghostGoes = 'fade'
        else if (isCancelled) ghostGoes = 'after-back'
        stage.endMoveGhost(ghostGoes)
        suppressClick.current = hasMoved
        if (hasMoved && !isCancelled && mergeTarget === undefined) stage.placeCard(cardId, { x: place.x, y: place.y })
        // The card goes with the merge; should the Host refuse it, the card is back where it was.
        if (isMerged) stage.mergeCard(cardId, mergeTarget)
        stage.letGo(cardId)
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
    if (event.button !== 0 || holdsCanvasChord(event) || isOnControl || !isStored || isHeldInPlace) return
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
    const tabElement = event.currentTarget
    // While the tab is out of its strip: its place closing, and the tab left alone losing its tab look (动画二 脱出).
    let leaving: { readonly tab: LeavingTab; readonly toTitleLine: Animation | undefined } | undefined
    const leave = (): void => {
      if (leaving !== undefined) return
      const other = tabs.length === 2 ? tabs.map(tabIdOf).find(id => id !== tabId) : undefined
      const otherElement = other === undefined ? undefined : tabElementIn(stripElement, other)
      leaving = { tab: closeTab(tabElement), toTitleLine: otherElement === undefined ? undefined : fadeToTitleLine(otherElement) }
      // Out of its strip, the tab is a card being moved: the minimap comes up (C4).
      stage.minimap.reportArranging(true)
    }
    // The tab comes back to its strip (动画二 放回): the card it was out as flies home as a faint chip, and its place opens
    // again a little later.
    const comeBack = (): void => {
      if (leaving === undefined) return
      const card = canvas.querySelector<HTMLElement>('[data-oa-detached-tab]')
      if (card !== null) returnTabCard(card, screenBoxOf(tabElement))
      leaving.tab.comeBack(RETURN_OPEN_DELAY_MS)
      // The tab left alone gets its tab look back the way it lost it (动画二 放回: 原卡变过单页签的，再变回页签样式).
      const look = leaving.toTitleLine
      if (look !== undefined) {
        look.onfinish = () => { look.cancel() }
        look.reverse()
      }
      leaving = undefined
      stage.minimap.reportArranging(false)
    }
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
    // Read on the first move out, once the press has closed any menu it pressed outside of.
    let covers: FollowedCovers | undefined
    const followOut = (): void => {
      const under = stage.camera.worldAt(pointer.at)
      detached = { x: under.x - grabOffset.x, y: under.y - grabOffset.y, w: rect.w, h: rect.h }
      covers ??= followCovers(canvas, context.barVisibility)
      stage.hoverHeader(cardId, stage.headerCardAt(pointer.at, cardId, covers.now()), pointer.at, tabId)
      const isMerging = stage.mergePreview.getSnapshot()?.tabId === tabId
      stage.detachedTab.set(isMerging ? undefined : { cardId, tabId, rect: detached })
    }
    const view = canvas.ownerDocument.defaultView
    const onKeyDown = (key: KeyboardEvent): void => {
      if (key.key !== 'Escape') return
      key.preventDefault()
      key.stopPropagation()
      comeBack()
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
          comeBack()
          stage.endMove()
          detached = undefined
          delete canvas.dataset.arranging
          followAlong()
          return
        }
        before = undefined
        setTabInsert(undefined)
        canvas.dataset.arranging = ''
        leave()
        followOut()
        stage.edgePan(pointer.at, followOut)
      },
      end: (hasMoved) => {
        view?.removeEventListener('keydown', onKeyDown, true)
        cancelMove.current = undefined
        covers?.stop()
        delete canvas.dataset.arranging
        const merge = stage.mergePreview.getSnapshot()
        const mergeTarget = merge?.tabId === tabId ? merge.targetId : undefined
        if (hasMoved && !isCancelled && mergeTarget !== undefined && merge) {
          stage.land({ targetId: mergeTarget, plan: merge.plan, ...settleLanding(canvas, mergeTarget, merge.plan.shown) })
        }
        // Should the write leave the tab where it was, its place opens again.
        const left = leaving
        if (left !== undefined) {
          stage.minimap.reportArranging(false)
          setTimeout(() => {
            if (!tabElement.isConnected) return
            left.tab.restore()
            left.toTitleLine?.cancel()
          }, LEFT_TAB_SETTLE_MS)
        }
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
        stage.hold(cardId, { kind: 'pinned', place: moved(dx, dy) })
      },
      end: (hasMoved, dx, dy) => {
        markArranging(false)
        suppressClick.current = hasMoved
        if (hasMoved) stage.placePinned(cardId, moved(dx, dy))
        stage.letGo(cardId)
      },
    })
  }
  const onResizePointerDown = (edge: ResizeEdge) => (event: ReactPointerEvent<HTMLElement>): void => {
    if (event.button !== 0 || holdsCanvasChord(event)) return
    event.stopPropagation()
    const min = card.minSize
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
        stage.letGo(cardId)
      },
    })
  }
  // A stored tab right-clicked, in the strip or as a one-tab card's title, opens its own menu (卡片实现规格 9.2); a tab
  // being made has none yet.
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
  // The header's blank right-clicked opens 「卡片公共」 at the pointer (卡片实现规格 9.2 D6, 第 18 节). The keyboard menu
  // keys keep the menu service's own placement.
  // A card seen from far away is moved, focused and opened from anywhere on it; a double click flies back to 100% with it
  // in the middle (画布交互规格 2, C1, C5).
  const farGestures: FaceGestures = {
    onPointerDown: onHeadPointerDown,
    onClick: () => {
      if (suppressClick.current) {
        suppressClick.current = false
        return
      }
      stage.focusCard(cardId, false)
    },
    onDoubleClick: () => { stage.revealCard(cardId) },
    onContextMenu: (event) => {
      event.preventDefault()
      event.stopPropagation()
      stage.openCardMenu(cardId, { x: event.clientX, y: event.clientY })
    },
  }
  const headMenu = menus.getTriggerProps({ kind: CANVAS_CARD_MENU_TARGET, value: { canvasId: stage.canvasId, cardId } }, {
    onContextMenu: (event) => {
      event.preventDefault()
      stage.openCardMenu(cardId, { x: event.clientX, y: event.clientY })
    },
  })

  return <div
    ref={frame}
    className={css.card}
    data-oa-card={cardId}
    data-focused={isFocused ? '' : undefined}
    data-oa-closing={isClosing ? '' : undefined}
    // A card on its way out takes no keyboard, pointer or reader any more (卡片实现规格 8.1 第 4 条).
    inert={isClosing}
    data-oa-sliding={isSliding ? '' : undefined}
    data-oa-paired={isPaired ? '' : undefined}
    data-oa-flight={flight}
    data-maximized={isMaximized ? '' : undefined}
    data-oa-head-tucked={isHeadTucked ? '' : undefined}
    data-oa-head-out={isHeadOut ? '' : undefined}
    data-pinned={pinned === undefined ? undefined : ''}
    data-merge-source={isMergeSource ? '' : undefined}
    data-merge-target={isMergeTarget ? '' : undefined}
    data-merge-landing={isLanding ? '' : undefined}
    data-file-drop-target={fileDropLabel === undefined ? undefined : ''}
    data-oa-link-mark={linkMark?.kind}
    data-oa-face={tier === 'normal' ? undefined : tier}
    {...frameStatusAttributes(cardStatus)}
    style={cardStyle}
  >
    <StatusFlow cardId={cardId} status={cardStatus} />
    <LinkArrival cardId={cardId} context={context} />
    <LinkPickChip mark={linkMark} context={context} />
    {faceTier !== undefined && <SummaryFace card={card} tier={faceTier} isFocused={isFocused} context={context} gestures={farGestures} />}
    <div
      ref={head}
      className={css.head}
      data-oa-card-head={faceTier === undefined ? '' : undefined}
      data-title-line={hasTabStrip ? undefined : ''}
      data-scrolled={isBodyScrolled ? '' : undefined}
      onPointerDown={onHeadPointerDown}
      onClick={onHeadClick}
      onDoubleClick={onHeadDoubleClick}
      {...headMenu}
    >
      {isRenamingCard && <CardNameField
        cardId={cardId}
        shown={stage.model.cardNameOf(cardId)?.name ?? ''}
        given={stage.model.tabsCardNameOf(cardId) ?? ''}
        context={context}
      />}
      {hasTabStrip && !isRenamingCard && <div
        ref={strip}
        className={css.tabs}
        style={{ '--selected-tab-least': `${String(SELECTED_TAB_LEAST_WIDTH)}px` } as CSSProperties}
        role='tablist'
        data-fade={fadeAttributeOf(fit.fades)}
        data-crowded-out={fit.isCrowdedOut ? '' : undefined}
        data-collapsed={isStripCollapsed ? '' : undefined}
      >
        {stripTabs.map(tab => <div
          key={tabIdOf(tab)}
          ref={openIfArriving(tabIdOf(tab))}
          className={css.tab}
          role='tab'
          aria-selected={tabIdOf(tab) === headerSelection}
          data-tab={tabIdOf(tab)}
          data-menu-open={menuOpenOn(tab)}
          data-dragged={draggedTab === tabIdOf(tab) ? '' : undefined}
          data-oa-tab-merging={keptOnRelease.has(tabIdOf(tab)) ? '' : undefined}
          data-oa-tab-merged={!landing?.onMore && keptOnLanding.includes(tabIdOf(tab)) ? '' : undefined}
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
          <TabStatusMark componentId={tabIdOf(tab)} context={context} />
          <button
            type='button'
            className={css.tabClose}
            data-control=''
            data-oa-tab-close=''
            aria-label={t('tab.close')}
            onClick={(event) => {
              event.stopPropagation()
              stage.closeTab(tabIdOf(tab))
            }}
          ><Icon name='general/close' size={12} /></button>
        </div>)}
      </div>}
      {!hasTabStrip && shown !== undefined && <span
        className={css.titleTab}
        data-oa-title-tab=''
        data-menu-open={menuOpenOn(shown)}
        data-oa-tab-merging={keptOnRelease.has(tabIdOf(shown)) ? '' : undefined}
        data-oa-tab-merged={keptOnLanding.includes(tabIdOf(shown)) ? '' : undefined}
        onContextMenu={onTabContextMenu(shown)}
      >
        <TabLabel tab={shown} context={context} />
      </span>}
      {!hasTabStrip && <StatusChip status={cardStatus?.status} t={t} />}
      {hasTabStrip && !isRenamingCard && unseen > 0 && <Tooltip label={t('tabs.more')} portal>
        <button
          ref={tabsMore}
          type='button'
          className={css.tabsMore}
          data-control=''
          data-oa-tabs-more={unseen}
          data-oa-tab-merging={mergingIntoMore ? '' : undefined}
          data-oa-tab-merged={landing?.onMore ? '' : undefined}
          aria-haspopup='menu'
          aria-label={t('tabs.more')}
          onClick={(event) => {
            event.stopPropagation()
            const button = event.currentTarget.getBoundingClientRect()
            stage.openCardTabsMenu(cardId, { x: button.left, y: button.bottom + TABS_MENU_POINT_DROP })
          }}
        >
          {fit.isCrowdedOut && headerTab !== undefined && <TabGlyph tab={headerTab} context={context} />}
          <Icon name='general/chevronDown' size={12} />
          {unseen}
          <HiddenTabsMark componentIds={unseenTabIds} context={context} />
        </button>
      </Tooltip>}
      {hasTabsMovingIn && <span className={css.mergeInsert} data-oa-merge-insert='' />}
      {tabInsert !== undefined && <span className={css.tabInsert} data-oa-tab-insert='' style={{ left: tabInsert }} />}
      <span ref={grow} className={css.grow} data-oa-head-blank='' />
      <div className={css.headActions}>
        {/* Maximized is the whole window: it offers neither pinning nor closing the card (卡片实现规格 7, owner 2026-12-19). */}
        {!isMaximized && <HeadButton
          label={isPinned ? t('card.unpin') : t('card.pin')}
          detail={pinDetail}
          folds
          isPressed={isPinned}
          onPress={togglePin}
        ><Icon name={isPinned ? 'pin-filled' : 'general/pin'} size={16} /></HeadButton>}
        <span className={css.headSlot} data-oa-folds=''><LinkButton cardId={cardId} context={context} /></span>
        <HeadButton label={t('card.add')} detail={t('card.addDetail')} folds marker='data-oa-add-tab' onPress={addTab}>
          <Icon name='general/add' size={16} />
        </HeadButton>
        <HeadButton label={t('card.more')} marker='data-oa-head-more' opensMenu isMenuOpen={isMoreOpen} onPress={openMore}>
          <Icon name='general/moreHorizontal' size={16} />
          <LinkCount cardId={cardId} context={context} />
        </HeadButton>
        <HeadButton label={maximizeLabel} keys={maximizeKeys} onPress={toggleMaximize}>
          <Icon name={isMaximized ? 'restore-arrows' : 'max-arrows'} size={16} />
        </HeadButton>
        {!isMaximized && <HeadButton label={t('card.close')} keys={headKeys.close} marker='data-oa-card-close' onPress={closeCard}>
          <Icon name='general/close' size={16} />
        </HeadButton>}
      </div>
    </div>
    {/* In a window the system's buttons stay at the top left of a maximized card: a row is kept for them and for moving
        the window (卡片实现规格 7). */}
    {isHeadTucked && <div className={css.windowRow} data-window-drag='' aria-hidden='true' />}
    {/* The content stays mounted while the card is view only, so nothing half typed is lost; it takes no input then. */}
    <div className={css.contentSlot} inert={isViewOnly}>
      {contentTab?.kind === 'component' && contentTab.record.kind === GRID_KIND && <GridContent key={contentTab.record.id} record={contentTab.record} context={context} />}
      {contentTab?.kind === 'component' && contentTab.record.kind !== GRID_KIND && <ComponentContent key={contentTab.record.id} record={contentTab.record} isOnlyTab={tabs.length === 1} context={context} />}
      {contentTab?.kind === 'placeholder' && <PlaceholderContent
        key={contentTab.placeholder.id}
        placeholder={contentTab.placeholder}
        failed={contentTab.failed}
        isOnlyTab={tabs.length === 1}
        context={context}
      />}
    </div>
    {isViewOnly && <div
      className={css.viewCover}
      data-oa-view-cover=''
      onPointerDown={farGestures.onPointerDown}
      onClick={farGestures.onClick}
      onDoubleClick={farGestures.onDoubleClick}
      onContextMenu={farGestures.onContextMenu}
    />}
    {fileDropLabel !== undefined && <span className={css.fileDropLabel} data-oa-file-drop-label=''>
      <Icon name='general/add' size={14} />
      {fileDropLabel}
    </span>}
    {resizedSize !== undefined && <div className={css.sizeBadge} data-oa-size-badge=''>
      {`${String(Math.round(resizedSize.w))} × ${String(Math.round(resizedSize.h))}`}
    </div>}
    {!isMaximized && faceTier === undefined && EDGES.map(edge => (
      <div key={edge} className={css.resize} data-edge={edge} onPointerDown={onResizePointerDown(edge)} />
    ))}
  </div>
}
