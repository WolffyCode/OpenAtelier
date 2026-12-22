/** The files of a directory by the folders they are in, as they are listed, for searches to look through meanwhile. */
import { lettersOf, lowered } from '@deepseek-ai/dsh-util-text-search/file-names'

/** A folder with a file somewhere below it. */
export interface ListedFolder {
  /** Root-relative path, joined by `/`; empty for the root. */
  readonly path: string
  readonly lowerPath: string
  readonly name: string
  readonly lowerName: string
  /** What `lettersOf` says of the name. */
  readonly letters: number
  /** Which folder it is in; the root is in itself. */
  readonly parent: number
  /** How many folders are above it; none for one right below the root. */
  readonly depth: number
}

/** Two hashes, as one alone would sooner or later take two listings of a hundred thousand files for the same. */
type Hashes = readonly [number, number]

const HASH_START: Hashes = [0x811C9DC5, 0x9E3779B9]

/** Goes on from the hashes of what comes before a text. */
function hashesOf(text: string, [first, second]: Hashes): Hashes {
  let [a, b] = [first, second]
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at)
    a = Math.imul(a ^ code, 0x01000193)
    b = Math.imul(b + code, 0x5BD1E995)
    b ^= b >>> 15
  }
  return [a ^ (a >>> 13), b]
}

const ROOT: ListedFolder = { path: '', lowerPath: '', name: '', lowerName: '', letters: 0, parent: 0, depth: -1 }

// From the clock, so that a listing of a Host that was started again is not taken for one of before.
let revisions = Date.now()

/** One listing. Files and folders are only ever added, and a folder comes before what is in it. */
export class ListedFiles {
  /** Higher than that of any listing begun before. */
  readonly revision = revisions += 1
  /** The root is the first. */
  readonly folders: ListedFolder[] = [ROOT]
  /** Each file's name; a file has the same place in the lists below. */
  readonly names: string[] = []
  /** Each file's name in lower case. */
  readonly lowerNames: string[] = []
  /** What `lettersOf` says of each file's name. */
  readonly letters: number[] = []
  /** Which of {@link folders} each file is in. */
  readonly folderOf: number[] = []
  /** There are more files than the cap, and those listed are some of them. */
  isCut = false
  /** Some of the directory could not be read. */
  isPartial = false
  private readonly placeOfFolder = new Map<string, number>([['', 0]])
  private readonly hashesOfFolder: Hashes[] = [HASH_START]
  /** Those of all the files added up, which their order does not change. */
  private hashes: Hashes = [0, 0]
  private lastFolder = { path: '', at: 0 }
  private more: PromiseWithResolvers<void> | undefined
  private outcome: { readonly error?: unknown } | undefined

  /** Every file is there, or as many as the cap lets in. */
  get isWhole(): boolean {
    return this.outcome !== undefined && !('error' in this.outcome)
  }

  /**
   * Take one more file.
   * @param path - its root-relative path, joined by `/`.
   */
  add(path: string): void {
    const slash = path.lastIndexOf('/')
    const name = path.slice(slash + 1)
    const folder = this.folderAt(slash < 0 ? '' : path.slice(0, slash))
    this.names.push(name)
    const lowerName = lowered(name)
    this.lowerNames.push(lowerName)
    this.letters.push(lettersOf(lowerName))
    this.folderOf.push(folder)
    const [first, second] = hashesOf(name, this.hashesOfFolder[folder] ?? HASH_START)
    this.hashes = [(this.hashes[0] + first) | 0, (this.hashes[1] + second) | 0]
    this.wake()
  }

  /**
   * The listing came to its end.
   * @param facts - what it could not do.
   */
  end(facts: Pick<ListedFiles, 'isCut' | 'isPartial'>): void {
    this.isCut = facts.isCut
    this.isPartial = facts.isPartial
    this.outcome = {}
    this.wake()
  }

  /**
   * The listing failed, and whoever waits for more hears of it.
   * @param error - why.
   */
  fail(error: unknown): void {
    this.outcome = { error }
    this.wake()
  }

  /**
   * Wait until there is more than now, or the end.
   * @param signal - ends this caller's waiting alone.
   */
  async grown(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    if (this.outcome === undefined) {
      this.more ??= Promise.withResolvers()
      const stopped = Promise.withResolvers<never>()
      const stop = (): void => { stopped.reject(signal.reason) }
      signal.addEventListener('abort', stop, { once: true })
      try {
        await Promise.race([this.more.promise, stopped.promise])
      } finally {
        signal.removeEventListener('abort', stop)
      }
    }
    if (this.outcome !== undefined && 'error' in this.outcome) throw this.outcome.error
  }

  /**
   * Whether a whole listing holds the same files as another, whatever order they came in.
   * @param other - the other one, whole too.
   * @returns true when a search of either finds the same.
   */
  isSameAs(other: ListedFiles): boolean {
    return this.names.length === other.names.length && this.hashes[0] === other.hashes[0] && this.hashes[1] === other.hashes[1]
      && this.isCut === other.isCut && this.isPartial === other.isPartial
  }

  /**
   * What entries are listed as.
   * @param paths - root-relative paths.
   * @returns the kind of each that is listed.
   */
  listed(paths: readonly string[]): ReadonlyMap<string, 'file' | 'directory'> {
    const found = new Map<string, 'file' | 'directory'>()
    for (const path of paths) if (this.placeOfFolder.has(path)) found.set(path, 'directory')
    const namesIn = new Map<number, Set<string>>()
    for (const path of paths) {
      const slash = path.lastIndexOf('/')
      const folder = this.placeOfFolder.get(path.slice(0, Math.max(0, slash)))
      if (folder === undefined) continue
      const names = namesIn.get(folder) ?? new Set()
      namesIn.set(folder, names.add(path.slice(slash + 1)))
    }
    if (namesIn.size === 0) return found
    for (const [at, folder] of this.folderOf.entries()) {
      const name = this.names[at] ?? ''
      if (namesIn.get(folder)?.has(name) === true) found.set(this.pathOf(at), 'file')
    }
    return found
  }

  /**
   * A file's path.
   * @param at - its place.
   * @returns the root-relative path, joined by `/`.
   */
  pathOf(at: number): string {
    const folder = this.folders[this.folderOf[at] ?? 0] ?? ROOT
    const name = this.names[at] ?? ''
    return folder.path === '' ? name : `${folder.path}/${name}`
  }

  private folderAt(path: string): number {
    // Files of one folder mostly come one after another.
    if (path === this.lastFolder.path) return this.lastFolder.at
    const at = this.placeOfFolder.get(path) ?? this.addFolder(path)
    this.lastFolder = { path, at }
    return at
  }

  private addFolder(path: string): number {
    const slash = path.lastIndexOf('/')
    const above = path.slice(0, Math.max(0, slash))
    const parent = this.placeOfFolder.get(above) ?? this.addFolder(above)
    const name = path.slice(slash + 1)
    const lowerName = lowered(name)
    const depth = (this.folders[parent] ?? ROOT).depth + 1
    this.folders.push({ path, lowerPath: lowered(path), name, lowerName, letters: lettersOf(lowerName), parent, depth })
    this.hashesOfFolder.push(hashesOf(`${path}/`, HASH_START))
    this.placeOfFolder.set(path, this.folders.length - 1)
    return this.folders.length - 1
  }

  private wake(): void {
    this.more?.resolve()
    this.more = undefined
  }
}
