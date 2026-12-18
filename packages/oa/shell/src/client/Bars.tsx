/**
 * The four bars (S11 一) and moving a button between them by dragging it (S11 1.4 第 1 条): past 4 pixels the button
 * lifts and follows the pointer, a faint copy stays where it was, the bars with buttons show where it would go in,
 * the empty edges show a dashed frame, and letting go puts it there; Esc puts it back. A right click opens the
 * button's or the bar's menu. The canvas button is fixed: it neither drags nor has these menus.
 * @module
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import type { ContextMenuBindings, ContextMenuTarget, ContextMenuTriggerProps } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { PropsRenderSlots, Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import {
  BAR_ATTRIBUTE, BAR_BUTTON_IDS, BAR_BUTTON_SLOT, BAR_CANVAS_SLOT, towardCanvas, type BarEdge, type BarVisibility,
} from '../contract.ts'
import {
  BAR_EDGES, BOTTOM_BAR_PX, PLAIN_BUTTON_PX, SIDE_BAR_PX, TOP_ROW_PX, hasButtons,
  type BarLayout, type BarRow, type BarSegment, type BarSpot,
} from './bar-layout.ts'
import { BAR_BUTTON_MENU_TARGET, BAR_MENU_TARGET, OVERFLOW_ATTRIBUTE } from './bar-menus.ts'
import { isOverBar, peekEdgeAt, shownLayout } from './bar-visibility.ts'
import { foldedButtons } from './bar-overflow.ts'
import { offlineReasonOf, type HostReach } from './bar-offline.ts'
import type { ShellLocaleKey } from './locales.ts'
import css from './Bars.module.css'

/** How far the pointer moves before a press on a button becomes a drag (S11 1.4). */
const DRAG_THRESHOLD_PX = 4
/** How near an edge of the window counts as over that edge's bar while dragging, past the bar itself. */
const EDGE_REACH_PX = 24

/** How long the pointer rests on a hidden bar's edge before the bar peeks out (S11 1.4 第 8 条). */
const PEEK_DELAY_MS = 300
/** How long after the pointer leaves a peeking bar it goes away again. */
const UNPEEK_DELAY_MS = 1000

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
  /** Let a hidden edge's bar peek out. */
  readonly peek: (edge: BarEdge) => void
  /** Put a peeking bar away. */
  readonly unpeek: (edge: BarEdge) => void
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
  if (point.y <= TOP_ROW_PX + EDGE_REACH_PX) return 'top'
  if (point.y >= size.height - BOTTOM_BAR_PX - EDGE_REACH_PX) return 'bottom'
  if (point.x <= SIDE_BAR_PX + EDGE_REACH_PX) return 'left'
  if (point.x >= size.width - SIDE_BAR_PX - EDGE_REACH_PX) return 'right'
  return undefined
}

/**
 * Where on an edge's bar the dragged button would go: the end on the pointer's side of the window's middle, after
 * the buttons there whose middles the pointer has passed.
 * @param edge - the edge the pointer is over.
 * @param point - the pointer in window pixels.
 * @param size - the window.
 * @param middles - the middles, along the bar, of the other buttons at each end, in order.
 * @returns the spot.
 */
export function spotOnBar(
  edge: BarEdge, point: { readonly x: number; readonly y: number }, size: { readonly width: number; readonly height: number },
  middles: Readonly<Record<BarSegment, readonly number[]>>,
): BarSpot {
  const isCrossBar = edge === 'top' || edge === 'bottom'
  const along = isCrossBar ? point.x : point.y
  const length = isCrossBar ? size.width : size.height
  const segment: BarSegment = along > length / 2 ? 'end' : 'start'
  const index = middles[segment].filter(middle => middle < along).length
  return { edge, segment, index }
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
function middlesOn(edge: BarEdge, dragged: string): Record<BarSegment, number[]> {
  const bar = document.querySelector(`[${BAR_ATTRIBUTE}="${edge}"]`)
  const isCrossBar = edge === 'top' || edge === 'bottom'
  const read = (segment: BarSegment) => [...bar?.querySelectorAll(`[${SEGMENT_ATTRIBUTE}="${segment}"] > [${UNIT_ATTRIBUTE}]`) ?? []]
    .filter(unit => unit.getAttribute(UNIT_ATTRIBUTE) !== dragged)
    .map((unit) => {
      const box = unitBox(unit)
      return isCrossBar ? box.left + box.width / 2 : box.top + box.height / 2
    })
  return { start: read('start'), end: read('end') }
}

/** The insertion line before the button at `spot`, or after the last one, in window pixels. */
function insertionAt(spot: BarSpot, dragged: string): { readonly x: number; readonly y: number } | undefined {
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

/**
 * The length a bar's buttons may take: its inside, less the canvas button and the stretch kept for dragging the window
 * on the top row; undefined for a bar not laid out yet, which has nothing to measure.
 */
function roomOn(edge: BarEdge, bar: Element): number | undefined {
  const style = getComputedStyle(bar)
  const isCrossBar = edge === 'top' || edge === 'bottom'
  const inside = isCrossBar
    ? bar.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight)
    : bar.clientHeight - Number.parseFloat(style.paddingTop) - Number.parseFloat(style.paddingBottom)
  if (!(inside > 0)) return undefined
  if (edge !== 'top') return inside
  const canvasLength = canvasPartsBox(bar)?.width ?? 0
  return inside - canvasLength - DRAG_ROOM_PX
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

/** Each bar's folded buttons, in folding order; a bar with none is left out. */
type Folded = Readonly<Partial<Record<BarEdge, readonly string[]>>>

/**
 * @param left - one folding.
 * @param right - another.
 * @returns whether they fold the same buttons, so measuring again does not draw again.
 */
function isSameFolding(left: Folded, right: Folded): boolean {
  return BAR_EDGES.every(edge => (left[edge] ?? []).join(' ') === (right[edge] ?? []).join(' '))
}

/**
 * Which buttons each bar folds into its 「⋯」 (S11 1.9): measured after every drawing and when the window resizes.
 * A folded button is not drawn, so its length is the one it had when it last was.
 */
function useFolding(layout: BarLayout): Folded {
  const lengths = useRef(new Map<string, number>())
  const [, setWindowSize] = useState(() => `${String(window.innerWidth)}×${String(window.innerHeight)}`)
  const [folded, setFolded] = useState<Folded>({})
  useEffect(() => {
    const resize = () => { setWindowSize(`${String(window.innerWidth)}×${String(window.innerHeight)}`) }
    window.addEventListener('resize', resize)
    return () => { window.removeEventListener('resize', resize) }
  }, [])
  useLayoutEffect(() => {
    const next: Partial<Record<BarEdge, readonly string[]>> = {}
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
      const ids = foldedButtons({
        row, lengths: edgeLengths, room, gap: isCrossBar ? CROSS_GAP_PX : SIDE_GAP_PX,
        startLead: edge === 'top' ? DIVIDER_PX : 0,
      })
      if (ids.length > 0) next[edge] = ids
    }
    setFolded(previous => isSameFolding(previous, next) ? previous : next)
  })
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
function Segments({ edge, row, before, overflow, dragged, offlineReason, onUnitPointerDown, menus, renderSlot }: {
  readonly edge: BarEdge
  readonly row: BarRow
  readonly before?: ReactNode
  readonly overflow: ReactNode
  readonly dragged: string | undefined
  /** Why a button cannot be used now; undefined while it can. */
  readonly offlineReason: (id: string) => string | undefined
  readonly onUnitPointerDown: (id: string) => (event: ReactPointerEvent<HTMLSpanElement>) => void
  readonly menus: ContextMenuBindings
} & PropsRenderSlots<typeof BAR_BUTTON_SLOT>) {
  const button = (id: string) => {
    const drawing = renderSlot(BAR_BUTTON_SLOT, { edge }, { only: id })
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
  return <>
    <span className={css.segment} {...{ [SEGMENT_ATTRIBUTE]: 'start' }}>{before}{row.start.map(button)}</span>
    <span className={`${css.segment} ${css.end}`} {...{ [SEGMENT_ATTRIBUTE]: 'end' }}>
      {end.map(part => typeof part === 'string' ? button(part) : part)}
    </span>
  </>
}

/**
 * While the bars are hidden, let the bar the pointer rests on peek out, and put it away a while after the pointer
 * leaves it (S11 1.4 第 8 条).
 */
function usePeeking(placed: BarLayout, visibility: BarVisibility, actions: BarActions): void {
  const { isHidden, peeking } = visibility
  useEffect(() => {
    if (!isHidden) return
    // The edge a timer is running for: the one the pointer rests on, or the peeking bar it has left.
    let timedEdge: BarEdge | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const stopTimer = () => {
      if (timer !== undefined) clearTimeout(timer)
      timer = undefined
      timedEdge = undefined
    }
    const startTimer = (edge: BarEdge, delay: number, run: () => void) => {
      stopTimer()
      timedEdge = edge
      timer = setTimeout(run, delay)
    }
    const move = (event: PointerEvent) => {
      const point = { x: event.clientX, y: event.clientY }
      const size = { width: window.innerWidth, height: window.innerHeight }
      if (peeking !== undefined) {
        if (isOverBar(peeking, point, size)) stopTimer()
        else if (timedEdge !== peeking) startTimer(peeking, UNPEEK_DELAY_MS, () => { actions.unpeek(peeking) })
        return
      }
      const edge = peekEdgeAt(point, size, placed)
      if (edge === timedEdge) return
      if (edge === undefined) stopTimer()
      else startTimer(edge, PEEK_DELAY_MS, () => { actions.peek(edge) })
    }
    window.addEventListener('pointermove', move)
    return () => {
      window.removeEventListener('pointermove', move)
      stopTimer()
    }
  }, [actions, isHidden, peeking, placed])
}

/**
 * The top row, the bars with buttons on them and, while a button is dragged, where it can go. While the bars are
 * hidden, only the window buttons and the canvas button show, and the bar the pointer rests on peeks out.
 * @param props - the buttons as placed, whether the bars are hidden, what a drag and a peek do, the menu bindings, the
 *   copy and the slot renderer.
 * @returns the bars.
 */
export function Bars({ placed, visibility, reach, isCanvasButtonDrawn, actions, menus, t, renderSlot }: {
  readonly placed: BarLayout
  readonly visibility: BarVisibility
  /** How the window reaches the backend. */
  readonly reach: HostReach
  /** Whether a plugin draws the canvas button. */
  readonly isCanvasButtonDrawn: boolean
  readonly actions: BarActions
  readonly menus: ContextMenuBindings
  readonly t: Translate<ShellLocaleKey>
} & PropsRenderSlots<typeof BAR_CANVAS_SLOT | typeof BAR_BUTTON_SLOT>) {
  usePeeking(placed, visibility, actions)
  const layout = shownLayout(placed, visibility)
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
    const move = (event: PointerEvent) => {
      const current = dragRef.current
      if (current === undefined || event.pointerId !== current.pointerId) return
      const at = { x: event.clientX, y: event.clientY }
      const isMoving = current.isMoving || Math.hypot(at.x - current.from.x, at.y - current.from.y) > DRAG_THRESHOLD_PX
      if (!isMoving) return
      const edge = edgeAt(at, size())
      const spot = edge === undefined ? undefined : spotOnBar(edge, at, size(), middlesOn(edge, current.id))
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
    // A peeking bar shows only its own buttons, so it has nowhere to drag them to.
    if (event.button !== 0 || event.pointerType === 'touch' || visibility.isHidden) return
    const glyph = event.currentTarget.querySelector('svg')?.cloneNode(true) as Element | undefined
    const from = { x: event.clientX, y: event.clientY }
    setDrag({ id, pointerId: event.pointerId, from, isMoving: false, at: from, glyph, spot: undefined })
  }, [visibility.isHidden])
  const dragged = isDragging ? drag.id : undefined
  const offlineReason = useCallback((id: string) => offlineReasonOf(id, reach, t), [reach, t])
  // The canvas plugin draws its button once the backend is there; until then a placeholder holds its place.
  const isWaitingForCanvas = !isCanvasButtonDrawn && reach !== 'connected'
  const canvasFirst = <>
    {isWaitingForCanvas ? <CanvasButtonPlaceholder /> : renderSlot(BAR_CANVAS_SLOT, {})}
    {layout.top.start.some(id => !(folded.top ?? []).includes(id)) && <span
      className={css.divider}
      {...{ [DIVIDER_ATTRIBUTE]: '' }}
      aria-hidden='true'
    />}
  </>
  const drawn = BAR_EDGES.filter(edge => edge === 'top' || hasButtons(layout[edge]))
  const shownRow = (edge: BarEdge): BarRow => {
    const hidden = folded[edge] ?? []
    const row = layout[edge]
    return { start: row.start.filter(id => !hidden.includes(id)), end: row.end.filter(id => !hidden.includes(id)) }
  }
  const overflowOn = (edge: BarEdge) => {
    const ids = folded[edge]
    if (ids === undefined) return undefined
    return <OverflowButton key='overflow' edge={edge} ids={ids} actions={actions} t={t} />
  }
  const segments = (edge: BarEdge) => <Segments
    edge={edge}
    row={shownRow(edge)}
    {...edge === 'top' ? { before: canvasFirst } : {}}
    overflow={overflowOn(edge)}
    dragged={dragged}
    offlineReason={offlineReason}
    onUnitPointerDown={onUnitPointerDown}
    menus={menus}
    renderSlot={renderSlot}
  />
  return <>
    {/* The whole top row moves the window on the Mac desktop (S15 一): one band 40 high across the window, before the
        row in document order, so the row's buttons, which declare no drag of their own, still take their clicks. */}
    <div className={css.windowDrag} data-window-drag='' aria-hidden='true' />
    {drawn.map(edge => <div
      key={edge}
      className={edge === 'top' ? css.topRow : `${css.bar} ${css[edge]}`}
      {...{ [BAR_ATTRIBUTE]: edge }}
      data-window-drag-controls={edge === 'top' ? '' : undefined}
      data-oa-drop-target={isDragging && drag.spot?.edge === edge ? '' : undefined}
      data-oa-peek={visibility.peeking === edge || undefined}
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
