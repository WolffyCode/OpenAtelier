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
import { BAR_ATTRIBUTE, BAR_BUTTON_SLOT, BAR_CANVAS_SLOT, type BarEdge } from '../contract.ts'
import { BAR_EDGES, hasButtons, type BarLayout, type BarRow, type BarSegment, type BarSpot } from './bar-layout.ts'
import { BAR_BUTTON_MENU_TARGET, BAR_MENU_TARGET } from './bar-menus.ts'
import type { ShellLocaleKey } from './locales.ts'
import css from './Bars.module.css'

/** How far the pointer moves before a press on a button becomes a drag (S11 1.4). */
const DRAG_THRESHOLD_PX = 4
/** How near an edge of the window counts as over that edge's bar while dragging, past the bar itself. */
const EDGE_REACH_PX = 24
/** The top row's height; the side bars start under it. */
const TOP_ROW_PX = 40
/** A side bar's width. */
const SIDE_BAR_PX = 44
/** The bottom bar's height. */
const BOTTOM_BAR_PX = 36

/** Attribute on the element wrapping one bar button, valued with its registration id. */
const UNIT_ATTRIBUTE = 'data-oa-bar-unit'

/** What the bars do outside drawing. */
export interface BarActions {
  /** Put the dragged button at a spot. */
  readonly place: (id: string, spot: BarSpot) => void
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
 */
function unitBox(unit: Element): DOMRect {
  const laidOut = (element: Element): Element[] => {
    if (getComputedStyle(element).display !== 'contents') return [element]
    return [...element.children].flatMap(laidOut)
  }
  const boxes = [...unit.children].flatMap(laidOut).map(element => element.getBoundingClientRect())
  if (boxes.length === 0) return unit.getBoundingClientRect()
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
  const read = (segment: BarSegment) => [...bar?.querySelectorAll(`[data-segment="${segment}"] > [${UNIT_ATTRIBUTE}]`) ?? []]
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
  const segment = bar?.querySelector(`[data-segment="${spot.segment}"]`)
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

/** The buttons at the two ends of one bar. */
function Segments({ edge, row, before, dragged, onUnitPointerDown, menus, renderSlot }: {
  readonly edge: BarEdge
  readonly row: BarRow
  readonly before?: ReactNode
  readonly dragged: string | undefined
  readonly onUnitPointerDown: (id: string) => (event: ReactPointerEvent<HTMLSpanElement>) => void
  readonly menus: ContextMenuBindings
} & PropsRenderSlots<typeof BAR_BUTTON_SLOT>) {
  const button = (id: string) => <span
    key={id}
    className={css.unit}
    {...{ [UNIT_ATTRIBUTE]: id }}
    data-oa-lifted={dragged === id || undefined}
    onPointerDown={onUnitPointerDown(id)}
    {...menuTrigger(menus, { kind: BAR_BUTTON_MENU_TARGET, value: { id } })}
  >
    {renderSlot(BAR_BUTTON_SLOT, { edge }, { only: id })}
  </span>
  return <>
    <span className={css.segment} data-segment='start'>{before}{row.start.map(button)}</span>
    <span className={`${css.segment} ${css.end}`} data-segment='end'>{row.end.map(button)}</span>
  </>
}

/**
 * The top row, the bars with buttons on them and, while a button is dragged, where it can go.
 * @param props - the buttons as drawn, what a drag does, the menu bindings, the copy and the slot renderer.
 * @returns the bars.
 */
export function Bars({ layout, actions, menus, t, renderSlot }: {
  readonly layout: BarLayout
  readonly actions: BarActions
  readonly menus: ContextMenuBindings
  readonly t: Translate<ShellLocaleKey>
} & PropsRenderSlots<typeof BAR_CANVAS_SLOT | typeof BAR_BUTTON_SLOT>) {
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
    if (event.button !== 0 || event.pointerType === 'touch') return
    const glyph = event.currentTarget.querySelector('svg')?.cloneNode(true) as Element | undefined
    const from = { x: event.clientX, y: event.clientY }
    setDrag({ id, pointerId: event.pointerId, from, isMoving: false, at: from, glyph, spot: undefined })
  }, [])
  const dragged = isDragging ? drag.id : undefined
  const canvasFirst = <>
    {renderSlot(BAR_CANVAS_SLOT, {})}
    {layout.top.start.length > 0 && <span className={css.divider} aria-hidden='true' />}
  </>
  const drawn = BAR_EDGES.filter(edge => edge === 'top' || hasButtons(layout[edge]))
  const segments = (edge: BarEdge) => <Segments
    edge={edge}
    row={layout[edge]}
    {...edge === 'top' ? { before: canvasFirst } : {}}
    dragged={dragged}
    onUnitPointerDown={onUnitPointerDown}
    menus={menus}
    renderSlot={renderSlot}
  />
  return <>
    {drawn.map(edge => <div
      key={edge}
      className={edge === 'top' ? css.topRow : css.bar}
      {...{ [BAR_ATTRIBUTE]: edge }}
      data-oa-drop-target={isDragging && drag.spot?.edge === edge ? '' : undefined}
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
