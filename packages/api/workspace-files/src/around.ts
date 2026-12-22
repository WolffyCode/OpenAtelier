/** What a reader sees first of a search: the matches next to one of them in the tree they are drawn as. */
import type { ListedFiles, ListedFolder } from './listed-files.ts'
import { firstInOrder } from './listing.ts'
import { entryOrder, type CompareEntries, type OrderableEntry } from './order.ts'
import type { WorkspaceDirectoryOrder } from './types.ts'

/** More rows than any window shows, on either side. */
const ENTRIES_EACH_WAY = 100

/** An entry on one level of the tree. */
interface Sibling extends OrderableEntry {
  /** Its place in the listing; a folder's is negated. */
  readonly entry: number
}

/** The matches as the tree they are drawn as, of which only the levels gone through are put in order. */
class MatchedTree {
  private readonly isFound: Uint8Array
  /** Whether a folder is drawn, for itself or for what is in it. */
  private readonly isDrawn: Uint8Array
  /** Each folder's first matching file by the place in the matches, then the next one of the same folder; -1 after the last. */
  private readonly firstFile: Int32Array
  private readonly nextFile: Int32Array
  /** Each folder's first drawn folder, then the next one beside it; 0 after the last, as the root is in no folder. */
  private readonly firstFolder: Int32Array
  private readonly nextFolder: Int32Array
  private readonly compare: CompareEntries

  constructor(private readonly files: ListedFiles, private readonly entries: readonly number[], order: WorkspaceDirectoryOrder) {
    const { length } = files.folders
    this.compare = entryOrder(order)
    this.isFound = new Uint8Array(length)
    this.isDrawn = new Uint8Array(length)
    this.firstFile = new Int32Array(length).fill(-1)
    this.nextFile = new Int32Array(entries.length)
    this.firstFolder = new Int32Array(length)
    this.nextFolder = new Int32Array(length)
    this.isDrawn[0] = 1
    for (const [place, entry] of entries.entries()) {
      if (entry < 0) {
        this.isFound[-entry] = 1
        this.drawFolder(-entry)
        continue
      }
      const folder = files.folderOf[entry] ?? 0
      this.nextFile[place] = this.firstFile[folder] ?? -1
      this.firstFile[folder] = place
      this.drawFolder(folder)
    }
  }

  /** @returns the folder an entry is in. */
  folderOf(entry: number): number {
    return entry < 0 ? this.folder(-entry).parent : this.files.folderOf[entry] ?? 0
  }

  /** @returns an entry as its level is ordered by. */
  sibling(entry: number): Sibling {
    if (entry < 0) return { entry, name: this.folder(-entry).name, type: 'directory' }
    return { entry, name: this.files.names[entry] ?? '', type: 'file' }
  }

  /**
   * Take the matches of one folder and of those in it, in the order of the tree or against it, until there are enough.
   * @param folder - the folder.
   * @param way - 1 for in order, -1 for against it.
   * @param from - where in the folder to go on from, itself not taken; all of the folder without it.
   * @param taken - takes them.
   * @param enough - how many it takes.
   */
  walk(folder: number, way: 1 | -1, from: Sibling | undefined, taken: number[], enough: number): void {
    if (taken.length >= enough) return
    const compare = (first: Sibling, second: Sibling): number => way * this.compare(first, second)
    // The order never calls two entries alike, not even one and itself.
    const isFurther = (each: Sibling): boolean => from === undefined || (each.entry !== from.entry && compare(each, from) > 0)
    const further = this.siblingsIn(folder).filter(isFurther)
    // Every one of them brings a match at least.
    for (const { entry } of firstInOrder(further, enough - taken.length, compare)) {
      if (taken.length >= enough) return
      if (way > 0) this.take(entry, taken, enough)
      if (entry < 0) this.walk(-entry, way, undefined, taken, enough)
      if (way < 0) this.take(entry, taken, enough)
    }
  }

  /** Take an entry if it matched and there are not enough yet. */
  take(entry: number, taken: number[], enough: number): void {
    const isFound = entry >= 0 || this.isFound[-entry] === 1
    if (isFound && taken.length < enough) taken.push(entry)
  }

  /** @returns the matches among the folders some entries are in. */
  waysTo(entries: readonly number[]): ReadonlySet<number> {
    const ways = new Set<number>()
    const seen = new Set<number>()
    for (const entry of entries) {
      for (let folder = this.folderOf(entry); folder !== 0 && !seen.has(folder); folder = this.folder(folder).parent) {
        seen.add(folder)
        if (this.isFound[folder] === 1) ways.add(-folder)
      }
    }
    return ways
  }

  private siblingsIn(folder: number): Sibling[] {
    const siblings: Sibling[] = []
    for (let at = this.firstFolder[folder] ?? 0; at !== 0; at = this.nextFolder[at] ?? 0) siblings.push(this.sibling(-at))
    for (let place = this.firstFile[folder] ?? -1; place >= 0; place = this.nextFile[place] ?? -1) {
      siblings.push(this.sibling(this.entries[place] ?? 0))
    }
    return siblings
  }

  private drawFolder(from: number): void {
    for (let at = from; this.isDrawn[at] !== 1; at = this.folder(at).parent) {
      this.isDrawn[at] = 1
      const { parent } = this.folder(at)
      this.nextFolder[at] = this.firstFolder[parent] ?? 0
      this.firstFolder[parent] = at
    }
  }

  private folder(at: number): ListedFolder {
    return this.files.folders[at] as ListedFolder
  }
}

/**
 * The matches a window over one of them shows, whichever row of the window it is on.
 * @param files - the listing.
 * @param entries - all that is drawn: a file's place in the listing, or a folder's negated.
 * @param middle - the entry among them that is gone to; the top of the tree without it.
 * @param order - the order of the tree.
 * @returns the entries next to it in the tree, itself and the matching folders on the way included.
 */
export function entriesAround(
  files: ListedFiles, entries: readonly number[], middle: number | undefined, order: WorkspaceDirectoryOrder,
): ReadonlySet<number> {
  const tree = new MatchedTree(files, entries, order)
  const after: number[] = []
  const before: number[] = []
  if (middle === undefined) {
    tree.walk(0, 1, undefined, after, ENTRIES_EACH_WAY)
  } else {
    if (middle < 0) tree.walk(-middle, 1, undefined, after, ENTRIES_EACH_WAY)
    for (let from = middle, isAtRoot = false; !isAtRoot;) {
      const folder = tree.folderOf(from)
      tree.walk(folder, 1, tree.sibling(from), after, ENTRIES_EACH_WAY)
      tree.walk(folder, -1, tree.sibling(from), before, ENTRIES_EACH_WAY)
      isAtRoot = folder === 0
      from = -folder
      if (!isAtRoot) tree.take(from, before, ENTRIES_EACH_WAY)
    }
  }
  const around = [...middle === undefined ? [] : [middle], ...after, ...before]
  return new Set([...around, ...tree.waysTo(around)])
}
