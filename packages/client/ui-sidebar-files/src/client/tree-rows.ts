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
  /** The row opens: a directory, or a file that others are listed under. */
  readonly isExpandable: boolean
  readonly isExpanded: boolean
  /** Which row of its level it is, from 1. */
  readonly place: number
  /** The row of the tree's root, which is the way to everything and nothing a command is for. */
  readonly isRoot?: true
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

/**
 * Tells which files of a level are listed under another of them.
 * @param names - the names of the level's files.
 * @returns for each file listed under another, that one's name.
 */
export type NestFiles = (names: readonly string[]) => ReadonlyMap<string, string>

/** Tells which directories are as they were, so that rows are not made again from all of a large tree. */
export interface TreeVersions {
  /** Another one tells nothing of the numbers before. */
  readonly basis: object
  /** For each directory a number that changes with its level and with any below it. */
  readonly of: ReadonlyMap<string, number>
}

/** What the rows are made from. */
export interface TreeRowsInput {
  readonly root: string
  /** The root has a row of its own above the others, with this name, and opens like any directory; only its entries have rows without. */
  readonly rootName?: string | undefined
  /** Each directory's entries by its key. */
  readonly levels: ReadonlyMap<string, TreeLevel>
  /** Which directories are open; the same one while none opens or closes. */
  readonly expanded: Pick<ReadonlySet<string>, 'has'>
  readonly directories: Readonly<Record<string, TreeDirectoryState>> | undefined
  /** The state of a directory that is not among {@link directories}. */
  readonly otherDirectories?: TreeDirectoryState | undefined
  readonly versions?: TreeVersions | undefined
  readonly order: WorkspaceDirectoryOrder | undefined
  /** Draw a directory whose only entry is a directory in one row with it. */
  readonly isCompact: boolean
  /** Directories that keep a row of their own then; the same set while it does not change. */
  readonly apart?: ReadonlySet<string> | undefined
  /** List files under others; the same function while it tells the same. */
  readonly nest?: NestFiles | undefined
  /** Keys of the files whose own files are shown. */
  readonly openNests?: ReadonlySet<string> | undefined
}

/** A level without the files listed under others, which make a level of their own for each of those. */
interface NestedLevel {
  readonly nest: NestFiles
  readonly kept: TreeLevel
  /** By the key of the file they are under. */
  readonly under: ReadonlyMap<string, TreeLevel>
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
  /** What it was last found up to date for. */
  version: number | undefined
  setting: object
}

const NO_LEVEL: TreeLevel = { entries: [] }
const NO_BELOW: readonly TreeRow[] = []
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

/**
 * The row a row is under: its directory's, or that of the file it is listed under.
 * @param rows - the tree's rows.
 * @param at - the row's place.
 * @returns that row; undefined for one at the top.
 */
export function rowAbove(rows: readonly TreeRow[], at: number): EntryRow | undefined {
  const depth = rows[at]?.depth ?? 0
  const above = rows[lastRowUpTo(rows, at, depth - 1)]
  return above?.type === 'entry' ? above : undefined
}

/** The key of the level the root's row is alone in; no path has the character. */
const ABOVE_ROOT = '\0root'

const NAMING_KEY = '\0naming'

/**
 * The rows with the one an entry is being named in.
 * @param rows - the tree's rows.
 * @param naming - what is being named.
 * @param root - the root's key.
 * @returns the rows with the naming row; the same ones while its place is not drawn.
 */
export function withNaming(rows: readonly TreeRow[], naming: TreeNaming, root: string): readonly TreeRow[] {
  const isRootDrawn = rows[0]?.type === 'entry' && rows[0].isRoot === true
  if (naming.type === 'create' && naming.level === root && !isRootDrawn) return [{ type: 'naming', key: NAMING_KEY, depth: 0 }, ...rows]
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
  private readonly nested = new WeakMap<TreeLevel, NestedLevel>()
  /** The files listed under a file, by its key. */
  private nests = new Map<string, TreeLevel>()
  /** Stands for everything but the levels that rows are made from, and is another once any of it is. */
  private setting: { readonly input: TreeRowsInput } | undefined
  /** The root's row with all below it, as last made. */
  private rooted: { readonly row: EntryRow; readonly below: readonly TreeRow[]; readonly rows: readonly TreeRow[] } | undefined

  /**
   * The rows of the tree as it is now.
   * @param input - the levels, what is open, and how it is shown.
   * @returns the rows from the top; the same list when nothing drawn changed.
   */
  rows(input: TreeRowsInput): readonly TreeRow[] {
    this.listNests(input)
    this.forgetGone(input)
    if (this.setting === undefined || !isSameSetting(this.setting.input, input)) this.setting = { input }
    if (input.rootName === undefined) return this.blockOf(input.root, 0, input).rows
    const row = this.rootRow(input.root, input.rootName, input.expanded.has(input.root))
    const below = row.isExpanded ? this.blockOf(input.root, 1, input).rows : NO_BELOW
    if (this.rooted?.row !== row || this.rooted.below !== below) this.rooted = { row, below, rows: [row, ...below] }
    return this.rooted.rows
  }

  /**
   * How many rows are beside a row, itself included.
   * @param level - the key of the level it is in.
   * @returns the count.
   */
  sizeOf(level: string): number {
    return level === ABOVE_ROOT ? 1 : this.blocks.get(level)?.own.rows.length ?? 0
  }

  /**
   * The files listed under a file.
   * @param key - that file's key.
   * @returns their entries; none for any other entry.
   */
  listedUnder(key: string): readonly TreeEntry[] {
    return this.nests.get(key)?.entries ?? []
  }

  /**
   * The file an entry is listed under.
   * @param key - the entry's key.
   * @returns that file's key; undefined for an entry with a row in its directory.
   */
  holderOf(key: string): string | undefined {
    for (const [holder, { entries }] of this.nests) if (entries.some(entry => entry.path === key)) return holder
    return undefined
  }

  private rootRow(root: string, name: string, isExpanded: boolean): EntryRow {
    const known = this.rooted?.row
    if (known?.key === root && known.entry.name === name && known.isExpanded === isExpanded) return known
    const entry: TreeEntry = { path: root, name, meta: { kind: 'directory' } }
    return {
      type: 'entry', key: root, depth: 0, entry, kind: 'directory', level: ABOVE_ROOT, run: [entry], isExpandable: true, isExpanded, place: 1,
      isRoot: true,
    }
  }

  private listNests({ levels, nest }: TreeRowsInput): void {
    if (nest === undefined) {
      if (this.nests.size > 0) this.nests = new Map()
      return
    }
    this.nests = new Map([...levels.values()].flatMap(level => [...this.nestedLevel(level, nest).under]))
  }

  private nestedLevel(source: TreeLevel, nest: NestFiles): NestedLevel {
    const known = this.nested.get(source)
    if (known?.nest === nest) return known
    const files = new Map(source.entries.filter(entry => entry.meta?.kind === 'file').map(entry => [entry.name, entry]))
    const holders = nest([...files.keys()])
    const under = new Map<string, TreeEntry[]>()
    for (const [name, holder] of holders) {
      const [entry, holding] = [files.get(name), files.get(holder)]
      if (entry === undefined || holding === undefined) continue
      const others = under.get(holding.path)
      if (others === undefined) under.set(holding.path, [entry])
      else others.push(entry)
    }
    const kept = under.size === 0 ? source : { ...source, entries: source.entries.filter(entry => entry.meta?.kind !== 'file' || !holders.has(entry.name)) }
    const made: NestedLevel = { nest, kept, under: new Map([...under].map(([key, entries]) => [key, { entries }])) }
    this.nested.set(source, made)
    return made
  }

  private forgetGone({ root, levels }: TreeRowsInput): void {
    for (const path of this.blocks.keys()) {
      if (path === root || levels.has(path) || this.nests.has(path)) continue
      this.blocks.delete(path)
      this.ordered.delete(path)
    }
  }

  private blockOf(path: string, depth: number, input: TreeRowsInput): Block {
    const known = this.blocks.get(path)
    const setting = this.setting as object
    const version = input.versions?.of.get(path)
    const isAsBefore = version !== undefined && known?.version === version && known.setting === setting && known.depth === depth
    if (isAsBefore) return known
    const state = stateOf(path, input)
    const own = state?.loading !== undefined ? NO_ROWS : this.ownRows(path, depth, input, known)
    const children = own.rows.filter(row => row.isExpanded).map(row => this.blockOf(row.key, depth + 1, input))
    const isSame = known !== undefined && known.own.rows === own.rows && known.state === state && known.depth === depth
      && known.children.length === children.length && known.children.every((child, at) => child === children[at])
    if (isSame) {
      known.version = version
      known.setting = setting
      return known
    }
    const block: Block = { own, state, depth, children, rows: joined(path, depth, own.rows, children, state), version, setting }
    this.blocks.set(path, block)
    return block
  }

  private ownRows(path: string, depth: number, input: TreeRowsInput, known: Block | undefined): OwnRows {
    const level = this.orderedLevel(path, this.sourceOf(path, input), input)
    // Opening, closing and listing elsewhere change what a directory's row says and never a file's.
    if (known?.own.level === level && known.depth === depth) return withExpandable(known.own, input, this.nests)
    const before = known?.own.rows ?? []
    const rows = level.source.entries.map((_, at) => {
      const position = level.positions?.[at] ?? at
      const [entry, kind] = [level.source.entries[position] as TreeEntry, level.kinds[position] as TreeEntryKind]
      const row = entryRow({ entry, kind, level: path, depth, place: at + 1 }, input, this.nests)
      const previous = before[at]
      return previous !== undefined && isSameRow(row, previous) ? previous : row
    })
    return { level, rows }
  }

  private sourceOf(path: string, { levels, nest }: TreeRowsInput): TreeLevel {
    const listed = levels.get(path)
    if (listed === undefined) return this.nests.get(path) ?? NO_LEVEL
    return nest === undefined ? listed : this.nestedLevel(listed, nest).kept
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

function stateOf(path: string, { directories, otherDirectories }: TreeRowsInput): TreeDirectoryState | undefined {
  return directories?.[path] ?? otherDirectories
}

function isSameSetting(input: TreeRowsInput, other: TreeRowsInput): boolean {
  return input.versions?.basis === other.versions?.basis && input.expanded === other.expanded && input.directories === other.directories
    && input.otherDirectories === other.otherDirectories && input.order === other.order && input.isCompact === other.isCompact
    && input.apart === other.apart && input.nest === other.nest && input.openNests === other.openNests
    && input.root === other.root && input.rootName === other.rootName
}

/** A level's rows with those that open brought up to date; the same when none of them changed. */
function withExpandable(own: OwnRows, input: TreeRowsInput, nests: ReadonlyMap<string, TreeLevel>): OwnRows {
  let rows: EntryRow[] | undefined
  for (const [at, row] of own.rows.entries()) {
    const mayChange = row.kind === 'directory' || row.isExpandable || (row.kind === 'file' && nests.has(row.key))
    if (!mayChange) continue
    const now = entryRow({ ...row, entry: row.run[0] as TreeEntry }, input, nests)
    if (isSameRow(now, row)) continue
    rows ??= [...own.rows]
    rows[at] = now
  }
  return rows === undefined ? own : { level: own.level, rows }
}

function isSameRow(row: EntryRow, before: EntryRow): boolean {
  return row.entry === before.entry && row.kind === before.kind && row.depth === before.depth && row.isExpanded === before.isExpanded
    && row.isExpandable === before.isExpandable && row.place === before.place
    && row.run.length === before.run.length && row.run.every((entry, at) => entry === before.run[at])
}

/** What a row is made from; for a run of only directories, its first. */
type RowOf = Pick<EntryRow, 'entry' | 'kind' | 'level' | 'depth' | 'place'>

function entryRow({ entry, kind, level, depth, place }: RowOf, input: TreeRowsInput, nests: ReadonlyMap<string, TreeLevel>): EntryRow {
  if (kind !== 'directory') {
    const isExpandable = kind === 'file' && nests.has(entry.path)
    const isExpanded = isExpandable && input.openNests?.has(entry.path) === true
    return { type: 'entry', key: entry.path, depth, entry, kind, level, run: [entry], isExpandable, isExpanded, place }
  }
  const run = input.isCompact ? runFrom(entry, input) : [entry]
  const last = run.at(-1) as TreeEntry
  // A link to a directory that contains it never ends.
  const isExpandable = last.meta?.link?.isLoop !== true
  const isExpanded = isExpandable && input.expanded.has(last.path)
  return { type: 'entry', key: last.path, depth, entry: last, kind, level, run, isExpandable, isExpanded, place }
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
function runFrom(first: TreeEntry, input: TreeRowsInput): readonly TreeEntry[] {
  const { levels, apart } = input
  const run = [first]
  if (first.meta?.link !== undefined || apart?.has(first.path) === true) return run
  let last = first
  for (;;) {
    const level = levels.get(last.path)
    if (level === undefined) break
    const state = stateOf(last.path, input)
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
  if (state?.loading === 'soon') return []
  if (state?.loading === 'slow') return [note('loading')]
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
