/**
 * The file tree as one flat list of rows, in the order they are drawn. A builder keeps what it made: a level is ordered
 * again only when what orders it changes, an unchanged row keeps its identity so that it is not drawn again, and
 * opening or closing a directory only joins the lists of the directories above it anew.
 */
import { DEFAULT_DIRECTORY_ORDER, entryOrder, type CompareEntries } from '@deepseek-ai/dsh-api-workspace-files/order'
import type { WorkspaceDirectoryOrder } from '@deepseek-ai/dsh-api-workspace-files/types'
import type { TreeDirectoryState, TreeEntry, TreeEntryKind } from './FileTree.tsx'

/** One level: a directory's entries as the caller knows them. */
export interface TreeLevel {
  readonly entries: readonly TreeEntry[]
  /** The order they are in already, so that a tree drawn in it takes them as they are; any order without it. */
  readonly order?: WorkspaceDirectoryOrder | undefined
}

/** A file, a directory or anything else. */
export interface EntryRow {
  readonly type: 'entry'
  readonly key: string
  readonly depth: number
  /** The entry; of a run of only directories drawn as one row, the last. */
  readonly entry: TreeEntry
  readonly kind: TreeEntryKind
  /** The key of the level the row is listed in. */
  readonly level: string
  /** The run of only directories the row stands for, from the first to {@link entry}; just the entry for any other row. */
  readonly run: readonly TreeEntry[]
  readonly isExpanded: boolean
}

/** What a directory says in place of entries, or beside them. */
export interface NoteRow {
  readonly type: 'note'
  readonly key: string
  readonly depth: number
  readonly note: 'loading' | 'failed' | 'hidden-only' | 'empty' | 'rest'
  /** Why it failed, already localized. */
  readonly text?: string | undefined
}

/** Where an entry is being named: its own row while it gets another name, or the first of a directory for a new one. */
export type TreeNaming =
  | { readonly type: 'rename'; readonly key: string }
  | { readonly type: 'create'; readonly level: string }

/** The row an entry is being named in; the caller draws the field. */
export interface NamingRow {
  readonly type: 'naming'
  readonly key: string
  readonly depth: number
}

/** One row of the tree. */
export type TreeRow = EntryRow | NoteRow | NamingRow

/** What the rows are made from. */
export interface TreeRowsInput {
  readonly root: string
  /** Each directory's entries by its key. */
  readonly levels: ReadonlyMap<string, TreeLevel>
  readonly expanded: ReadonlySet<string>
  readonly directories: Readonly<Record<string, TreeDirectoryState>> | undefined
  readonly order: WorkspaceDirectoryOrder | undefined
  /** Draw a directory whose only entry is a directory in one row with it. */
  readonly isCompact: boolean
  /** Directories that keep a row of their own then; the same set while it does not change. */
  readonly apart?: ReadonlySet<string> | undefined
}

/** A level put in order. */
interface OrderedLevel {
  readonly source: TreeLevel
  readonly order: WorkspaceDirectoryOrder
  /** Positions in the source, in the order drawn; undefined when the source is in that order. */
  readonly positions: readonly number[] | undefined
  readonly kinds: readonly TreeEntryKind[]
}

/** One level's entries as rows. */
interface OwnRows {
  /** What they were made from; undefined while the level is not listed. */
  readonly level: OrderedLevel | undefined
  readonly rows: readonly EntryRow[]
}

/** One level's rows and all below it. */
interface Block {
  readonly own: OwnRows
  readonly state: TreeDirectoryState | undefined
  readonly depth: number
  readonly children: readonly Block[]
  readonly rows: readonly TreeRow[]
}

const NO_LEVEL: TreeLevel = { entries: [] }
const NO_ROWS: OwnRows = { level: undefined, rows: [] }

/**
 * The key of the level an entry is listed in.
 * @param path - the entry's key.
 * @param root - the root's key.
 * @returns the part of `path` before its last `/`, or `root` when it has none.
 */
export function levelOf(path: string, root: string): string {
  const slash = path.lastIndexOf('/')
  return slash < 0 ? root : path.slice(0, slash)
}

/**
 * Group flat entries under their parent keys, adding the directories their paths imply.
 * @param entries - the caller's entries; a repeated `path` keeps its first entry.
 * @param root - the root's key.
 * @returns each parent key's children.
 */
export function levelsOf(entries: readonly TreeEntry[], root: string): ReadonlyMap<string, TreeLevel> {
  const byPath = new Map<string, TreeEntry>()
  for (const entry of entries) if (entry.path !== root && !byPath.has(entry.path)) byPath.set(entry.path, entry)
  for (const entry of entries) {
    if (entry.path === root) continue
    for (let parent = levelOf(entry.path, root); parent !== root && parent !== '' && !byPath.has(parent); parent = levelOf(parent, root)) {
      byPath.set(parent, { path: parent, name: parent.slice(parent.lastIndexOf('/') + 1), meta: { kind: 'directory' } })
    }
  }
  const levels = new Map<string, { readonly entries: TreeEntry[] }>()
  for (const entry of byPath.values()) {
    const parent = levelOf(entry.path, root)
    const level = levels.get(parent)
    if (level === undefined) levels.set(parent, { entries: [entry] })
    else level.entries.push(entry)
  }
  return levels
}

function isSameOrder(order: WorkspaceDirectoryOrder, other: WorkspaceDirectoryOrder | undefined): boolean {
  return order === other || (order.by === other?.by && order.isReversed === other.isReversed
    && order.directoriesFirst === other.directoriesFirst && order.letterCase === other.letterCase)
}

/** Whether a level has the same entries in the same places, as far as their order goes. */
function isOrderedAlike(level: TreeLevel, kinds: readonly TreeEntryKind[], known: OrderedLevel): boolean {
  if (level.entries.length !== known.source.entries.length) return false
  const readsTime = known.order.by === 'modified'
  return level.entries.every((entry, at) => {
    const before = known.source.entries[at]
    if (before === undefined || entry.name !== before.name || kinds[at] !== known.kinds[at]) return false
    return !readsTime || entry.meta?.modifiedMs === before.meta?.modifiedMs
  })
}

function positionsIn(level: TreeLevel, kinds: readonly TreeEntryKind[], compare: CompareEntries): readonly number[] {
  const orderable = level.entries.map(({ name, meta }, at) => (
    { name, type: kinds[at] as TreeEntryKind, modifiedMs: meta?.modifiedMs, at }
  ))
  return orderable.sort(compare).map(({ at }) => at)
}

/** Ordering a large level takes long, so it is done only when neither its listing nor the last ordering already did. */
function positionsFor(
  source: TreeLevel, kinds: readonly TreeEntryKind[], order: WorkspaceDirectoryOrder, known: OrderedLevel | undefined,
): readonly number[] | undefined {
  if (isSameOrder(order, source.order)) return undefined
  const isKnown = known?.positions !== undefined && known.order === order && isOrderedAlike(source, kinds, known)
  return isKnown ? known.positions : positionsIn(source, kinds, entryOrder(order))
}

/**
 * The last row above another that is no deeper than a depth.
 * @param rows - the tree's rows.
 * @param before - the place looked up from; the row there is not looked at.
 * @param depth - the depth.
 * @returns its place, or -1.
 */
export function lastRowUpTo(rows: readonly TreeRow[], before: number, depth: number): number {
  for (let at = before - 1; at >= 0; at -= 1) if ((rows[at]?.depth ?? 0) <= depth) return at
  return -1
}

const NAMING_KEY = '\0naming'

/**
 * The rows with the one an entry is being named in.
 * @param rows - the tree's rows.
 * @param naming - what is being named.
 * @param root - the root's key.
 * @returns the rows with the naming row; the same ones while its place is not drawn.
 */
export function withNaming(rows: readonly TreeRow[], naming: TreeNaming, root: string): readonly TreeRow[] {
  if (naming.type === 'create' && naming.level === root) return [{ type: 'naming', key: NAMING_KEY, depth: 0 }, ...rows]
  const key = naming.type === 'rename' ? naming.key : naming.level
  const at = rows.findIndex(row => row.type === 'entry' && row.run.some(entry => entry.path === key))
  const row = rows[at]
  if (row === undefined) return rows
  if (naming.type === 'rename') return rows.with(at, { type: 'naming', key: NAMING_KEY, depth: row.depth })
  return rows.toSpliced(at + 1, 0, { type: 'naming', key: NAMING_KEY, depth: row.depth + 1 })
}

/** Makes the rows of one tree, keeping what it made between calls. */
export class TreeRowBuilder {
  private readonly ordered = new Map<string, OrderedLevel>()
  private readonly blocks = new Map<string, Block>()

  /**
   * The rows of the tree as it is now.
   * @param input - the levels, what is open, and how it is shown.
   * @returns the rows from the top; the same list when nothing drawn changed.
   */
  rows(input: TreeRowsInput): readonly TreeRow[] {
    this.forgetGone(input)
    return this.blockOf(input.root, 0, input).rows
  }

  private forgetGone({ root, levels }: TreeRowsInput): void {
    for (const path of this.blocks.keys()) {
      if (path === root || levels.has(path)) continue
      this.blocks.delete(path)
      this.ordered.delete(path)
    }
  }

  private blockOf(path: string, depth: number, input: TreeRowsInput): Block {
    const known = this.blocks.get(path)
    const state = input.directories?.[path]
    const own = state?.loading === true ? NO_ROWS : this.ownRows(path, depth, input, known)
    const children = own.rows.filter(row => row.isExpanded).map(row => this.blockOf(row.key, depth + 1, input))
    const isSame = known !== undefined && known.own.rows === own.rows && known.state === state && known.depth === depth
      && known.children.length === children.length && known.children.every((child, at) => child === children[at])
    if (isSame) return known
    const block: Block = { own, state, depth, children, rows: joined(path, depth, own.rows, children, state) }
    this.blocks.set(path, block)
    return block
  }

  private ownRows(path: string, depth: number, input: TreeRowsInput, known: Block | undefined): OwnRows {
    const level = this.orderedLevel(path, input.levels.get(path) ?? NO_LEVEL, input)
    // Opening, closing and listing elsewhere change what a directory's row says and never a file's.
    if (known?.own.level === level && known.depth === depth) return withDirectories(known.own, input)
    const before = known?.own.rows ?? []
    const rows = level.source.entries.map((_, at) => {
      const position = level.positions?.[at] ?? at
      const row = entryRow(level.source.entries[position] as TreeEntry, level.kinds[position] as TreeEntryKind, path, depth, input)
      const previous = before[at]
      return previous !== undefined && isSameRow(row, previous) ? previous : row
    })
    return { level, rows }
  }

  private orderedLevel(path: string, source: TreeLevel, { levels, order = DEFAULT_DIRECTORY_ORDER }: TreeRowsInput): OrderedLevel {
    const known = this.ordered.get(path)
    if (known?.source === source && known.order === order) return known
    const kinds = source.entries.map(entry => entry.meta?.kind ?? (levels.has(entry.path) ? 'directory' : 'file'))
    const ordered: OrderedLevel = { source, order, positions: positionsFor(source, kinds, order, known), kinds }
    this.ordered.set(path, ordered)
    return ordered
  }
}

/** A level's rows with those of its directories brought up to date; the same when none of them changed. */
function withDirectories(own: OwnRows, input: TreeRowsInput): OwnRows {
  let rows: EntryRow[] | undefined
  for (const [at, row] of own.rows.entries()) {
    if (row.kind !== 'directory') continue
    const now = entryRow(row.run[0] as TreeEntry, row.kind, row.level, row.depth, input)
    if (isSameRow(now, row)) continue
    rows ??= [...own.rows]
    rows[at] = now
  }
  return rows === undefined ? own : { level: own.level, rows }
}

function isSameRow(row: EntryRow, before: EntryRow): boolean {
  return row.entry === before.entry && row.kind === before.kind && row.depth === before.depth && row.isExpanded === before.isExpanded
    && row.run.length === before.run.length && row.run.every((entry, at) => entry === before.run[at])
}

function entryRow(entry: TreeEntry, kind: TreeEntryKind, level: string, depth: number, input: TreeRowsInput): EntryRow {
  if (kind !== 'directory') return { type: 'entry', key: entry.path, depth, entry, kind, level, run: [entry], isExpanded: false }
  const run = input.isCompact ? runFrom(entry, input) : [entry]
  const last = run.at(-1) as TreeEntry
  const isExpanded = canExpand(last) && input.expanded.has(last.path)
  return { type: 'entry', key: last.path, depth, entry: last, kind, level, run, isExpanded }
}

/**
 * Whether a directory opens: a link to a directory that contains it never ends.
 * @param entry - a directory.
 * @returns false for such a link.
 */
export function canExpand(entry: TreeEntry): boolean {
  return entry.meta?.link?.isLoop !== true
}

/** The only entry of a listed level when that is a directory of its own, not a link to one. */
function onlyDirectoryOf({ entries }: TreeLevel): TreeEntry | undefined {
  const [only] = entries
  return entries.length === 1 && only?.meta?.kind === 'directory' && only.meta.link === undefined ? only : undefined
}

/**
 * The run of only directories from one on: through the levels listed so far, then as the last of them was told when its
 * own level was listed.
 */
function runFrom(first: TreeEntry, { levels, directories, apart }: TreeRowsInput): readonly TreeEntry[] {
  const run = [first]
  if (first.meta?.link !== undefined || apart?.has(first.path) === true) return run
  let last = first
  for (;;) {
    const level = levels.get(last.path)
    if (level === undefined) break
    const state = directories?.[last.path]
    const next = state?.isPartial === true || state?.omitted !== undefined ? undefined : onlyDirectoryOf(level)
    if (next === undefined || apart?.has(next.path) === true) return run
    run.push(next)
    last = next
  }
  let { path } = last
  for (const name of last.meta?.onlyDirectories ?? []) {
    path = `${path}/${name}`
    if (apart?.has(path) === true) return run
    run.push({ path, name, meta: { kind: 'directory' } })
  }
  return run
}

/** What a level without anything to draw says; undefined for one that has entries, or whose emptiness says nothing. */
function emptyNote(own: readonly EntryRow[], state: TreeDirectoryState | undefined): NoteRow['note'] | undefined {
  if (own.length > 0 || state?.failure !== undefined || state?.omitted === 'unmatched') return undefined
  return state?.omitted === 'hidden' ? 'hidden-only' : 'empty'
}

/** One level's rows with its notes, each open directory followed by its block. */
function joined(
  path: string, depth: number, own: readonly EntryRow[], children: readonly Block[], state: TreeDirectoryState | undefined,
): readonly TreeRow[] {
  const note = (kind: NoteRow['note'], text?: string): NoteRow => ({ type: 'note', key: `${path}\0${kind}`, depth, note: kind, text })
  if (state?.loading === true) return [note('loading')]
  const parts: (readonly TreeRow[])[] = []
  if (state?.failure !== undefined) parts.push([note('failed', state.failure)])
  const empty = emptyNote(own, state)
  if (empty !== undefined) parts.push([note(empty)])
  let from = 0
  let child = 0
  for (const [at, row] of own.entries()) {
    if (!row.isExpanded) continue
    parts.push(own.slice(from, at + 1), children[child]?.rows ?? [])
    from = at + 1
    child += 1
  }
  parts.push(own.slice(from))
  if (state?.isPartial === true) parts.push([note('rest')])
  return parts.flat()
}
