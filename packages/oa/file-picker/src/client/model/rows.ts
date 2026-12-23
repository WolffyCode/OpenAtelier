/**
 * What the picker draws of the folders it has listed: the rows of the folder shown, with those of folders open in the list,
 * the columns, and what confirming would answer.
 * @module
 */
import type { PickDisabled } from '../../contract.ts'
import { inOrder, refusalOf, type PickerEntry, type PickerOrder, type PickRules, type Refusal } from './entries.ts'
import type { Folders, Listing } from './folders.ts'
import { hitIn, type NameHit } from './names.ts'
import { folderOf, nameOf } from './paths.ts'
import type { Selection } from './selection.ts'

/** One row, tile or line of a column. */
export interface PickerRow {
  readonly entry: PickerEntry
  /** Why it cannot be selected. */
  readonly refusal?: Refusal
  /** The application may not read it. */
  readonly isClosed: boolean
  /** The caller's word on why it cannot be picked. */
  readonly disabledReason?: string
  /** What of its name was searched for. */
  readonly hit?: NameHit
  /** How many open folders of the list it is in. */
  readonly depth: number
}

/** One column. */
export interface PickerColumn {
  readonly folder: string
  readonly listing: Listing
  readonly rows: readonly PickerRow[]
  /** The item the next column shows; none in the last ones, where the selection is. */
  readonly leadsTo?: string
}

/** Why nothing can be confirmed. */
export type Blocker =
  | { readonly type: 'nothing' }
  | { readonly type: 'unreadable'; readonly name: string }
  | { readonly type: 'disabled'; readonly name: string; readonly reason: string }

/** What confirming would answer. */
export interface PickTarget {
  readonly paths: readonly string[]
  /** Nothing is selected, so it is the folder shown. */
  readonly isShownFolder: boolean
  readonly blocker?: Blocker
}

/** What the rows of a folder depend on besides its listing. */
export interface RowLook {
  readonly order: PickerOrder
  readonly isShowingHidden: boolean
  readonly rules: PickRules
  readonly disabled: readonly PickDisabled[]
}

/** Makes rows, and keeps those of folders that did not change: a letter typed only leaves some out. */
export class RowMaker {
  private readonly made = new WeakMap<readonly PickerEntry[], { readonly look: RowLook; readonly entries: readonly PickerEntry[] }>()

  /** @param folders - what is listed. */
  constructor(private readonly folders: Folders) {}

  /**
   * The rows of one folder.
   * @param folder - its path.
   * @param look - how it is shown.
   * @param query - what is searched for in it; empty for nothing.
   * @returns the rows in order.
   */
  of(folder: string, look: RowLook, query = ''): readonly PickerRow[] {
    const rows = this.ordered(this.folders.of(folder).entries, look).map(entry => this.row(entry, look))
    if (query === '') return rows
    return rows.flatMap((row) => {
      const hit = hitIn(row.entry.name, query)
      return hit === undefined ? [] : [{ ...row, hit }]
    })
  }

  /**
   * The rows of one folder, each open folder followed by its own.
   * @param folder - its path.
   * @param look - how it is shown.
   * @param expanded - the open folders.
   * @param depth - how many open folders it is in.
   * @returns the rows in order.
   */
  withOpenFolders(folder: string, look: RowLook, expanded: ReadonlySet<string>, depth = 0): readonly PickerRow[] {
    return this.of(folder, look).flatMap((row) => {
      const own = { ...row, depth }
      return expanded.has(row.entry.path) ? [own, ...this.withOpenFolders(row.entry.path, look, expanded, depth + 1)] : [own]
    })
  }

  private ordered(listed: readonly PickerEntry[], look: RowLook): readonly PickerEntry[] {
    const before = this.made.get(listed)
    const isAlike = before?.look.order === look.order && before.look.isShowingHidden === look.isShowingHidden
    if (isAlike) return before.entries
    const entries = inOrder(look.isShowingHidden ? listed : listed.filter(entry => !entry.isHidden), look.order)
    this.made.set(listed, { look, entries })
    return entries
  }

  private row(entry: PickerEntry, { rules, disabled }: RowLook): PickerRow {
    const refusal = refusalOf(entry, rules)
    const disabledReason = disabled.find(each => each.path === entry.path)?.reason
    return {
      entry, depth: 0, isClosed: this.folders.isClosed(entry.path),
      ...refusal === undefined ? {} : { refusal }, ...disabledReason === undefined ? {} : { disabledReason },
    }
  }
}

function blockerOf(paths: readonly string[], folders: Folders, disabled: readonly PickDisabled[]): Blocker | undefined {
  if (paths.length === 0) return { type: 'nothing' }
  const closed = paths.find(path => folders.isClosed(path))
  if (closed !== undefined) return { type: 'unreadable', name: nameOf(closed) }
  const marked = disabled.find(each => paths.includes(each.path))
  return marked === undefined ? undefined : { type: 'disabled', name: nameOf(marked.path), reason: marked.reason }
}

/**
 * What confirming would answer now.
 * @param shown - the folder shown, once it is known to be there.
 * @param rows - the rows drawn.
 * @param selection - which are selected.
 * @param look - what is picked, and what cannot be.
 * @param folders - what is listed.
 * @returns the paths, and what stands in the way.
 */
export function targetOf(
  shown: string | undefined, rows: readonly PickerRow[], selection: Selection, look: RowLook, folders: Folders,
): PickTarget {
  const isPickingFolder = look.rules.mode === 'directory'
  const selected = rows.filter(({ entry, refusal }) => selection.paths.has(entry.path) && refusal === undefined)
  const picked = selected.filter(({ entry }) => (entry.kind === 'folder') === isPickingFolder).map(({ entry }) => entry.path)
  const isShownFolder = isPickingFolder && picked.length === 0 && shown !== undefined
  const paths = isShownFolder ? [shown] : picked
  const isGone = isShownFolder && folders.of(shown).failure !== undefined && !folders.isClosed(shown)
  const blocker = isGone ? { type: 'nothing' } as const : blockerOf(paths, folders, look.disabled)
  return { paths, isShownFolder, ...blocker === undefined ? {} : { blocker } }
}

/**
 * The first folder of the columns.
 * @param before - the first one until now, which stays while the folder shown is in it.
 * @param shown - the folder shown.
 * @returns its path; the folder above the one shown to begin with.
 */
export function firstColumn(before: string | undefined, shown: string): string {
  for (let at: string | undefined = shown; at !== undefined; at = folderOf(at)) if (at === before) return at
  return folderOf(shown) ?? shown
}

/**
 * The folders that are columns left of the one shown.
 * @param first - the first of them.
 * @param shown - the folder shown.
 * @returns their paths, from the left.
 */
export function columnsBefore(first: string, shown: string): readonly string[] {
  const before: string[] = []
  for (let at = shown; at !== first;) {
    const above = folderOf(at)
    if (above === undefined) return []
    before.unshift(above)
    at = above
  }
  return before
}
