import { spotOf, withButtonAt, withoutButton, type BarEdge, type BarLayout, type BarSegment, type BarSpot } from '../bar-layout.ts'

/** What the user is doing. */
export type EditorGesture =
  | { readonly kind: 'idle' }
  | { readonly kind: 'picked'; readonly id: string }
  | { readonly kind: 'dragging'; readonly id: string; readonly pointer: number; readonly target: BarSpot | undefined }

const IDLE: EditorGesture = { kind: 'idle' }

/** What the arrow keys go between: an icon under the picture, one on a bar, or a place. */
export type FocusCell =
  | { readonly type: 'tray' | 'placed'; readonly id: string }
  | { readonly type: 'place'; readonly edge: BarEdge; readonly segment: BarSegment }

/** A cell with its middle on the screen. */
export interface FocusBox { readonly cell: FocusCell; readonly x: number; readonly y: number }

const directions = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const
export type Direction = typeof directions[number]
export const isDirection = (key: string): key is Direction => directions.some(direction => direction === key)

function isSameCell(left: FocusCell, right: FocusCell) {
  if (left.type === 'place') return right.type === 'place' && left.edge === right.edge && left.segment === right.segment
  return right.type === left.type && right.id === left.id
}

/** How far a cell is in a direction, one off to the side counting double. Endless behind. */
function distance(origin: FocusBox, candidate: FocusBox, direction: Direction) {
  const isHorizontal = direction === 'ArrowLeft' || direction === 'ArrowRight'
  const sign = direction === 'ArrowLeft' || direction === 'ArrowUp' ? -1 : 1
  const dx = candidate.x - origin.x
  const dy = candidate.y - origin.y
  const along = sign * (isHorizontal ? dx : dy)
  const across = isHorizontal ? dy : dx
  return along <= 0 ? Infinity : Math.hypot(along, across) + Math.abs(across)
}

/** @returns The nearest cell that an arrow key goes to, if there is one that way. */
export function cellToward<Box extends FocusBox>(from: FocusCell, direction: Direction, boxes: readonly Box[]): Box | undefined {
  const origin = boxes.find(box => isSameCell(box.cell, from))
  if (!origin) return
  return boxes.map(box => ({ box, far: distance(origin, box, direction) })).filter(({ far }) => far < Infinity)
    .toSorted((left, right) => left.far - right.far)[0]?.box
}

export interface EditedHost {
  layout(): BarLayout
  edit(change: (bars: BarLayout) => BarLayout): void
}

/** Picking an icon and a place for it, or dragging it there. It never presses a button. */
export class BarEditorModel {
  private readonly host: EditedHost
  private readonly listeners = new Set<() => void>()
  private gesture = IDLE

  constructor(host: EditedHost) { this.host = host }

  readonly getGesture = () => this.gesture
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  private set(gesture: EditorGesture) {
    if (gesture === this.gesture) return
    this.gesture = gesture
    for (const listener of this.listeners) listener()
  }

  /** Put back what is picked or dragged. */
  cancel() { this.set(IDLE) }

  /** Pick an icon to put somewhere, or put the picked one back. */
  pick(id: string) {
    const { gesture } = this
    if (gesture.kind === 'dragging') return
    const isPicked = gesture.kind === 'picked' && gesture.id === id
    this.set(isPicked ? IDLE : { kind: 'picked', id })
  }
  placePicked(spot: BarSpot) { if (this.gesture.kind === 'picked') this.commit(this.gesture.id, spot) }
  /** Take the picked icon off the bars. */
  removePicked() { if (this.gesture.kind === 'picked') this.commit(this.gesture.id, undefined) }
  /** Take an icon off the bars. */
  remove(id: string) { if (this.gesture.kind !== 'dragging') this.commit(id, undefined) }

  /** @param pointer - The one that lifts the icon. No other moves it or lets it go. */
  begin(id: string, pointer: number) {
    if (this.gesture.kind !== 'dragging') this.set({ kind: 'dragging', id, pointer, target: undefined })
  }
  /** @param target - Where the lifted icon would go. Nothing off every bar. */
  over(pointer: number, target: BarSpot | undefined) {
    const { gesture } = this
    if (gesture.kind === 'dragging' && gesture.pointer === pointer) this.set({ ...gesture, target })
  }
  /** Let the lifted icon go: into the place it is over, or off the bars. */
  drop(pointer: number) {
    const { gesture } = this
    if (gesture.kind === 'dragging' && gesture.pointer === pointer) this.commit(gesture.id, gesture.target)
  }

  private commit(id: string, target: BarSpot | undefined) {
    this.cancel()
    const origin = spotOf(this.host.layout(), id)
    if (!target) {
      if (origin) this.host.edit(bars => withoutButton(bars, id))
      return
    }
    const isThere = origin?.edge === target.edge && origin.segment === target.segment && origin.before === target.before
    if (!isThere) this.host.edit(bars => withButtonAt(bars, id, target))
  }
}
