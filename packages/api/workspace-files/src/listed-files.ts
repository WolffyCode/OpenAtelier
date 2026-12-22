/** The files of a directory by the folders they are in, as they are listed, for searches to look through meanwhile. */
import { lowered } from '@deepseek-ai/dsh-util-text-search/file-names'

/** A folder with a file somewhere below it. */
export interface ListedFolder {
  /** Root-relative path, joined by `/`; empty for the root. */
  readonly path: string
  readonly lowerPath: string
  readonly name: string
  readonly lowerName: string
  /** Which folder it is in; the root is in itself. */
  readonly parent: number
  /** How many folders are above it; none for one right below the root. */
  readonly depth: number
}

const ROOT: ListedFolder = { path: '', lowerPath: '', name: '', lowerName: '', parent: 0, depth: -1 }

let revisions = 0

/** One listing. Files and folders are only ever added, and a folder comes before what is in it. */
export class ListedFiles {
  /** Higher than that of any listing begun before. */
  readonly revision = revisions += 1
  /** The root is the first. */
  readonly folders: ListedFolder[] = [ROOT]
  /** Each file's name; a file has the same place here, in {@link lowerNames} and in {@link folderOf}. */
  readonly names: string[] = []
  /** Each file's name in lower case. */
  readonly lowerNames: string[] = []
  /** Which of {@link folders} each file is in. */
  readonly folderOf: number[] = []
  /** There are more files than the cap, and those listed are some of them. */
  isCut = false
  /** Some of the directory could not be read. */
  isPartial = false
  private readonly placeOfFolder = new Map<string, number>([['', 0]])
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
    this.names.push(name)
    this.lowerNames.push(lowered(name))
    this.folderOf.push(this.folderAt(slash < 0 ? '' : path.slice(0, slash)))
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
   * Whether an entry is listed.
   * @param paths - root-relative paths.
   * @returns those that are.
   */
  listed(paths: readonly string[]): ReadonlySet<string> {
    const found = new Set(paths.filter(path => this.placeOfFolder.has(path)))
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
      if (namesIn.get(folder)?.has(name) === true) found.add(this.pathOf(at))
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
    const depth = (this.folders[parent] ?? ROOT).depth + 1
    this.folders.push({ path, lowerPath: lowered(path), name, lowerName: lowered(name), parent, depth })
    this.placeOfFolder.set(path, this.folders.length - 1)
    return this.folders.length - 1
  }

  private wake(): void {
    this.more?.resolve()
    this.more = undefined
  }
}
