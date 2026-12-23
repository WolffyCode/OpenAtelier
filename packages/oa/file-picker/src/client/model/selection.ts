/**
 * Which items are selected, by path: the anchor is where a range begins, and the focus where the arrow keys go on from.
 * @module
 */

/** The selection. */
export interface Selection {
  readonly paths: ReadonlySet<string>
  readonly anchor?: string
  readonly focus?: string
}

/** What a press on an item does: select it alone, add or take it away, or select all from the anchor to it. */
export type PressGesture = 'only' | 'toggle' | 'range'

/** Nothing. */
export const NOTHING: Selection = { paths: new Set() }

/**
 * Select one item.
 * @param path - the item.
 * @returns the selection.
 */
export function only(path: string): Selection {
  return { paths: new Set([path]), anchor: path, focus: path }
}

/**
 * Select every item from one to another.
 * @param anchor - where the range begins; the focus itself when it is not listed.
 * @param focus - where it ends.
 * @param order - what may be in a range, as listed.
 * @returns the selection.
 */
export function range(anchor: string, focus: string, order: readonly string[]): Selection {
  const end = order.indexOf(focus)
  const start = order.includes(anchor) ? order.indexOf(anchor) : end
  return { paths: new Set(order.slice(Math.min(start, end), Math.max(start, end) + 1)), anchor, focus }
}

/**
 * Add an item, or take it away.
 * @param selection - the selection before.
 * @param path - the item.
 * @returns the selection after.
 */
export function toggled({ paths }: Selection, path: string): Selection {
  const after = new Set(paths)
  if (!after.delete(path)) after.add(path)
  return { paths: after, anchor: path, focus: path }
}

/**
 * Where an arrow key goes.
 * @param selection - the selection before.
 * @param step - how many items on, or back.
 * @param order - what can be selected, as listed.
 * @returns the item; without a focus the first or the last, and undefined when nothing is listed.
 */
export function stepFrom({ focus }: Selection, step: number, order: readonly string[]): string | undefined {
  const at = focus === undefined ? -1 : order.indexOf(focus)
  if (at < 0) return step > 0 ? order[0] : order.at(-1)
  return order[Math.max(0, Math.min(order.length - 1, at + step))]
}
