/** The gestures of the bar editor. A placement the user confirms goes to the source; nothing else does. @module */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { BarEdge, BarEditorSource, BarSegment } from '../contract.ts'
import { barButtonGroup, BUILT_IN_BUTTONS, type BarButtonGroup, type BarButtons } from './bar-buttons.ts'
import { spotOf, withButtonAt, withoutButton, type BarSpot, type RegisteredBarButtons } from './bar-layout.ts'

/**
 * Every icon of one group, those on a bar too.
 * @param group - the group.
 * @param buttons - the buttons and what they say of themselves.
 * @param nameOf - a button's name, which a user's plugins are listed by.
 * @returns the ids: of the software, its card kinds in grid order, then the built-in buttons and the rest.
 */
export function groupIds(group: BarButtonGroup, buttons: BarButtons, nameOf: (id: string) => string): readonly string[] {
  const ids = [...buttons.registered.keys()].filter(id => barButtonGroup(id, buttons) === group)
  if (group === 'user') return ids.toSorted((left, right) => nameOf(left).localeCompare(nameOf(right)))
  const gridOrder = (id: string) => buttons.descriptions.get(id)?.cardKind?.order
  const builtInOrder = new Map<string, number>(BUILT_IN_BUTTONS.map((id, index) => [id, index]))
  const kinds = ids.filter(id => gridOrder(id) !== undefined).toSorted((left, right) => (gridOrder(left) ?? 0) - (gridOrder(right) ?? 0))
  const others = ids.filter(id => gridOrder(id) === undefined)
    .toSorted((left, right) => (builtInOrder.get(left) ?? Infinity) - (builtInOrder.get(right) ?? Infinity))
  return [...kinds, ...others]
}

/** One of the eight places icons go: an end of a bar. */
export interface BarPlace {
  readonly edge: BarEdge
  readonly segment: BarSegment
}

/** Where an icon would go in: before a button drawn there, or last. */
export interface EditorSpot extends BarPlace {
  readonly before: string | undefined
}

/** What the user is doing. */
export type EditorGesture =
  | { readonly kind: 'idle' }
  | { readonly kind: 'picked'; readonly id: string }
  | { readonly kind: 'dragging'; readonly id: string; readonly pointer: number; readonly target: EditorSpot | undefined }

const IDLE: EditorGesture = { kind: 'idle' }

/** What the arrow keys go between: an icon under the picture, one on a bar, or a place. */
export type FocusCell =
  | { readonly type: 'tray' | 'placed'; readonly id: string }
  | { readonly type: 'place' } & BarPlace

/** A cell with its middle on the screen. */
export interface FocusBox {
  readonly cell: FocusCell
  readonly x: number
  readonly y: number
}

/** The arrow keys. */
export type Direction = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'

function sameCell(left: FocusCell, right: FocusCell): boolean {
  if (left.type === 'place') return right.type === 'place' && left.edge === right.edge && left.segment === right.segment
  return right.type === left.type && right.id === left.id
}

/** How far a cell is in a direction, one off to the side counting double; endless behind. */
function distance(origin: FocusBox, candidate: FocusBox, direction: Direction): number {
  const isHorizontal = direction === 'ArrowLeft' || direction === 'ArrowRight'
  const sign = direction === 'ArrowLeft' || direction === 'ArrowUp' ? -1 : 1
  const dx = candidate.x - origin.x
  const dy = candidate.y - origin.y
  const along = sign * (isHorizontal ? dx : dy)
  const across = isHorizontal ? dy : dx
  if (along <= 0) return Infinity
  return Math.hypot(along, across) + Math.abs(across)
}

/**
 * The cell an arrow key goes to.
 * @param from - the cell with the keyboard.
 * @param direction - the key.
 * @param boxes - every cell drawn.
 * @returns the nearest one that way; undefined with none there.
 */
export function cellToward(from: FocusCell, direction: Direction, boxes: readonly FocusBox[]): FocusBox | undefined {
  const origin = boxes.find(box => sameCell(box.cell, from))
  if (origin === undefined) return undefined
  const [nearest] = boxes.filter(box => distance(origin, box, direction) < Infinity)
    .toSorted((left, right) => distance(origin, left, direction) - distance(origin, right, direction))
  return nearest
}

/** Editing the bars of one source: picking an icon and a place, or dragging it there. It never presses a button. */
export class BarEditorModel {
  private readonly current = createSnapshotStore<EditorGesture>(IDLE)
  readonly gesture: HostObservable<EditorGesture> = this.current

  /**
   * @param source - whose bars are edited.
   * @param registered - the buttons there are.
   */
  constructor(private readonly source: BarEditorSource, private readonly registered: HostObservable<RegisteredBarButtons>) {}

  /**
   * End what the user was doing once the bars edited, or the buttons there are, change under it.
   * @returns stop following.
   */
  follow(): () => void {
    let { subject, layout } = this.source.getSnapshot()
    const releaseSource = this.source.subscribe(() => {
      const view = this.source.getSnapshot()
      if (view.subject === subject && view.layout === layout) return
      subject = view.subject
      layout = view.layout
      this.cancel()
    })
    const releaseButtons = this.registered.subscribe(this.cancel)
    return () => {
      releaseButtons()
      releaseSource()
      this.cancel()
    }
  }

  /** Put back what is picked or dragged. */
  cancel = (): void => { this.current.set(IDLE) }

  /**
   * Pick an icon to put somewhere, or put the picked one back.
   * @param id - the icon.
   */
  pick(id: string): void {
    const gesture = this.current.getSnapshot()
    if (gesture.kind === 'dragging' || !this.registered.getSnapshot().has(id)) return
    const isPicked = gesture.kind === 'picked' && gesture.id === id
    this.current.set(isPicked ? IDLE : { kind: 'picked', id })
  }

  /** @param spot - where the picked icon goes. */
  placePicked(spot: EditorSpot): void {
    const gesture = this.current.getSnapshot()
    if (gesture.kind === 'picked') this.commit(gesture.id, spot)
  }

  /** Take the picked icon off the bars. */
  removePicked(): void {
    const gesture = this.current.getSnapshot()
    if (gesture.kind === 'picked') this.commit(gesture.id, undefined)
  }

  /**
   * Take an icon off the bars.
   * @param id - the icon.
   */
  remove(id: string): void {
    if (this.current.getSnapshot().kind !== 'dragging') this.commit(id, undefined)
  }

  /**
   * Lift an icon.
   * @param id - the icon.
   * @param pointer - the pointer dragging it.
   */
  begin(id: string, pointer: number): void {
    if (this.current.getSnapshot().kind === 'dragging' || !this.registered.getSnapshot().has(id)) return
    this.current.set({ kind: 'dragging', id, pointer, target: undefined })
  }

  /**
   * The lifted icon is somewhere else now.
   * @param pointer - the pointer dragging it.
   * @param target - where it would go; undefined off every bar.
   */
  over(pointer: number, target: EditorSpot | undefined): void {
    const gesture = this.current.getSnapshot()
    if (gesture.kind !== 'dragging' || gesture.pointer !== pointer) return
    this.current.set({ ...gesture, target })
  }

  /**
   * Let the lifted icon go: into the place it is over, or off the bars.
   * @param pointer - the pointer dragging it.
   */
  drop(pointer: number): void {
    const gesture = this.current.getSnapshot()
    if (gesture.kind === 'dragging' && gesture.pointer === pointer) this.commit(gesture.id, gesture.target)
  }

  private commit(id: string, target: EditorSpot | undefined): void {
    const { layout } = this.source.getSnapshot()
    this.cancel()
    const origin = spotOf(layout, id)
    if (target === undefined) {
      if (origin !== undefined) this.source.setLayout(withoutButton(layout, id))
      return
    }
    // The buttons not drawn, a plugin's that is gone or one folded away, keep their places around the one put in.
    const others = layout[target.edge][target.segment].filter(other => other !== id)
    const before = target.before === undefined ? -1 : others.indexOf(target.before)
    const spot: BarSpot = { edge: target.edge, segment: target.segment, index: before === -1 ? others.length : before }
    const isThere = origin?.edge === spot.edge && origin.segment === spot.segment && origin.index === spot.index
    if (!isThere) this.source.setLayout(withButtonAt(layout, id, spot))
  }
}
