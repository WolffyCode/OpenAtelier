/**
 * The four bars (S11 一) and moving a button between them by dragging it (S11 1.4 第 1 条): past 4 pixels the button
 * lifts and follows the pointer, a faint copy stays where it was, the bars with buttons show where it would go in,
 * the empty edges show a dashed frame, and letting go puts it there; Esc puts it back. A right click opens the
 * button's or the bar's menu. The canvas button is fixed: it neither drags nor has these menus.
 * @module
 */
import {
  useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode,
} from 'react'
import type { ContextMenuBindings, ContextMenuTarget, ContextMenuTriggerProps } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { PropsRenderSlots, Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import {
  BAR_ATTRIBUTE, BAR_BUTTON_IDS, BAR_BUTTON_SLOT, BAR_CANVAS_SLOT, towardCanvas,
  type BarEdge, type BarLayout, type BarRow, type BarSegment, type BarVisibility,
} from '../contract.ts'
import {
  BAR_EDGES, BOTTOM_BAR_PX, CENTRE_FIELD_NARROWEST_PX, CENTRE_FIELD_WIDEST_PX, PLAIN_BUTTON_PX, SIDE_BAR_PX, TOP_ROW_PX,
  canStandInCentre, hasButtons, type BarSpot,
} from './bar-layout.ts'
import { BAR_BUTTON_MENU_TARGET, BAR_MENU_TARGET, OVERFLOW_ATTRIBUTE } from './bar-menus.ts'
import { foldedButtons } from './bar-overflow.ts'
import { offlineReasonOf, type HostReach } from './bar-offline.ts'
import type { ShellLocaleKey } from './locales.ts'
import css from './Bars.module.css'

/** How far the pointer moves before a press on a button becomes a drag (S11 1.4). */
const DRAG_THRESHOLD_PX = 4
/** How near an edge of the window counts as over that edge's bar while dragging, past the bar itself. */
const EDGE_REACH_PX = 24

/** Attribute on the element wrapping one bar button, valued with its registration id. */
export const UNIT_ATTRIBUTE = 'data-oa-bar-unit'
/** Attribute on the divider after the canvas button. */
const DIVIDER_ATTRIBUTE = 'data-oa-bar-divider'
/** Attribute on the canvas button's placeholder, drawn until the canvas plugin draws its button. */
const CANVAS_PLACEHOLDER_ATTRIBUTE = 'data-oa-canvas-placeholder'
/** Attribute on the two ends of a bar, valued `start` or `end`. */
const SEGMENT_ATTRIBUTE = 'data-segment'
/** The empty stretch the top row always keeps for dragging the window, however narrow it gets (S11 1.9, S15). */
const DRAG_ROOM_PX = 120
/** The divider after the canvas button: 1 wide with 6 on either side (Bars.module.css .divider). */
const DIVIDER_PX = 13
/** The space between two buttons on a top or bottom bar, and on a side bar (Bars.module.css .segment). */
const CROSS_GAP_PX = 2
const SIDE_GAP_PX = 4

/** What the bars do outside drawing. */
export interface BarActions {
  /** Put the dragged button at a spot. */
  readonly place: (id: string, spot: BarSpot) => void
  /**
   * Open the menu of a bar's folded buttons.
   * @param edge - the bar.
   * @param ids - its folded buttons, in folding order.
   * @param anchor - its 「⋯」.
   */
  readonly openOverflow: (edge: BarEdge, ids: readonly string[], anchor: HTMLElement) => void
}

/**
 * A menu trigger on an element that is not a focus stop of its own: a button's wrapper, whose button already is one,
 * and a bar's empty space. Shift+F10 and the ContextMenu key on a focused button still reach the button's menu.
 */
function menuTrigger(menus: ContextMenuBindings, target: ContextMenuTarget): Omit<ContextMenuTriggerProps, 'tabIndex'> {
  const { onContextMenu, onKeyDown } = menus.getTriggerProps(target)
  return { onContextMenu, onKeyDown }
}

/** A drag under way: which button, from where, and where it would go now. */
interface Drag {
  readonly id: string
  readonly pointerId: number
  readonly from: { readonly x: number; readonly y: number }
  readonly isMoving: boolean
  readonly at: { readonly x: number; readonly y: number }
  /** A copy of the button's icon, drawn in the lifted button. */
  readonly glyph: Element | undefined
  readonly spot: BarSpot | undefined
}

/**
 * The edge the pointer is over while dragging: on or near its bar, whether the bar is drawn yet or not.
 * @param point - the pointer in window pixels.
 * @param size - the window.
 * @returns the edge, or undefined over the canvas.
 */
export function edgeAt(
  point: { readonly x: number; readonly y: number }, size: { readonly width: number; readonly height: number },
): BarEdge | undefined {
  // How far the pointer is inside each bar's band: the top row and the bottom bar span the width, the side bars run
  // between them, so on a bar it is that bar's. Only off every bar does the reach count, and there the nearest bar wins:
  // the top of the right bar is within the top row's reach too, and a button dragged back there stays on its bar.
  const pastBand: Record<BarEdge, number> = {
    top: point.y - TOP_ROW_PX,
    bottom: size.height - BOTTOM_BAR_PX - point.y,
    left: point.x - SIDE_BAR_PX,
    right: size.width - SIDE_BAR_PX - point.x,
  }
  const isOnTopRow = pastBand.top <= 0
  if (isOnTopRow) return 'top'
  const isOnBottomBar = pastBand.bottom <= 0
  if (isOnBottomBar) return 'bottom'
  const nearest = BAR_EDGES.reduce((best, edge) => (pastBand[edge] < pastBand[best] ? edge : best))
  return pastBand[nearest] <= EDGE_REACH_PX ? nearest : undefined
}

/** The ends of a bar, where any button can go. */
type BarEnd = Exclude<BarSegment, 'centre'>

/**
 * Where on an edge's bar the dragged button would go: the search over the top bar's centre field goes there; else
 * the end on the pointer's side of the window's middle, after the buttons there whose middles the pointer has passed.
 * @param dragged - the dragged button.
 * @param edge - the edge the pointer is over.
 * @param point - the pointer in window pixels.
 * @param size - the window.
 * @param middles - the middles, along the bar, of the other buttons at each end, in order.
 * @returns the spot.
 */
export function spotOnBar(
  dragged: string, edge: BarEdge, point: { readonly x: number; readonly y: number },
  size: { readonly width: number; readonly height: number }, middles: Readonly<Record<BarEnd, readonly number[]>>,
): BarSpot {
  const isCrossBar = edge === 'top' || edge === 'bottom'
  const along = isCrossBar ? point.x : point.y
  const length = isCrossBar ? size.width : size.height
  const isOverCentre = Math.abs(along - length / 2) <= CENTRE_FIELD_WIDEST_PX / 2
  if (isOverCentre && canStandInCentre(dragged, edge)) return { edge, segment: 'centre', index: 0 }
  const segment: BarEnd = along > length / 2 ? 'end' : 'start'
  const index = middles[segment].filter(middle => middle < along).length
  return { edge, segment, index }
}

/**
 * What a bar button is drawn as now: the first element of its unit with a box of its own (the wrapper and the slot
 * anchor are `display: contents`), or the 「⋯」 of the bar its layout puts it on while it is folded there.
 * @param id - its registration id.
 * @param layout - the bars of the canvas shown.
 * @returns the element; undefined while it is on no bar.
 */
export function drawnButtonAnchor(id: string, layout: BarLayout): HTMLElement | undefined {
  const unit = [...document.querySelectorAll(`[${BAR_ATTRIBUTE}] [${UNIT_ATTRIBUTE}]`)].find(each => each.getAttribute(UNIT_ATTRIBUTE) === id)
  if (unit !== undefined) {
    return [...unit.querySelectorAll<HTMLElement>('*')].find(element => getComputedStyle(element).display !== 'contents')
  }
  const isOn = (edge: BarEdge) => [...layout[edge].start, ...layout[edge].centre, ...layout[edge].end].includes(id)
  const edge = BAR_EDGES.find(isOn)
  if (edge === undefined) return undefined
  return document.querySelector<HTMLElement>(`[${BAR_ATTRIBUTE}="${edge}"] [${OVERFLOW_ATTRIBUTE}]`) ?? undefined
}

/**
 * Where a button is drawn. Its wrapper and the slot anchor inside it are `display: contents` and have no box of their
 * own, so the box is the one around what they hold.
 * @param unit - an element carrying {@link UNIT_ATTRIBUTE}.
 * @returns its button's box.
 */
export function unitBox(unit: Element): DOMRect {
  return boxAround([...unit.children]) ?? unit.getBoundingClientRect()
}

/** The box around elements as laid out, looking through the `display: contents` ones; undefined around nothing. */
function boxAround(elements: readonly Element[]): DOMRect | undefined {
  const laidOut = (element: Element): Element[] => {
    if (getComputedStyle(element).display !== 'contents') return [element]
    return [...element.children].flatMap(laidOut)
  }
  const boxes = elements.flatMap(laidOut).map(element => element.getBoundingClientRect())
  if (boxes.length === 0) return undefined
  const left = Math.min(...boxes.map(box => box.left))
  const top = Math.min(...boxes.map(box => box.top))
  const right = Math.max(...boxes.map(box => box.right))
  const bottom = Math.max(...boxes.map(box => box.bottom))
  return new DOMRect(left, top, right - left, bottom - top)
}

/** The middles of a bar's buttons other than the dragged one, read from the page. */
function middlesOn(edge: BarEdge, dragged: string): Record<BarEnd, number[]> {
  const bar = document.querySelector(`[${BAR_ATTRIBUTE}="${edge}"]`)
  const isCrossBar = edge === 'top' || edge === 'bottom'
  const read = (segment: BarEnd) => [...bar?.querySelectorAll(`[${SEGMENT_ATTRIBUTE}="${segment}"] > [${UNIT_ATTRIBUTE}]`) ?? []]
    .filter(unit => unit.getAttribute(UNIT_ATTRIBUTE) !== dragged)
    .map((unit) => {
      const box = unitBox(unit)
      return isCrossBar ? box.left + box.width / 2 : box.top + box.height / 2
    })
  return { start: read('start'), end: read('end') }
}

/** The insertion line before the button at `spot`, or after the last one, or at the centre's middle, in window pixels. */
function insertionAt(spot: BarSpot, dragged: string): { readonly x: number; readonly y: number } | undefined {
  if (spot.segment === 'centre') return { x: window.innerWidth / 2, y: TOP_ROW_PX / 2 }
  const bar = document.querySelector(`[${BAR_ATTRIBUTE}="${spot.edge}"]`)
  const segment = bar?.querySelector(`[${SEGMENT_ATTRIBUTE}="${spot.segment}"]`)
  if (!segment) return undefined
  const boxes = [...segment.querySelectorAll(`:scope > [${UNIT_ATTRIBUTE}]`)]
    .filter(unit => unit.getAttribute(UNIT_ATTRIBUTE) !== dragged)
    .map(unitBox)
  const isCrossBar = spot.edge === 'top' || spot.edge === 'bottom'
  const segmentBox = segment.getBoundingClientRect()
  // In the gap before the button it goes in front of, else after the last one, else at the start of an empty end.
  const before = boxes[spot.index]
  const after = boxes[spot.index - 1]
  if (isCrossBar) {
    const middle = segmentBox.top + segmentBox.height / 2
    if (before) return { x: before.left - 1, y: middle }
    if (after) return { x: after.right + 1, y: middle }
    return { x: segmentBox.left, y: middle }
  }
  const centre = segmentBox.left + segmentBox.width / 2
  if (before) return { x: centre, y: before.top - 2 }
  if (after) return { x: centre, y: after.bottom + 2 }
  return { x: centre, y: segmentBox.top }
}

/** Where a bar's buttons may go: how long a stretch, from which window coordinate along the bar. */
interface BarRoom {
  readonly length: number
  readonly from: number
}

/**
 * The stretch a bar's buttons may take: its inside, less the canvas button on the top row; undefined for a bar not
 * laid out yet, which has nothing to measure.
 */
function roomOn(edge: BarEdge, bar: Element): BarRoom | undefined {
  const style = getComputedStyle(bar)
  const box = bar.getBoundingClientRect()
  const isCrossBar = edge === 'top' || edge === 'bottom'
  const [before, after] = isCrossBar ? [style.paddingLeft, style.paddingRight] : [style.paddingTop, style.paddingBottom]
  const inside = (isCrossBar ? bar.clientWidth : bar.clientHeight) - Number.parseFloat(before) - Number.parseFloat(after)
  if (!(inside > 0)) return undefined
  const from = (isCrossBar ? box.left : box.top) + Number.parseFloat(before)
  if (edge !== 'top') return { length: inside, from }
  const canvasLength = canvasPartsBox(bar)?.width ?? 0
  return { length: inside - canvasLength, from: from + canvasLength }
}

/** The box of what stands before the top row's buttons: the canvas button or its placeholder; undefined around none. */
function canvasPartsBox(topRow: Element): DOMRect | undefined {
  const start = topRow.querySelector(`[${SEGMENT_ATTRIBUTE}="start"]`)
  const canvasParts = [...start?.children ?? []]
    .filter(part => !part.hasAttribute(UNIT_ATTRIBUTE) && !part.hasAttribute(DIVIDER_ATTRIBUTE))
  return boxAround(canvasParts)
}

/**
 * @param frame - where the bars are drawn.
 * @returns the width of the canvas button as the canvas plugin draws it; undefined while its placeholder or nothing
 *   stands there.
 */
export function drawnCanvasButtonWidth(frame: ParentNode): number | undefined {
  const topRow = frame.querySelector(`[${BAR_ATTRIBUTE}="top"]`)
  if (topRow === null || topRow.querySelector(`[${CANVAS_PLACEHOLDER_ATTRIBUTE}]`) !== null) return undefined
  return canvasPartsBox(topRow)?.width
}

/**
 * Hear the bars' buttons drawn at another size: a canvas renamed, a button that draws wider. Each end of a bar is as
 * long as what it holds, so its size changes with any of them.
 * @param frame - where the bars are drawn.
 * @param onResize - called once the ends are seen first, and on every change after.
 * @returns the disposer.
 */
export function watchBarSizes(frame: ParentNode, onResize: () => void): () => void {
  const observer = new ResizeObserver(onResize)
  for (const segment of frame.querySelectorAll(`[${SEGMENT_ATTRIBUTE}]`)) observer.observe(segment)
  return () => { observer.disconnect() }
}

/** Each bar's folded buttons, in folding order, a bar with none left out; and the top bar's centre field width. */
interface Folded {
  readonly ids: Readonly<Partial<Record<BarEdge, readonly string[]>>>
  readonly centreWidth: number | undefined
}

/**
 * @param left - one folding.
 * @param right - another.
 * @returns whether they fold the same buttons and draw the centre as wide, so measuring again does not draw again.
 */
function isSameFolding(left: Folded, right: Folded): boolean {
  const isSameIds = BAR_EDGES.every(edge => (left.ids[edge] ?? []).join(' ') === (right.ids[edge] ?? []).join(' '))
  return isSameIds && left.centreWidth === right.centreWidth
}

/**
 * Which buttons each bar folds into its 「⋯」 (S11 1.9): measured when the layout changes, the window resizes, or a bar
 * or a run of its buttons changes size (a button's label, the room full screen gives), not on every drawing: each
 * measure lays the page out at once (审查 3.1). A folded button is not drawn, so its length is the one it had when it
 * last was.
 */
function useFolding(layout: BarLayout): Folded {
  const lengths = useRef(new Map<string, number>())
  const [windowSize, setWindowSize] = useState(() => `${String(window.innerWidth)}×${String(window.innerHeight)}`)
  const [resized, setResized] = useState(0)
  const [folded, setFolded] = useState<Folded>({ ids: {}, centreWidth: CENTRE_FIELD_WIDEST_PX })
  useEffect(() => {
    const resize = () => { setWindowSize(`${String(window.innerWidth)}×${String(window.innerHeight)}`) }
    window.addEventListener('resize', resize)
    return () => { window.removeEventListener('resize', resize) }
  }, [])
  // The bars and their runs drawn for this layout; folding draws them anew, and they are watched again.
  useEffect(() => {
    const observer = new ResizeObserver(() => { setResized(count => count + 1) })
    for (const element of document.querySelectorAll(`[${BAR_ATTRIBUTE}], [${SEGMENT_ATTRIBUTE}]`)) observer.observe(element)
    return () => { observer.disconnect() }
  }, [layout, folded])
  useLayoutEffect(() => {
    const next: Partial<Record<BarEdge, readonly string[]>> = {}
    let centreWidth: number | undefined
    for (const edge of BAR_EDGES) {
      const row = layout[edge]
      const bar = document.querySelector(`[${BAR_ATTRIBUTE}="${edge}"]`)
      if (!hasButtons(row) || bar === null) continue
      const isCrossBar = edge === 'top' || edge === 'bottom'
      for (const unit of bar.querySelectorAll(`[${UNIT_ATTRIBUTE}]`)) {
        const box = unitBox(unit)
        lengths.current.set(`${edge} ${unit.getAttribute(UNIT_ATTRIBUTE) ?? ''}`, isCrossBar ? box.width : box.height)
      }
      const room = roomOn(edge, bar)
      if (room === undefined) continue
      const edgeLengths = new Map([...row.start, ...row.end].map(id => [id, lengths.current.get(`${edge} ${id}`) ?? PLAIN_BUTTON_PX]))
      const isTop = edge === 'top'
      const folding = foldedButtons({
        row, lengths: edgeLengths, room: room.length, kept: isTop ? DRAG_ROOM_PX : 0, gap: isCrossBar ? CROSS_GAP_PX : SIDE_GAP_PX,
        startLead: isTop ? DIVIDER_PX : 0,
        ...isTop
          ? { centre: { middle: window.innerWidth / 2 - room.from, widest: CENTRE_FIELD_WIDEST_PX, narrowest: CENTRE_FIELD_NARROWEST_PX } }
          : {},
      })
      if (folding.folded.length > 0) next[edge] = folding.folded
      if (isTop) centreWidth = folding.centreWidth
    }
    const measured = { ids: next, centreWidth }
    setFolded(previous => isSameFolding(previous, measured) ? previous : measured)
  }, [layout, windowSize, resized])
  return folded
}

/** A bar's 「⋯」: it opens the menu of the buttons folded into it; its tip faces the canvas like the buttons'. */
function OverflowButton({ edge, ids, actions, t }: {
  readonly edge: BarEdge
  readonly ids: readonly string[]
  readonly actions: BarActions
  readonly t: Translate<ShellLocaleKey>
}) {
  return <Tooltip label={t('bar.overflow')} side={towardCanvas(edge)}>
    <button
      type='button'
      className={css.overflow}
      {...{ [OVERFLOW_ATTRIBUTE]: '' }}
      aria-label={t('bar.overflow')}
      aria-haspopup='menu'
      onClick={(event) => { actions.openOverflow(edge, ids, event.currentTarget) }}
    >
      <Icon name='general/moreHorizontal' />
    </button>
  </Tooltip>
}

/**
 * Where the 「⋯」 goes in the end of a bar: last, but before the zoom when the zoom is still the last button there, so
 * the ratio keeps the corner (图 23).
 */
function withOverflow(end: readonly string[], overflow: ReactNode): ReactNode[] {
  const isZoomLast = end.at(-1) === BAR_BUTTON_IDS.zoom
  if (!isZoomLast) return [...end, overflow]
  return [...end.slice(0, -1), overflow, BAR_BUTTON_IDS.zoom]
}

/**
 * A button that needs the backend while the window is not connected to it (S16 一): greyed, deaf to clicks and keys,
 * its tip saying why. The button itself is inert, so its own tip and press never fire; the wrapper takes the pointer.
 */
function OfflineButton({ edge, reason, children }: { readonly edge: BarEdge; readonly reason: string; readonly children: ReactNode }) {
  return <Tooltip label={reason} side={towardCanvas(edge)}>
    <span className={css.offline} data-oa-offline='' aria-disabled='true'>
      <span className={css.offlineInside} inert>{children}</span>
    </span>
  </Tooltip>
}

/**
 * The canvas button while no canvas is read yet (S16 二, 图 06): a graphite square with the default canvas icon and a
 * breathing grey bar, not pressable; the waiting page already says what is going on.
 */
function CanvasButtonPlaceholder() {
  return <span className={css.canvasPlaceholder} {...{ [CANVAS_PLACEHOLDER_ATTRIBUTE]: '' }} aria-hidden='true'>
    <span className={css.canvasPlaceholderSquare}><Icon name='canvas-default' size={13} /></span>
    <i className={css.canvasPlaceholderBar} />
  </span>
}

/** The buttons at the two ends of one bar, without the folded ones, and its 「⋯」 when it folds any. */
function Segments({ edge, row, before, overflow, centreWidth, dragged, offlineReason, onUnitPointerDown, menus, renderSlot }: {
  readonly edge: BarEdge
  readonly row: BarRow
  readonly before?: ReactNode
  readonly overflow: ReactNode
  /** How wide the top bar's centre field is drawn. */
  readonly centreWidth: number | undefined
  readonly dragged: string | undefined
  /** Why a button cannot be used now; undefined while it can. */
  readonly offlineReason: (id: string) => string | undefined
  readonly onUnitPointerDown: (id: string) => (event: ReactPointerEvent<HTMLSpanElement>) => void
  readonly menus: ContextMenuBindings
} & PropsRenderSlots<typeof BAR_BUTTON_SLOT>) {
  const button = (segment: BarSegment) => (id: string) => {
    const drawing = renderSlot(BAR_BUTTON_SLOT, { edge, segment }, { only: id })
    const reason = offlineReason(id)
    return <span
      key={id}
      className={css.unit}
      {...{ [UNIT_ATTRIBUTE]: id }}
      data-oa-lifted={dragged === id || undefined}
      onPointerDown={onUnitPointerDown(id)}
      {...menuTrigger(menus, { kind: BAR_BUTTON_MENU_TARGET, value: { id } })}
    >
      {reason === undefined ? drawing : <OfflineButton edge={edge} reason={reason}>{drawing}</OfflineButton>}
    </span>
  }
  const end = overflow === undefined ? row.end : withOverflow(row.end, overflow)
  // The centre is laid out at the window's middle, out of the ends' flow (Bars.module.css .centre).
  const centreStyle = { '--oa-bar-centre-width': `${String(centreWidth ?? 0)}px` } as CSSProperties
  return <>
    <span className={css.segment} {...{ [SEGMENT_ATTRIBUTE]: 'start' }}>{before}{row.start.map(button('start'))}</span>
    {row.centre.length > 0 && <span className={css.centre} {...{ [SEGMENT_ATTRIBUTE]: 'centre' }} style={centreStyle}>
      {row.centre.map(button('centre'))}
    </span>}
    <span className={`${css.segment} ${css.end}`} {...{ [SEGMENT_ATTRIBUTE]: 'end' }}>
      {end.map(part => typeof part === 'string' ? button('end')(part) : part)}
    </span>
  </>
}

/**
 * The top row, the bars with buttons on them and, while a button is dragged, where it can go. While the bars are
 * hidden, only the window buttons and the canvas button show: the rest is laid out where it would be and not drawn,
 * so the bell's line still rolls out from where the bell is (S11 1.4 第 8 条). Set aside while a card fills the window
 * (卡片实现规格 7), the canvas button goes too and the top row moves the window no more: the card's own top does.
 * @param props - the buttons as placed, whether the bars are hidden or set aside, what a drag does, the menu bindings,
 *   the copy and the slot renderer.
 * @returns the bars.
 */
export function Bars({ placed: layout, visibility, isAside, reach, isCanvasButtonDrawn, actions, menus, t, renderSlot }: {
  readonly placed: BarLayout
  readonly visibility: BarVisibility
  /** Whether something fills the window, with every bar set aside (`ctx.barsAside`). */
  readonly isAside: boolean
  /** How the window reaches the backend. */
  readonly reach: HostReach
  /** Whether a plugin draws the canvas button. */
  readonly isCanvasButtonDrawn: boolean
  readonly actions: BarActions
  readonly menus: ContextMenuBindings
  readonly t: Translate<ShellLocaleKey>
} & PropsRenderSlots<typeof BAR_CANVAS_SLOT | typeof BAR_BUTTON_SLOT>) {
  const folded = useFolding(layout)
  const [drag, setDrag] = useState<Drag>()
  const dragRef = useRef<Drag | undefined>(undefined)
  dragRef.current = drag
  const isDragging = drag?.isMoving === true
  // One set of window listeners per press, not per pointer move.
  const pressKey = drag === undefined ? undefined : `${drag.id}:${String(drag.pointerId)}`

  useEffect(() => {
    if (pressKey === undefined) return
    const size = () => ({ width: window.innerWidth, height: window.innerHeight })
    // The other buttons do not move while one is dragged: each bar's middles are read once in a press, when the pointer
    // first comes to it, not at every move (审查 3.1).
    const middles = new Map<BarEdge, Record<BarEnd, number[]>>()
    const middlesFor = (edge: BarEdge, dragged: string) => {
      const known = middles.get(edge)
      if (known !== undefined) return known
      const read = middlesOn(edge, dragged)
      middles.set(edge, read)
      return read
    }
    const move = (event: PointerEvent) => {
      const current = dragRef.current
      if (current === undefined || event.pointerId !== current.pointerId) return
      const at = { x: event.clientX, y: event.clientY }
      const isMoving = current.isMoving || Math.hypot(at.x - current.from.x, at.y - current.from.y) > DRAG_THRESHOLD_PX
      if (!isMoving) return
      const edge = edgeAt(at, size())
      const spot = edge === undefined ? undefined : spotOnBar(current.id, edge, at, size(), middlesFor(edge, current.id))
      setDrag({ ...current, isMoving, at, spot })
    }
    const end = (event: PointerEvent) => {
      const current = dragRef.current
      if (current === undefined || event.pointerId !== current.pointerId) return
      setDrag(undefined)
      if (!current.isMoving) return
      // The press was a drag, not a click on the button. The click, when there is one, comes in the same task as the
      // release; a release outside the window has none, and the next real click must not be eaten.
      window.addEventListener('click', swallow, { capture: true, once: true })
      setTimeout(() => { window.removeEventListener('click', swallow, { capture: true }) }, 0)
      if (current.spot !== undefined) actions.place(current.id, current.spot)
    }
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || dragRef.current?.isMoving !== true) return
      event.preventDefault()
      event.stopPropagation()
      setDrag(undefined)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    window.addEventListener('keydown', cancel, true)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      window.removeEventListener('keydown', cancel, true)
    }
  }, [actions, pressKey])

  const onUnitPointerDown = useCallback((id: string) => (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (event.button !== 0 || event.pointerType === 'touch') return
    const glyph = event.currentTarget.querySelector('svg')?.cloneNode(true) as Element | undefined
    const from = { x: event.clientX, y: event.clientY }
    setDrag({ id, pointerId: event.pointerId, from, isMoving: false, at: from, glyph, spot: undefined })
  }, [])
  const dragged = isDragging ? drag.id : undefined
  const offlineReason = useCallback((id: string) => offlineReasonOf(id, reach, t), [reach, t])
  // The canvas plugin draws its button once the backend is there; until then a placeholder holds its place.
  const isWaitingForCanvas = !isCanvasButtonDrawn && reach !== 'connected'
  const canvasFirst = <>
    {isWaitingForCanvas ? <CanvasButtonPlaceholder /> : renderSlot(BAR_CANVAS_SLOT, {})}
    {layout.top.start.some(id => !(folded.ids.top ?? []).includes(id)) && <span
      className={css.divider}
      {...{ [DIVIDER_ATTRIBUTE]: '' }}
      aria-hidden='true'
    />}
  </>
  const drawn = BAR_EDGES.filter(edge => edge === 'top' || hasButtons(layout[edge]))
  const shownRow = (edge: BarEdge): BarRow => {
    const isShown = (id: string) => !(folded.ids[edge] ?? []).includes(id)
    const row = layout[edge]
    return { start: row.start.filter(isShown), centre: row.centre.filter(isShown), end: row.end.filter(isShown) }
  }
  const overflowOn = (edge: BarEdge) => {
    const ids = folded.ids[edge]
    if (ids === undefined) return undefined
    return <OverflowButton key='overflow' edge={edge} ids={ids} actions={actions} t={t} />
  }
  const segments = (edge: BarEdge) => <Segments
    edge={edge}
    row={shownRow(edge)}
    {...edge === 'top' ? { before: canvasFirst } : {}}
    overflow={overflowOn(edge)}
    centreWidth={edge === 'top' ? folded.centreWidth : undefined}
    dragged={dragged}
    offlineReason={offlineReason}
    onUnitPointerDown={onUnitPointerDown}
    menus={menus}
    renderSlot={renderSlot}
  />
  return <>
    {/* The whole top row moves the window on the Mac desktop (S15 一): one band 40 high across the window, before the
        row in document order, so the row's buttons, which declare no drag of their own, still take their clicks. */}
    {!isAside && <div className={css.windowDrag} data-window-drag='' aria-hidden='true' />}
    {drawn.map(edge => <div
      key={edge}
      className={edge === 'top' ? css.topRow : `${css.bar} ${css[edge]}`}
      {...{ [BAR_ATTRIBUTE]: edge }}
      data-window-drag-controls={edge === 'top' ? '' : undefined}
      data-oa-drop-target={isDragging && drag.spot?.edge === edge ? '' : undefined}
      data-oa-hidden={visibility.isHidden || isAside || undefined}
      data-oa-aside={isAside || undefined}
      {...menuTrigger(menus, { kind: BAR_MENU_TARGET, value: { edge } })}
    >
      {segments(edge)}
    </div>)}
    {isDragging && <DragLayer drag={drag} layout={layout} t={t} />}
  </>
}

/** What shows while a button is dragged: the frames on empty edges, the insertion line and the lifted button. */
function DragLayer({ drag, layout, t }: { readonly drag: Drag; readonly layout: BarLayout; readonly t: Translate<ShellLocaleKey> }) {
  const empty = BAR_EDGES.filter(edge => edge !== 'top' && !hasButtons(layout[edge]))
  const target = drag.spot
  const isOnEmptyEdge = target !== undefined && empty.includes(target.edge)
  const line = target === undefined || isOnEmptyEdge ? undefined : insertionAt(target, drag.id)
  return <div className={css.dragLayer} aria-hidden='true'>
    {empty.map(edge => <span key={edge} className={css.dropFrame} data-oa-drop-frame={edge} data-on={target?.edge === edge || undefined}>
      <span>{t('bar.dropOn', { edge: t(`bar.edge.${edge}`) })}</span>
    </span>)}
    {line !== undefined && <span
      className={css.insertion}
      data-oa-insertion=''
      data-edge={target?.edge === 'top' || target?.edge === 'bottom' ? 'cross' : 'side'}
      style={{ left: line.x, top: line.y }}
    />}
    <LiftedButton glyph={drag.glyph} at={drag.at} />
  </div>
}

/** The dragged button following the pointer, showing a copy of its icon. */
function LiftedButton({ glyph, at }: { readonly glyph: Element | undefined; readonly at: { readonly x: number; readonly y: number } }) {
  const box = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const element = box.current
    if (element === null || glyph === undefined) return
    element.replaceChildren(glyph)
  }, [glyph])
  return <span ref={box} className={css.lifted} style={{ left: at.x, top: at.y }} />
}

/** Stop the click that ends a drag from pressing the button it started on. */
function swallow(event: MouseEvent): void {
  event.preventDefault()
  event.stopPropagation()
}
