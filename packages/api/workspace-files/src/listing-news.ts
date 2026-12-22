/** Which changes below a listed directory make its listing out of date. */
import { PathExclusions } from './excluded-paths.ts'
import type { ListedFiles } from './listed-files.ts'
import { NEVER_SEARCHED_NAMES } from './never-listed.ts'
import type { ListingFilters } from './search-listing.ts'

/** Changes come in bursts, and are looked at together. */
const BURST_MS = 200
/** More changes at once than this are not looked at one by one. */
const LOOKED_AT_MOST = 500
/** Builds make new names for ever, and forgetting the ignored ones costs one listing. */
const IGNORED_AT_MOST = 10_000
/** The files whose rules ripgrep leaves others out by. */
const IGNORE_FILES = new Set(['.gitignore', '.ignore', '.rgignore'])

/**
 * Hears of changes and tells when the listing misses a file, or has one that is gone. What a program writes into files,
 * and files that no listing has because they are ignored, make none out of date.
 */
export class ListingNews {
  private readonly exclusions: PathExclusions
  private heardPaths = new Set<string>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private files: ListedFiles | undefined
  /** Files that are there and were found missing before the listing now begun, or the last one. */
  private missing = new Set<string>()
  /** Those a listing since left out, as ripgrep's ignore rules do. */
  private ignored = new Set<string>()
  private isEnded = false

  /**
   * @param filters - what is listed.
   * @param kindOf - what is at a root-relative path now.
   * @param outOfDate - called when the listing no longer is what it would be now.
   */
  constructor(
    private readonly filters: ListingFilters,
    private readonly kindOf: (path: string) => Promise<'file' | 'directory' | 'other' | undefined>,
    private readonly outOfDate: () => void,
  ) {
    this.exclusions = new PathExclusions([...NEVER_SEARCHED_NAMES, ...filters.excludedPaths])
  }

  /** Tell of nothing any more. */
  end(): void {
    this.isEnded = true
    clearTimeout(this.timer)
  }

  /**
   * Something changed.
   * @param path - its root-relative path; undefined for anything.
   */
  heard(path: string | undefined): void {
    if (this.isEnded) return
    if (path === undefined) {
      this.outOfDate()
      return
    }
    if (this.exclusions.excludesWithin(path) || this.ignored.has(path)) return
    const names = path.split('/')
    if (this.filters.respectGitignore && IGNORE_FILES.has(names.at(-1) ?? '')) {
      this.ignored.clear()
      this.outOfDate()
      return
    }
    if (!this.filters.includeHidden && names.some(name => name.startsWith('.'))) return
    this.heardPaths.add(path)
    this.lookSoon()
  }

  /** A listing begins, which will have what is there now. */
  listingBegins(): void {
    this.files = undefined
  }

  /**
   * A listing came to its end.
   * @param files - what changes are held against from now on.
   */
  listed(files: ListedFiles): void {
    this.files = files
    if (this.ignored.size > IGNORED_AT_MOST) this.ignored.clear()
    const listed = files.listed([...this.missing])
    for (const path of this.missing) if (!listed.has(path)) this.ignored.add(path)
    this.missing.clear()
    if (this.heardPaths.size > 0) this.lookSoon()
  }

  private lookSoon(): void {
    // Without a listing to hold them against, they wait for the one under way.
    if (this.files === undefined || this.timer !== undefined) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.look()
    }, BURST_MS)
    this.timer.unref()
  }

  private async look(): Promise<void> {
    const { files } = this
    if (files === undefined || this.isEnded) return
    const paths = [...this.heardPaths]
    this.heardPaths = new Set()
    if (paths.length > LOOKED_AT_MOST) {
      this.outOfDate()
      return
    }
    const listed = files.listed(paths)
    const kinds = await Promise.all(paths.map(path => this.kindOf(path).catch((error: unknown) => {
      // It cannot be looked at, so nothing says that the listing has it wrong.
      void error
      return listed.has(path) ? 'file' as const : undefined
    })))
    if (this.files !== files) {
      // Another listing began meanwhile, and these are held against it.
      for (const path of paths) this.heardPaths.add(path)
      this.lookSoon()
      return
    }
    let isOutOfDate = false
    for (const [at, path] of paths.entries()) {
      if ((kinds[at] !== undefined) === listed.has(path)) continue
      isOutOfDate = true
      if (kinds[at] === 'file') this.missing.add(path)
    }
    if (isOutOfDate) this.outOfDate()
  }
}
