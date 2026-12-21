/**
 * Which rows of a tree are selected, and which one the keyboard is on. Rows are named by their keys, so a selection
 * outlasts listing again, ordering anew and rows out of sight.
 */
import type { EntryRow, TreeRow } from './tree-rows.ts'

/** A tree's selection. */
export interface TreeSelection {
  /** The selected rows' keys, in no particular order. */
  readonly picked: readonly string[]
  /** The row the keyboard is on; it need not be selected. */
  readonly focus?: string | undefined
  /** Where a range selected with Shift starts. */
  readonly anchor?: string | undefined
}

/** Nothing selected, and the keyboard nowhere yet. */
export const NO_SELECTION: TreeSelection = { picked: [] }

function entriesOf(rows: readonly TreeRow[]): EntryRow[] {
  return rows.filter(row => row.type === 'entry')
}

/**
 * Select one row alone.
 * @param key - the row.
 * @returns the selection.
 */
export function pickOnly(key: string): TreeSelection {
  return { picked: [key], focus: key, anchor: key }
}

/**
 * Add a row to the selection, or take it out.
 * @param selection - the selection.
 * @param key - the row.
 * @returns the selection after it.
 */
export function pickAlso(selection: TreeSelection, key: string): TreeSelection {
  const { picked } = selection
  const next = picked.includes(key) ? picked.filter(each => each !== key) : [...picked, key]
  return { picked: next, focus: key, anchor: key }
}

/**
 * Select everything from where the range starts to a row.
 * @param selection - the selection.
 * @param key - the row at the other end.
 * @param rows - the tree's rows.
 * @returns the range alone; just the row while there is nowhere to start from.
 */
export function pickThrough(selection: TreeSelection, key: string, rows: readonly TreeRow[]): TreeSelection {
  const start = selection.anchor ?? selection.focus
  const from = rows.findIndex(row => row.key === start)
  const to = rows.findIndex(row => row.key === key)
  if (start === undefined || from < 0 || to < 0) return pickOnly(key)
  const range = entriesOf(rows.slice(Math.min(from, to), Math.max(from, to) + 1))
  return { picked: range.map(row => row.key), focus: key, anchor: start }
}

/**
 * Select the whole level the keyboard is on; once it is, everything drawn.
 * @param selection - the selection.
 * @param rows - the tree's rows.
 * @returns the selection after it.
 */
export function pickAll(selection: TreeSelection, rows: readonly TreeRow[]): TreeSelection {
  const entries = entriesOf(rows)
  const level = entries.find(row => row.key === selection.focus)?.level
  const inLevel = entries.filter(row => row.level === level)
  const picked = new Set(selection.picked)
  const isLevelPicked = inLevel.every(row => picked.has(row.key))
  return { ...selection, picked: (isLevelPicked ? entries : inLevel).map(row => row.key) }
}

/**
 * Keep only the row the keyboard is on.
 * @param selection - the selection.
 * @returns the selection, or the same one when there is nothing to let go.
 */
export function pickFocusOnly(selection: TreeSelection): TreeSelection {
  const { focus, picked } = selection
  if (picked.length <= 1) return selection
  return focus === undefined ? NO_SELECTION : pickOnly(focus)
}

/**
 * The entries a command on a row is for: the whole selection when the row is in it, else the row alone. An entry under
 * another one of them is left out, as its directory stands for it.
 * @param selection - the selection.
 * @param key - the row the command was given on; without one, the selection.
 * @param rows - the tree's rows.
 * @returns the entries' rows from the top.
 */
export function commandRows(selection: TreeSelection, key: string | undefined, rows: readonly TreeRow[]): readonly EntryRow[] {
  const keys = new Set(key === undefined || selection.picked.includes(key) ? selection.picked : [key])
  const meant = entriesOf(rows).filter(row => keys.has(row.key))
  let above: string | undefined
  return meant.filter((row) => {
    // Rows come from the top, so a directory is met before anything in it.
    if (above !== undefined && row.key.startsWith(`${above}/`)) return false
    above = row.key
    return true
  })
}
