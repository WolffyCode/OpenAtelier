/**
 * The search results drawn as a tree, and the highlights in its names.
 *
 * A search answers with the workspace-relative paths of its matches, and not
 * necessarily with their ancestors. The tree the navigator draws
 * needs every level from the root down, so this module synthesizes the levels
 * the results pass through, keyed as the tree's rows are.
 */
import { entryOrder } from '@deepseek-ai/dsh-api-workspace-files/order'
import type { WorkspaceDirectoryOrder, WorkspaceFileSearchMatch } from '@deepseek-ai/dsh-api-workspace-files/types'
import type { TreeEntry, TreeEntryKind } from './FileTree.tsx'
import type { FoundEntry } from './store.ts'
import type { TreeLevel } from './tree-rows.ts'

/** Pieces of a name, `[start, end)` in UTF-16 units, from left to right and apart. */
export type NameRanges = readonly (readonly [number, number])[]

/** One directory of the results. */
interface FoundLevel {
  readonly path: string
  readonly above: FoundLevel | undefined
  readonly kinds: Map<string, TreeEntryKind>
  /** In order, without those that came since they were last put in order. */
  entries: readonly TreeEntry[]
  added: string[]
  /** Names in {@link entries} that are gone, or have another place. */
  removed: Set<string>
}

/** Two lists in order as one, where the second is much the shorter. */
function merged(
  entries: readonly TreeEntry[], added: readonly TreeEntry[], isBefore: (first: TreeEntry, second: TreeEntry) => boolean,
): readonly TreeEntry[] {
  const parts: (readonly TreeEntry[])[] = []
  let from = 0
  for (const entry of added) {
    let [low, high] = [from, entries.length]
    while (low < high) {
      const middle = (low + high) >>> 1
      if (isBefore(entries[middle] as TreeEntry, entry)) low = middle + 1
      else high = middle
    }
    parts.push(entries.slice(from, low), [entry])
    from = low
  }
  parts.push(entries.slice(from))
  return parts.flat()
}

/** What it takes for a tree to hold other results instead, which are told a part at a time while the tree stays as it is. */
export class FoundDifference {
  /** Those of the other results that the tree does not hold. */
  readonly added: WorkspaceFileSearchMatch[] = []
  private readonly kept = new Set<string>()

  /**
   * @param found - what the tree holds, by its keys.
   * @param root - the tree key of the workspace root.
   */
  constructor(private readonly found: ReadonlyMap<string, FoundEntry>, private readonly root: string) {}

  /**
   * Hold some more of the other results against the tree.
   * @param matches - more of them.
   */
  take(matches: readonly WorkspaceFileSearchMatch[]): void {
    for (const match of matches) {
      const key = `${this.root}/${match.path}`
      if (this.found.get(key)?.type === match.type) this.kept.add(key)
      else this.added.push(match)
    }
  }

  /**
   * What has to go, once all of the other results were taken.
   * @returns the relative paths of what the tree holds and they do not.
   */
  removed(): readonly string[] {
    const removed: string[] = []
    for (const key of this.found.keys()) if (!this.kept.has(key)) removed.push(key.slice(this.root.length + 1))
    return removed
  }
}

/** What a {@link FoundTree} held at one time. A class, which the store keeps as it is instead of going through all of it. */
export class FoundShape {
  /**
   * @param tree - the tree it is of, which tells its shapes from those of another.
   * @param serial - how many shapes of that tree came before.
   * @param changed - the directories whose own entries are not those of the shape before.
   * @param levels - each directory's entries by its tree key.
   * @param versions - a number for each directory that changes with anything in it, however deep.
   * @param marks - what of the names of the entries found matched.
   * @param count - how many entries were found.
   * @param entries - gives them, in no particular order.
   */
  constructor(
    readonly tree: object, readonly serial: number, readonly changed: readonly string[],
    readonly levels: ReadonlyMap<string, TreeLevel>, readonly versions: ReadonlyMap<string, number>,
    readonly marks: Pick<ReadonlyMap<string, NameRanges>, 'get' | 'has'>, readonly count: number,
    readonly entries: () => readonly FoundEntry[],
  ) {}
}

/**
 * Search results as a tree that changes as they come and go.
 *
 * Every directory the results pass through gets a level: the root, each
 * result's ancestors, and each result that is itself a directory. A level lists
 * the children the results put there, once each, in the order of the tree, so
 * that it does not depend on which came first; a name
 * that is an ancestor anywhere is a directory. A directory that matched but
 * holds no matching descendant has a level with no entries, which the
 * navigator draws differently from an empty listed directory.
 */
export class FoundTree {
  private readonly drawn = new Map<string, TreeLevel>()
  private readonly versions = new Map<string, number>()
  private readonly levels = new Map<string, FoundLevel>()
  private readonly found = new Map<string, FoundEntry>()
  private readonly marks = new Map<string, NameRanges>()
  private readonly changed = new Set<FoundLevel>()
  /** Those of {@link changed} to be put in order, which takes too long to be left for the drawing. */
  private readonly disordered = new Set<FoundLevel>()
  private readonly rootLevel: FoundLevel
  private readonly isBefore: (first: TreeEntry, second: TreeEntry) => boolean
  private serial = 0

  /**
   * @param root - the tree key of the workspace root.
   * @param order - the order of every directory.
   */
  constructor(private readonly root: string, private readonly order: WorkspaceDirectoryOrder) {
    const compare = entryOrder(order)
    const orderable = ({ name, meta }: TreeEntry) => ({ name, type: meta?.kind ?? 'file' })
    this.isBefore = (first, second) => compare(orderable(first), orderable(second)) < 0
    this.rootLevel = this.addLevel(root, undefined)
    this.putAllInOrder()
  }

  /**
   * Take more entries.
   * @param matches - what the search found besides.
   */
  add(matches: readonly WorkspaceFileSearchMatch[]): void {
    for (const { path, type, ranges } of matches) {
      const slash = path.lastIndexOf('/')
      const level = this.levelAt(path.slice(0, Math.max(0, slash)))
      const key = `${this.root}/${path}`
      this.found.set(key, { path: key, type, ...ranges === undefined ? {} : { ranges } })
      this.marks.set(key, ranges ?? [])
      this.addEntry(level, path.slice(slash + 1), type)
      if (type === 'directory' && !this.levels.has(key)) this.addLevel(key, level)
    }
    this.putAllInOrder()
  }

  /**
   * Let entries go. A directory stays while something in it is found.
   * @param paths - relative paths of entries that are no longer found.
   */
  remove(paths: readonly string[]): void {
    for (const path of paths) {
      const key = `${this.root}/${path}`
      this.found.delete(key)
      this.marks.delete(key)
      const slash = path.lastIndexOf('/')
      this.removeEntry(this.levelAt(path.slice(0, Math.max(0, slash))), path.slice(slash + 1))
    }
    this.putAllInOrder()
  }

  /**
   * Begin to hold other results against these.
   * @returns what tells the way from these to them.
   */
  difference(): FoundDifference {
    return new FoundDifference(this.found, this.root)
  }

  /**
   * The tree as it is now. A level is the same one as in the shape before unless something came to it or went.
   * @returns a shape that stays as it is.
   */
  shape(): FoundShape {
    const changed = [...this.changed]
    this.changed.clear()
    this.serial += 1
    for (const level of changed) this.renew(level)
    const { marks } = this
    return new FoundShape(this, this.serial, changed.map(({ path }) => path), new Map(this.drawn), new Map(this.versions), {
      get: path => marks.get(path), has: path => marks.has(path),
    }, this.found.size, () => [...this.found.values()])
  }

  /** Give a directory and those above it a version of this shape's. */
  private renew(level: FoundLevel): void {
    const isThere = this.levels.get(level.path) === level
    if (isThere && this.versions.get(level.path) === this.serial) return
    if (isThere) this.versions.set(level.path, this.serial)
    if (level.above !== undefined) this.renew(level.above)
  }

  private putAllInOrder(): void {
    for (const level of this.disordered) if (this.levels.get(level.path) === level) this.putInOrder(level)
    this.disordered.clear()
  }

  private hasChanged(level: FoundLevel): void {
    this.changed.add(level)
    this.disordered.add(level)
  }

  private putInOrder(level: FoundLevel): void {
    const added = level.added.map((name): TreeEntry => ({ path: `${level.path}/${name}`, name, meta: { kind: level.kinds.get(name) ?? 'other' } }))
    const kept = level.removed.size === 0 ? level.entries : level.entries.filter(({ name }) => !level.removed.has(name))
    level.removed = new Set()
    level.entries = merged(kept, added.sort((first, second) => this.isBefore(first, second) ? -1 : 1), this.isBefore)
    level.added = []
    this.drawn.set(level.path, { entries: level.entries, order: this.order })
  }

  /** The level of a directory by its relative path, with every one above it. */
  private levelAt(relative: string): FoundLevel {
    if (relative === '') return this.rootLevel
    const key = `${this.root}/${relative}`
    const known = this.levels.get(key)
    if (known !== undefined) return known
    const slash = relative.lastIndexOf('/')
    const above = this.levelAt(relative.slice(0, Math.max(0, slash)))
    this.addEntry(above, relative.slice(slash + 1), 'directory')
    return this.addLevel(key, above)
  }

  private addLevel(path: string, above: FoundLevel | undefined): FoundLevel {
    const level: FoundLevel = { path, above, kinds: new Map(), entries: [], added: [], removed: new Set() }
    this.levels.set(path, level)
    this.hasChanged(level)
    return level
  }

  private addEntry(level: FoundLevel, name: string, kind: TreeEntryKind): void {
    const known = level.kinds.get(name)
    if (known !== undefined && (kind !== 'directory' || known === 'directory')) return
    level.kinds.set(name, kind)
    this.hasChanged(level)
    if (known === undefined) {
      level.added.push(name)
      return
    }
    // It turned out to be a directory, which has another place.
    level.removed.add(name)
    if (!level.added.includes(name)) level.added.push(name)
  }

  private removeEntry(level: FoundLevel, name: string): void {
    const key = `${level.path}/${name}`
    const below = this.levels.get(key)
    if (below !== undefined && below.kinds.size > 0) return
    if (below !== undefined) {
      this.levels.delete(key)
      this.drawn.delete(key)
      this.versions.delete(key)
      this.hasChanged(below)
    }
    level.kinds.delete(name)
    level.removed.add(name)
    level.added = level.added.filter(each => each !== name)
    this.hasChanged(level)
    // A directory that was only the way to it goes too.
    const { above } = level
    if (level.kinds.size === 0 && above !== undefined && !this.found.has(level.path)) {
      this.removeEntry(above, level.path.slice(above.path.length + 1))
    }
  }
}

/**
 * Where the query occurs in one name, for highlighting.
 *
 * Matching ignores case by Unicode simple case folding; the ranges index the
 * name as given. An empty query has no occurrence.
 * @param name - the drawn name.
 * @param query - the search text.
 * @returns non-overlapping `[start, end)` UTF-16 ranges, left to right.
 */
export function matchRanges(name: string, query: string): NameRanges {
  if (query === '') return []
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
  return [...name.matchAll(pattern)].map(match => [match.index, match.index + match[0].length] as const)
}
