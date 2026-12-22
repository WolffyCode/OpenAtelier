/**
 * Which rows of a tree are selected, and which one the keyboard is on. Rows are named by their keys, so a selection
 * outlasts listing again, ordering anew and rows out of sight. The root's row is only ever selected alone, and is
 * nothing a command is for.
 */
import { rowAbove, type EntryRow, type TreeRow } from './tree-rows.ts'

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

/** The rows of entries, without the root's. */
function entriesOf(rows: readonly TreeRow[]): EntryRow[] {
  return rows.filter((row): row is EntryRow => row.type === 'entry' && row.isRoot !== true)
}

function rootKeyOf([first]: readonly TreeRow[]): string | undefined {
  return first?.type === 'entry' && first.isRoot === true ? first.key : undefined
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
 * @param key - the row; the root's is selected alone.
 * @param rows - the tree's rows.
 * @returns the selection after it.
 */
export function pickAlso(selection: TreeSelection, key: string, rows: readonly TreeRow[]): TreeSelection {
  const rootKey = rootKeyOf(rows)
  if (key === rootKey) return pickOnly(key)
  const picked = selection.picked.filter(each => each !== rootKey)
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
  const isAtRoot = selection.focus !== undefined && selection.focus === rootKeyOf(rows)
  const level = isAtRoot ? selection.focus : entries.find(row => row.key === selection.focus)?.level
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
 * another one of them is left out, as its directory stands for it. What is selected without a row, as in a closed
 * directory or among what is not shown, is never meant: nobody sees it.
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

/** Whether one of some entries is a directory that a key is in. */
function isInside(key: string, keys: ReadonlySet<string>): boolean {
  for (let slash = key.lastIndexOf('/'); slash > 0; slash = key.lastIndexOf('/', slash - 1)) if (keys.has(key.slice(0, slash))) return true
  return false
}

/**
 * Where the keyboard goes once entries are gone: to the next row beside the last of them, else to the one before, else to
 * the directory they were in. Among the results of a search it goes to the next entry that was found, else to the one
 * before, and never to a directory that is only on the way to them: the same key again would throw away all of it.
 * @param rows - the tree's rows while the entries are still there.
 * @param gone - the entries' keys.
 * @param found - the keys of what a search found, for a tree of its results.
 * @returns the row; undefined when there is none to go to.
 */
export function rowAfter(rows: readonly TreeRow[], gone: ReadonlySet<string>, found?: Pick<ReadonlySet<string>, 'has'>): EntryRow | undefined {
  const at = rows.findLastIndex(row => row.type === 'entry' && gone.has(row.key))
  const last = rows[at]
  if (last?.type !== 'entry') return undefined
  const isOnTheWay = (key: string): boolean => [...gone].some(each => each.startsWith(`${key}/`))
  const isNext = (row: TreeRow): row is EntryRow => {
    if (row.type !== 'entry' || gone.has(row.key) || isInside(row.key, gone)) return false
    if (found !== undefined) return found.has(row.key) && !isOnTheWay(row.key)
    // What was listed under a file that is gone gets a row beside it.
    return row.level === last.level || gone.has(row.level)
  }
  const beside = rows.slice(at + 1).find(isNext) ?? rows.slice(0, at).findLast(isNext)
  return beside ?? (found === undefined ? rowAbove(rows, at) : undefined)
}
