/**
 * The listings searches look through, each kept while somebody asks for it and for a while after. A kept listing is made
 * anew in the background when files came or went, and searches go on in the old one until the new one is whole. As changes
 * can go unheard, it is made anew from time to time all the same while somebody holds it.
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
  /** What is at a root-relative path now; `other` for what no listing has: a link, or a folder with nothing in it. */
  kindOf(cwd: string, path: string, signal: AbortSignal): Promise<'file' | 'directory' | 'other' | undefined>
  /** A listing in the background failed, and the last one goes on being searched. */
  report(error: unknown): void
}

/** The times of `SearchLimits` a listing is kept by. */
export interface ListingTimes {
  readonly keptMs: number
  readonly relistGapMs: number
  readonly recheckMs: number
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
  /** List anew. @param signal - ends this caller's waiting alone. @returns the whole listing, the one before if nothing changed. */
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
  private recheckTimer: ReturnType<typeof setTimeout> | undefined
  private listedAt = 0
  private mayRelistAt = 0
  /** Something changed that the listing under way may have passed by already. */
  private isOutdatedMeanwhile = false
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
    if (this.holders === 1) this.recheckLater()
  }

  release(): void {
    this.holders -= 1
    if (this.holders > 0) return
    clearTimeout(this.recheckTimer)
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
    clearTimeout(this.recheckTimer)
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
    const heard = (path: string | undefined): void => { this.news.heard(path) }
    try {
      const stop = await this.source.watch(this.filters.cwd, heard, () => { heard(undefined) }, signal)
      if (signal.aborted) await stop()
      else signal.addEventListener('abort', () => { void stop().catch((error: unknown) => { this.source.report(error) }) }, { once: true })
    } catch (error) {
      // Not every filesystem can tell of changes, and the listing is made anew from time to time in any case.
      void error
    }
  }

  private relistSoon(): void {
    // A listing under way goes on to its end, or in a workspace that never rests none would.
    if (!this.files.isWhole || this.relisting !== undefined) this.isOutdatedMeanwhile = true
    else this.relistAfter(Math.max(0, this.mayRelistAt - performance.now()))
  }

  private relistAfter(ms: number): void {
    clearTimeout(this.relistTimer)
    this.relistTimer = setTimeout(() => { this.relistUnasked() }, ms)
    this.relistTimer.unref()
  }

  private relistUnasked(): void {
    this.relist().catch((error: unknown) => {
      if (this.lifetime.signal.aborted) return
      this.source.report(error)
      this.relistAfter(this.times.recheckMs)
    })
  }

  /** What went unheard is found by the next search after this long, and only while somebody may search. */
  private recheckLater(): void {
    clearTimeout(this.recheckTimer)
    // Of more files than are listed, others come every time, and nobody is served by that.
    if (this.holders === 0 || !this.files.isWhole || this.files.isCut) return
    const at = Math.max(this.listedAt + this.times.recheckMs, this.mayRelistAt)
    this.recheckTimer = setTimeout(() => { if (this.relisting === undefined) this.relistUnasked() }, Math.max(0, at - performance.now()))
    this.recheckTimer.unref()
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
      this.news.failed(this.files)
      throw error
    }
    this.relisting = undefined
    // Whoever drew what was found in the last one need not search again for the same.
    const isAnother = !this.files.isWhole || !files.isSameAs(this.files)
    if (isAnother) this.files = files
    this.listedIn(performance.now() - started)
    if (isAnother) {
      this.replaced.resolve()
      this.replaced = Promise.withResolvers()
    }
    return this.files
  }

  private listedIn(took: number): void {
    this.listedAt = performance.now()
    this.mayRelistAt = this.listedAt + Math.max(this.times.relistGapMs, took * GAP_PER_LISTING_TIME)
    this.news.listed(this.files)
    if (this.isOutdatedMeanwhile) {
      this.isOutdatedMeanwhile = false
      this.relistSoon()
    }
    this.recheckLater()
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
function holdsAllOf({ filters: kept, files }: KeptListing, asked: ListingFilters): boolean {
  // One that was cut lacks files that leaving out others makes room for.
  const isAlike = !files.isCut || asked.excludedPaths.every(path => kept.excludedPaths.includes(path))
  return isAlike && kept.cwd === asked.cwd && kept.includeHidden === asked.includeHidden && kept.respectGitignore === asked.respectGitignore
    && kept.excludedPaths.every(path => asked.excludedPaths.includes(path))
}

/** The one that knows most: whole, then latest. */
function bestOf(listings: readonly KeptListing[]): KeptListing | undefined {
  return listings.toSorted((first, second) => (
    Number(second.files.isWhole) - Number(first.files.isWhole) || second.files.revision - first.files.revision
  ))[0]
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
    const known = bestOf([...this.kept].filter(kept => holdsAllOf(kept, filters)))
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
