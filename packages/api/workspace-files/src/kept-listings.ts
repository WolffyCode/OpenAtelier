/**
 * The listings searches look through, each kept while somebody asks for it and for a while after. A kept listing is made
 * anew in the background when files came or went, and searches go on in the old one until the new one is whole.
 */
import { PathExclusions } from './excluded-paths.ts'
import { ListedFiles } from './listed-files.ts'
import { ListingNews } from './listing-news.ts'
import type { ListingFilters } from './search-listing.ts'

/** How the listings of one filesystem are made and kept up to date. */
export interface ListingSource {
  /** List the files, as `listFiles` does. */
  list(filters: ListingFilters, files: ListedFiles, signal: AbortSignal): Promise<void>
  /**
   * Hear of entries that come and go below a directory. Rejects where that cannot be told.
   * @param changed - called with the root-relative path of each, or undefined for any of them.
   * @param failed - called when watching ended by itself.
   */
  watch(
    cwd: string, changed: (path: string | undefined) => void, failed: (error: Error) => void, signal: AbortSignal,
  ): Promise<() => Promise<void>>
  /** What is at a root-relative path now. */
  kindOf(cwd: string, path: string, signal: AbortSignal): Promise<'file' | 'directory' | 'other' | undefined>
  /** A listing in the background failed, and the last one goes on being searched. */
  report(error: unknown): void
}

/** The times of `SearchLimits` a listing is kept by. */
export interface ListingTimes {
  readonly keptMs: number
  readonly relistGapMs: number
  readonly unwatchedRelistMs: number
}

/** A workspace that takes long to list is listed the more seldom: at least this many times as long is between two. */
const GAP_PER_LISTING_TIME = 10

/** A listing in somebody's use. */
export interface HeldListing {
  /** What a search for the filters asked for has to leave out of this listing. */
  readonly exclusions: PathExclusions
  readonly exclusionsKey: string
  /** The listing to search now, which may be under way. */
  readonly files: ListedFiles
  /** A listing begun after this one was taken. @param signal - ends this caller's waiting alone. @returns it, whole. */
  listedAnew(signal: AbortSignal): Promise<ListedFiles>
  /** Wait for a whole listing. @param after - the revision already known. @param signal - ends the waiting. @returns a later one. */
  next(after: number, signal: AbortSignal): Promise<ListedFiles>
  release(): void
}

class KeptListing {
  files = new ListedFiles()
  holders = 0
  private readonly lifetime = new AbortController()
  private relisting: { readonly controller: AbortController; readonly done: Promise<ListedFiles> } | undefined
  private replaced = Promise.withResolvers<void>()
  private relistTimer: ReturnType<typeof setTimeout> | undefined
  private endTimer: ReturnType<typeof setTimeout> | undefined
  private mayRelistAt = 0
  /** Something changed that the listing under way may have passed by already. */
  private isOutdatedMeanwhile = false
  /** Changes go unheard, so the workspace is listed again from time to time. */
  private isUnwatched = false
  private readonly news: ListingNews

  constructor(
    readonly filters: ListingFilters, private readonly source: ListingSource, private readonly times: ListingTimes,
    private readonly gone: (listing: KeptListing) => void,
  ) {
    const { signal } = this.lifetime
    this.news = new ListingNews(filters, path => source.kindOf(filters.cwd, path, signal), () => { this.relistSoon() })
    void this.begin()
    void this.watch()
  }

  hold(): void {
    this.holders += 1
    clearTimeout(this.endTimer)
  }

  release(): void {
    this.holders -= 1
    if (this.holders > 0) return
    if (!this.files.isWhole || this.times.keptMs === 0) {
      this.end()
      return
    }
    this.endTimer = setTimeout(() => { this.end() }, this.times.keptMs)
    this.endTimer.unref()
  }

  end(): void {
    clearTimeout(this.endTimer)
    clearTimeout(this.relistTimer)
    this.news.end()
    this.lifetime.abort(/* plain-error: a cancellation reason, told only when the service goes */ new Error('The listing is no longer kept'))
    this.relisting?.controller.abort(this.lifetime.signal.reason)
    this.gone(this)
  }

  async listedAnew(signal: AbortSignal): Promise<ListedFiles> {
    // What is under way may already have passed by what changed.
    return await untilAborted(this.relist(), signal)
  }

  async next(after: number, signal: AbortSignal): Promise<ListedFiles> {
    const either = AbortSignal.any([signal, this.lifetime.signal])
    while (!this.files.isWhole || this.files.revision <= after) {
      if (this.files.isWhole) await untilAborted(this.replaced.promise, either)
      else await this.files.grown(either)
    }
    return this.files
  }

  private async begin(): Promise<void> {
    const { files } = this
    const started = performance.now()
    try {
      await this.source.list(this.filters, files, this.lifetime.signal)
      // Somebody who asked for a later one may have it already.
      if (this.files === files) this.listedIn(performance.now() - started)
    } catch (error) {
      // Whoever searches it hears why, and the next search lists anew.
      files.fail(error)
      if (this.files === files) this.end()
    }
  }

  private async watch(): Promise<void> {
    const { signal } = this.lifetime
    const unwatched = (): void => {
      this.isUnwatched = true
      if (this.files.isWhole) this.relistAfter(this.times.unwatchedRelistMs)
    }
    try {
      const stop = await this.source.watch(this.filters.cwd, (path) => { this.news.heard(path) }, unwatched, signal)
      if (signal.aborted) await stop()
      else signal.addEventListener('abort', () => { void stop().catch((error: unknown) => { this.source.report(error) }) }, { once: true })
    } catch (error) {
      // Not every filesystem can tell of changes, and one that cannot is looked at from time to time.
      void error
      if (!signal.aborted) unwatched()
    }
  }

  private relistSoon(): void {
    // A listing under way goes on to its end, or in a workspace that never rests none would.
    if (!this.files.isWhole || this.relisting !== undefined) this.isOutdatedMeanwhile = true
    else this.relistAfter(Math.max(0, this.mayRelistAt - performance.now()))
  }

  private relistAfter(ms: number): void {
    clearTimeout(this.relistTimer)
    this.relistTimer = setTimeout(() => {
      this.relist().catch((error: unknown) => {
        if (this.lifetime.signal.aborted) return
        this.source.report(error)
        this.relistAfter(this.times.unwatchedRelistMs)
      })
    }, ms)
    this.relistTimer.unref()
  }

  private relist(): Promise<ListedFiles> {
    clearTimeout(this.relistTimer)
    const last = this.relisting
    const controller = new AbortController()
    const done = this.listAgain(controller)
    this.relisting = { controller, done }
    // Whoever waited for the last one gets this one, which is later still.
    last?.controller.abort(new Superseded(done))
    return done
  }

  private async listAgain(controller: AbortController): Promise<ListedFiles> {
    const files = new ListedFiles()
    const started = performance.now()
    this.news.listingBegins()
    try {
      await this.source.list(this.filters, files, AbortSignal.any([this.lifetime.signal, controller.signal]))
    } catch (error) {
      if (error instanceof Superseded) return await error.by
      this.relisting = undefined
      this.news.listed(this.files)
      throw error
    }
    this.relisting = undefined
    this.files = files
    this.listedIn(performance.now() - started)
    this.replaced.resolve()
    this.replaced = Promise.withResolvers()
    return files
  }

  private listedIn(took: number): void {
    this.mayRelistAt = performance.now() + Math.max(this.times.relistGapMs, took * GAP_PER_LISTING_TIME)
    this.news.listed(this.files)
    if (this.isOutdatedMeanwhile) {
      this.isOutdatedMeanwhile = false
      this.relistSoon()
    } else if (this.isUnwatched) this.relistAfter(this.times.unwatchedRelistMs)
  }
}

/** Why a listing ends for a later one. */
class Superseded extends /* plain-error: a cancellation reason that never leaves this module */ Error {
  constructor(readonly by: Promise<ListedFiles>) {
    super('A later listing replaces this one')
  }
}

async function untilAborted<Value>(promise: Promise<Value>, signal: AbortSignal): Promise<Value> {
  signal.throwIfAborted()
  const stopped = Promise.withResolvers<never>()
  const stop = (): void => { stopped.reject(signal.reason) }
  signal.addEventListener('abort', stop, { once: true })
  try {
    return await Promise.race([promise, stopped.promise])
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

/** Whether a listing holds every file another would, whose filters leave out the same or more. */
function holdsAllOf(kept: ListingFilters, asked: ListingFilters): boolean {
  return kept.cwd === asked.cwd && kept.includeHidden === asked.includeHidden && kept.respectGitignore === asked.respectGitignore
    && kept.excludedPaths.every(path => asked.excludedPaths.includes(path))
}

/** The listings of one filesystem. */
export class KeptListings {
  private readonly kept = new Set<KeptListing>()

  /**
   * @param source - lists files and tells of changes.
   * @param times - how long listings are kept, and how often they are made anew.
   */
  constructor(private readonly source: ListingSource, private readonly times: ListingTimes) {}

  /** End every listing. */
  dispose(): void {
    for (const listing of [...this.kept]) listing.end()
  }

  /**
   * Take a listing for some filters: one that is kept, when all it lacks is left out by them too, or a new one.
   * @param filters - which files of which directory.
   * @returns the listing, until it is released.
   */
  hold(filters: ListingFilters): HeldListing {
    const fitting = [...this.kept].filter(({ filters: kept }) => holdsAllOf(kept, filters))
    const known = fitting.find(({ files }) => files.isWhole) ?? fitting[0]
    const listing = known ?? this.start(filters)
    listing.hold()
    const exclusions = filters.excludedPaths.filter(path => !listing.filters.excludedPaths.includes(path))
    let isHeld = true
    return {
      exclusions: new PathExclusions(exclusions),
      exclusionsKey: JSON.stringify(exclusions),
      get files() { return listing.files },
      listedAnew: signal => known === undefined ? listing.next(0, signal) : listing.listedAnew(signal),
      next: (after, signal) => listing.next(after, signal),
      release: () => {
        if (!isHeld) return
        isHeld = false
        listing.release()
      },
    }
  }

  private start(filters: ListingFilters): KeptListing {
    // Two listings of one large directory are not kept side by side when nobody asks for the first any more.
    for (const other of [...this.kept]) if (other.holders === 0 && other.filters.cwd === filters.cwd) other.end()
    const listing = new KeptListing(filters, this.source, this.times, (gone) => { this.kept.delete(gone) })
    this.kept.add(listing)
    return listing
  }
}
