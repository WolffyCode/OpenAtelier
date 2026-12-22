/** Workspace-relative name and path discovery over listed files, while they are listed and after. */
import { setImmediate as nextTurn } from 'node:timers/promises'
import { FileNameQuery, type FileNameMatching, type FileNameRanges } from '@deepseek-ai/dsh-util-text-search/file-names'
import { entriesAround } from './around.ts'
import type { PathExclusions } from './excluded-paths.ts'
import type { ListedFiles, ListedFolder } from './listed-files.ts'
import { orderInSlices } from './listing.ts'
import type { WorkspaceDirectoryOrder, WorkspaceFileSearchFrame, WorkspaceFileSearchMatch } from './types.ts'

/** Resolved inputs of one search; the caller trims the query. */
export interface SearchSpec {
  /** Non-empty query without surrounding whitespace. */
  readonly query: string
  /** How names are found; the query is one run of characters without it. */
  readonly matching?: FileNameMatching | undefined
  /** What to leave out of the files listed. */
  readonly exclusions: PathExclusions
  /** Tells apart searches that leave out other files of one listing. */
  readonly exclusionsKey: string
  /** The order of the tree the matches are drawn as, for the first page to be what its reader sees. */
  readonly order?: WorkspaceDirectoryOrder | undefined
  /** Cap on returned matches. */
  readonly maxResults: number
}

/** The first page fills any window, and the later ones are larger, as nobody waits for them. */
const FIRST_PAGE_MATCHES = 500
const NEXT_PAGE_MATCHES = 2000
/** How often matches are told of while files are still listed. */
const FRAME_GAP_MS = 80
/** How long names are looked at before others on the Host have a turn, and after how many the clock is read. */
const SLICE_MS = 8
const NAMES_PER_LOOK = 256

/** A query as it stands in one folder. */
interface FolderQuery {
  score(name: string, lower: string): number | undefined
  /** Without it a match does not say where it is. */
  ranges?(name: string, lower: string): FileNameRanges
}

interface Query {
  /** Whether a name with these letters can match at all. */
  mayFind(letters: number): boolean
  inFolder(lowerFolder: string): FolderQuery
  /** Whether what this finds is among what the other found. */
  continues(before: Query): boolean
}

/** The whole query as one run of characters: of a name, or of the path when it holds a `/`. */
class RunQuery implements Query {
  private readonly run: string

  constructor(query: string) {
    this.run = query.toLowerCase()
  }

  mayFind(): boolean {
    return true
  }

  inFolder(lowerFolder: string): FolderQuery {
    const prefix = lowerFolder === '' ? '' : `${lowerFolder}/`
    const isPath = this.run.includes('/')
    return {
      score: (_name, lower) => {
        const text = isPath ? prefix + lower : lower
        return text.includes(this.run) ? 0 : undefined
      },
    }
  }

  continues(before: Query): boolean {
    return before instanceof RunQuery && !this.run.includes('/') && this.run.includes(before.run)
  }
}

class NameQuery implements Query {
  private readonly names: FileNameQuery

  constructor(query: string, matching: FileNameMatching) {
    this.names = new FileNameQuery(query, matching)
  }

  mayFind(letters: number): boolean {
    return this.names.mayFind(letters)
  }

  inFolder(lowerFolder: string): FolderQuery {
    return this.names.inFolder(lowerFolder)
  }

  continues(before: Query): boolean {
    return before instanceof NameQuery && this.names.continues(before.names)
  }
}

/** What one search of a whole listing found, for the query that goes on with it. */
interface Answer {
  readonly query: Query
  readonly exclusionsKey: string
  readonly found: readonly number[]
}

const lastAnswers = new WeakMap<ListedFiles, Answer>()

/** Puts a query to a listing as far as it goes. An entry is a file's place in the listing, or a folder's negated. */
class Scan {
  readonly found: number[] = []
  /** By the place in {@link found}. */
  private readonly scores: number[] = []
  private bestAt = 0
  private readonly queries: FolderQuery[] = []
  private readonly isLeftOut: boolean[] = [false]
  private nextFolder = 1
  private nextFile = 0
  private nextKnown = 0

  /** @param known - the only entries that may match; all of the listing without it. */
  constructor(
    private readonly files: ListedFiles, private readonly query: Query, private readonly exclusions: PathExclusions,
    private readonly known: readonly number[] | undefined,
  ) {}

  /** The best entry found so far. */
  get best(): number | undefined {
    return this.found[this.bestAt]
  }

  /**
   * Look at what is listed and was not looked at yet, for a slice of time.
   * @returns whether some of it is left.
   */
  advance(): boolean {
    const until = performance.now() + SLICE_MS
    do {
      for (let looked = 0; looked < NAMES_PER_LOOK; looked += 1) if (!this.lookAtNext()) return false
    } while (performance.now() < until)
    return true
  }

  /**
   * The best of what was found.
   * @param count - how many, fewer than were found.
   * @param signal - ends the work, in which others on the Host have their turns.
   * @returns them, in no particular order.
   */
  async bestOf(count: number, signal: AbortSignal): Promise<readonly number[]> {
    const last = Float64Array.from(this.scores).sort().at(-count) ?? 0
    await nextTurn(undefined, { signal })
    const places = [...this.found.keys()]
    const better = places.filter(at => (this.scores[at] ?? 0) > last)
    await nextTurn(undefined, { signal })
    // Ordering takes long, and only among those as good as the last one in does it matter.
    const asGood = await orderInSlices(places.filter(at => this.scores[at] === last), this.compare, signal)
    return [...better, ...asGood.slice(0, count - better.length)].map(at => this.found[at] ?? 0)
  }

  /** @returns an entry's root-relative path. */
  pathOf(entry: number): string {
    return entry < 0 ? this.folder(-entry).path : this.files.pathOf(entry)
  }

  /** @returns an entry that was found, as it is told of. */
  matchOf(entry: number): WorkspaceFileSearchMatch {
    const [name, lower, parent] = this.namesOf(entry)
    const ranges = this.queryIn(parent).ranges?.(name, lower)
    return { path: this.pathOf(entry), type: entry < 0 ? 'directory' : 'file', ...ranges === undefined ? {} : { ranges } }
  }

  private lookAtNext(): boolean {
    if (this.known !== undefined) {
      const entry = this.known[this.nextKnown]
      if (entry === undefined) return false
      this.nextKnown += 1
      this.lookAt(entry)
      return true
    }
    // Folders first, as whether a file is left out is asked of its folder.
    if (this.nextFolder < this.files.folders.length) {
      const at = this.nextFolder
      const { name, path, parent } = this.folder(at)
      this.isLeftOut[at] = (this.isLeftOut[parent] ?? false) || this.exclusions.excludes(name, () => path)
      this.nextFolder += 1
      if (!this.isLeftOut[at]) this.lookAt(-at)
      return true
    }
    if (this.nextFile >= this.files.names.length) return false
    const at = this.nextFile
    this.nextFile += 1
    if (this.exclusions.isEmpty || !this.isFileLeftOut(at)) this.lookAt(at)
    return true
  }

  private isFileLeftOut(at: number): boolean {
    return this.isLeftOut[this.files.folderOf[at] ?? 0] === true
      || this.exclusions.excludes(this.files.names[at] ?? '', () => this.files.pathOf(at))
  }

  private lookAt(entry: number): void {
    const letters = entry < 0 ? this.folder(-entry).letters : this.files.letters[entry] ?? 0
    if (!this.query.mayFind(letters)) return
    const [name, lower, parent] = this.namesOf(entry)
    const score = this.queryIn(parent).score(name, lower)
    if (score === undefined) return
    this.scores.push(score)
    const at = this.found.push(entry) - 1
    if (this.compare(at, this.bestAt) < 0) this.bestAt = at
  }

  /** The better first; those as good as each other by depth, then path. */
  private readonly compare = (firstAt: number, secondAt: number): number => {
    const byScore = (this.scores[secondAt] ?? 0) - (this.scores[firstAt] ?? 0)
    if (byScore !== 0) return byScore
    const [first, second] = [this.found[firstAt] ?? 0, this.found[secondAt] ?? 0]
    const byDepth = this.depthOf(first) - this.depthOf(second)
    if (byDepth !== 0) return byDepth
    return this.pathOf(first) < this.pathOf(second) ? -1 : 1
  }

  private namesOf(entry: number): readonly [name: string, lower: string, parent: number] {
    if (entry < 0) {
      const { name, lowerName, parent } = this.folder(-entry)
      return [name, lowerName, parent]
    }
    return [this.files.names[entry] ?? '', this.files.lowerNames[entry] ?? '', this.files.folderOf[entry] ?? 0]
  }

  private depthOf(entry: number): number {
    return entry < 0 ? this.folder(-entry).depth : this.folder(this.files.folderOf[entry] ?? 0).depth + 1
  }

  private queryIn(folder: number): FolderQuery {
    return this.queries[folder] ??= this.query.inFolder(this.folder(folder).lowerPath)
  }

  private folder(at: number): ListedFolder {
    return this.files.folders[at] as ListedFolder
  }
}

/**
 * Match names, or relative paths for queries containing `/`, without case, or as `matching` finds a file by its name.
 * Directories derive only from listed files; empty directories and links are absent. A listing under way is searched as
 * far as it is, and what else it lists is told of as it comes; a listing that fails rejects here with its reason.
 *
 * Which matches are told of depends on the listed files alone and not on when they came: all of them, or when there are
 * more than the cap, the best by how well they match, then depth, then path. The order they are told of in says nothing.
 * @param files - the listing.
 * @param spec - the query, what to leave out, and the cap.
 * @param signal - cancellation; rejection preserves its exact reason.
 * @returns the matches in pages, at least one.
 */
export async function* searchListed(files: ListedFiles, spec: SearchSpec, signal: AbortSignal): AsyncIterable<WorkspaceFileSearchFrame> {
  signal.throwIfAborted()
  const { exclusionsKey, maxResults, order } = spec
  const query = spec.matching === undefined ? new RunQuery(spec.query) : new NameQuery(spec.query, spec.matching)
  const before = lastAnswers.get(files)
  const isGoingOn = before !== undefined && before.exclusionsKey === exclusionsKey && query.continues(before.query)
  const scan = new Scan(files, query, spec.exclusions, isGoingOn ? before.found : undefined)
  const { found } = scan
  let toldCount = 0
  let toldAt = Number.NEGATIVE_INFINITY
  const frame = (entries: readonly number[], facts: Partial<WorkspaceFileSearchFrame> = {}): WorkspaceFileSearchFrame => ({
    matches: entries.map(entry => scan.matchOf(entry)),
    ...scan.best === undefined ? {} : { best: scan.pathOf(scan.best) },
    total: found.length, listed: files.names.length, revision: files.revision,
    truncated: found.length > maxResults, isCut: files.isCut, incomplete: files.isPartial, isLast: false, ...facts,
  })
  for (;;) {
    while (scan.advance()) await nextTurn(undefined, { signal })
    if (files.isWhole) break
    const page = found.slice(toldCount, Math.min(maxResults, toldCount + NEXT_PAGE_MATCHES))
    if (page.length > 0 && performance.now() - toldAt >= FRAME_GAP_MS) {
      toldCount += page.length
      toldAt = performance.now()
      yield frame(page)
    }
    await files.grown(signal)
  }
  lastAnswers.set(files, { query, exclusionsKey, found })
  // Those told of so far are the first that came, and not the best.
  const isStartingOver = found.length > maxResults && toldCount > 0
  let rest = found.length > maxResults ? await scan.bestOf(maxResults, signal) : found.slice(toldCount)
  let end = FIRST_PAGE_MATCHES
  if (rest.length > FIRST_PAGE_MATCHES && order !== undefined) {
    // What comes later than these is out of the reader's sight, who would see it push the rows about.
    const all = toldCount === 0 || isStartingOver ? rest : found
    const around = entriesAround(files, all, spec.matching === undefined ? undefined : scan.best, order)
    const [near, far] = [rest.filter(entry => around.has(entry)), rest.filter(entry => !around.has(entry))]
    rest = near.concat(far)
    end = Math.max(1, near.length)
  }
  let start = 0
  for (; ; end += NEXT_PAGE_MATCHES) {
    const isLast = end >= rest.length
    yield frame(rest.slice(start, end), { isLast, ...isStartingOver && start === 0 ? { startsOver: true } : {} })
    if (isLast) return
    start = end
    await nextTurn(undefined, { signal })
  }
}
