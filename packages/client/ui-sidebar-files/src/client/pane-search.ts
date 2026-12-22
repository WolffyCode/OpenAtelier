/**
 * One pane's search: it has the Host keep the files listed while the pane may search, runs one search at a time, and
 * gathers what comes into a tree. How much of it is drawn at once follows how long drawing takes, so that thousands of
 * matches leave the page to its reader.
 */
import type {
  WorkspaceDirectoryOrder, WorkspaceFileFilters, WorkspaceFileSearchFrame, WorkspaceFileSearchMatch, WorkspaceFileSearchRequest,
} from '@deepseek-ai/dsh-api-workspace-files/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { FoundTree } from './search-tree.ts'
import type { WorkspaceSearch } from './search-workspace.ts'
import { treeRootOf } from './workspace-tree.ts'

/** Where files are searched, and which. */
export interface SearchPlace {
  readonly sessionId: SessionId
  /** The directory the results are rooted at. */
  readonly root: string
  readonly filters: WorkspaceFileFilters
}

/** One search to run. */
export interface SearchRun extends SearchPlace, Pick<WorkspaceFileSearchRequest, 'query' | 'matching' | 'isListedAnew'> {
  /** The order of the tree the results are drawn as. */
  readonly order: WorkspaceDirectoryOrder
  /** The query is the one drawn already, and files changed: only what came or went is drawn. */
  readonly isAfterChange: boolean
}

/** Draws what a run found so far, or why it failed. */
export interface SearchDrawing {
  /**
   * @param run - the search.
   * @param found - its results so far.
   * @param frame - the last page of them.
   * @param isFirst - nothing of this search was drawn yet.
   */
  found(run: SearchRun, found: FoundTree, frame: WorkspaceFileSearchFrame, isFirst: boolean): void
  failed(run: SearchRun, error: unknown): void
}

/** How many entries the first drawing brings, and the least and the most any does. */
const DRAWN_AT_ONCE = { first: 1000, least: 1000, most: 4000 } as const
/** A drawing that took longer than the most brings fewer entries the next time, and one that took less than the least more. */
const DRAWING_MS = { least: 18, most: 32 } as const
/** A rule that is gone has the files listed anew; one that is typed goes with every letter, and this long after the last is waited. */
const RULES_SETTLE_MS = 400

/** Whether files were left out of a listing by a rule that is not among those of a search. */
function lacksRuleOf(filters: WorkspaceFileFilters, listed: WorkspaceFileFilters): boolean {
  return listed.excludedPaths.some(path => !filters.excludedPaths.includes(path))
}

/** Whether the files listed for some filters hold all that others ask for. */
function isCoveredBy(filters: WorkspaceFileFilters, listed: WorkspaceFileFilters): boolean {
  return filters.includeHidden === listed.includeHidden && filters.respectGitignore === listed.respectGitignore
    && !lacksRuleOf(filters, listed)
}

interface Listing {
  readonly place: SearchPlace
  readonly controller: AbortController
  /** The last listing the Host told of. */
  revision: number
}

interface Running {
  readonly run: SearchRun
  readonly controller: AbortController
}

/** Brings what a search found into the drawn tree, a part at a time, with a rest after each. */
class Growth {
  /** Everything told of is drawn, the last page included. */
  readonly whole: Promise<void>
  private readonly ending = Promise.withResolvers<undefined>()
  private coming: WorkspaceFileSearchMatch[] = []
  /** Gone before any more comes, as one entry may have become another by the same name. */
  private going: string[] = []
  private frame: WorkspaceFileSearchFrame | undefined
  private isDrawing = false
  private isFirst = true
  private size: number = DRAWN_AT_ONCE.first

  constructor(
    private readonly run: SearchRun, private readonly found: FoundTree, private readonly drawing: SearchDrawing,
    private readonly signal: AbortSignal,
  ) {
    this.whole = this.ending.promise.then(() => {})
    signal.addEventListener('abort', () => { this.ending.reject(signal.reason) }, { once: true })
    // Who gave the search up does not wait for it.
    this.whole.catch(() => {})
  }

  /** @param frame - another page. */
  add(frame: WorkspaceFileSearchFrame): void {
    this.frame = frame
    for (const match of frame.matches) this.coming.push(match)
    if (!this.isDrawing) this.draw()
  }

  /** @param frame - the last page. @param matches - all there are to be in the tree. */
  replace(frame: WorkspaceFileSearchFrame, matches: readonly WorkspaceFileSearchMatch[]): void {
    const { added, removed } = this.found.differenceTo(matches)
    this.frame = frame
    this.coming = [...added]
    this.going = [...removed]
    if (!this.isDrawing) this.draw()
  }

  private draw(): void {
    const { frame, signal } = this
    if (frame === undefined || signal.aborted) return
    this.isDrawing = true
    const started = performance.now()
    try {
      const removed = this.going.splice(0, this.size)
      this.found.remove(removed)
      this.found.add(this.coming.splice(0, this.size - removed.length))
      const isAll = this.coming.length + this.going.length === 0
      this.drawing.found(this.run, this.found, { ...frame, isLast: frame.isLast && isAll }, this.isFirst)
      this.isFirst = false
    } catch (error) {
      this.ending.reject(error)
      return
    }
    // The page draws at the end of this task, so the next one tells how long all of it took.
    setTimeout(() => { this.rest(frame, performance.now() - started) }, 0)
  }

  private rest(drawn: WorkspaceFileSearchFrame, took: number): void {
    if (took > DRAWING_MS.most) this.size = Math.max(DRAWN_AT_ONCE.least, Math.round(this.size * 0.7))
    else if (took < DRAWING_MS.least) this.size = Math.min(DRAWN_AT_ONCE.most, Math.round(this.size * 1.5))
    const isUpToDate = drawn === this.frame && this.coming.length + this.going.length === 0
    if (!isUpToDate) {
      setTimeout(() => { this.draw() }, took / 2)
      return
    }
    this.isDrawing = false
    if (drawn.isLast) this.ending.resolve(undefined)
  }
}

/** One pane's search. */
export class PaneSearch {
  private listing: Listing | undefined
  private running: Running | undefined
  /** The last search that came to its end, and the listing it looked through. */
  private ended: { readonly run: SearchRun; readonly revision: number; readonly found: FoundTree } | undefined
  private rulesSettledAt = 0

  /**
   * @param remote - the Host's search.
   * @param drawing - draws the results.
   */
  constructor(private readonly remote: WorkspaceSearch, private readonly drawing: SearchDrawing) {}

  /**
   * Have the files listed from now on, or no longer.
   * @param place - where a search is to be expected; one that a listing covers already changes nothing.
   */
  expect(place: SearchPlace | undefined): void {
    const { listing } = this
    if (place === undefined) {
      listing?.controller.abort()
      this.listing = undefined
      return
    }
    const isSamePlace = listing?.place.root === place.root && listing.place.sessionId === place.sessionId
    if (listing !== undefined && isSamePlace && isCoveredBy(place.filters, listing.place.filters)) return
    const next: Listing = { place, controller: new AbortController(), revision: 0 }
    this.listing = next
    void this.follow(next)
    listing?.controller.abort()
  }

  /**
   * Search in place of the search before.
   * @param asked - the search.
   */
  start(asked: SearchRun): void {
    this.running?.controller.abort()
    if (!asked.isAfterChange) this.ended = undefined
    // A search that had not come to its end has nothing to keep.
    const run = this.ended === undefined ? { ...asked, isAfterChange: false } : asked
    const running: Running = { run, controller: new AbortController() }
    this.running = running
    void this.carryOut(running)
  }

  /** End the search under way and forget the last one. */
  stop(): void {
    this.running?.controller.abort()
    this.running = undefined
    this.ended = undefined
  }

  private async follow(listing: Listing): Promise<void> {
    const { place: { sessionId, filters }, controller: { signal } } = listing
    try {
      for await (const { revision } of this.remote.keepListed(sessionId, filters, signal)) {
        listing.revision = revision
        this.catchUp()
      }
    } catch (error) {
      // A search says why files cannot be listed, and asks for another listing.
      void error
    }
    if (this.listing === listing) this.listing = undefined
  }

  /** Search again what was found in a listing that has a later one. */
  private catchUp(): void {
    const { ended, listing } = this
    if (this.running !== undefined || ended === undefined || listing === undefined || listing.revision <= ended.revision) return
    const { isListedAnew: _isListedAnew, ...run } = ended.run
    this.start({ ...run, isAfterChange: true })
  }

  private async carryOut(running: Running): Promise<void> {
    const { run, controller: { signal } } = running
    const { listing, rulesSettledAt } = this
    const now = performance.now()
    const isRuleGone = listing !== undefined && listing.place.root === run.root && lacksRuleOf(run.filters, listing.place.filters)
    if (isRuleGone) this.rulesSettledAt = now + RULES_SETTLE_MS
    try {
      if (isRuleGone && now < rulesSettledAt) await new Promise((resolve) => { setTimeout(resolve, RULES_SETTLE_MS) })
      if (signal.aborted) return
      this.expect(run)
      const found = this.ended?.found ?? new FoundTree(treeRootOf(run.root), run.order)
      const { revision } = await this.gather(run, found, signal)
      if (this.running !== running) return
      this.running = undefined
      this.ended = { run, revision, found }
      this.catchUp()
    } catch (error) {
      if (this.running !== running) return
      this.running = undefined
      this.drawing.failed(run, error)
    }
  }

  /** Draw the pages as they come. @returns the last one. */
  private async gather(run: SearchRun, found: FoundTree, signal: AbortSignal): Promise<WorkspaceFileSearchFrame> {
    const { sessionId, query, matching, isListedAnew, filters } = run
    const request: WorkspaceFileSearchRequest = {
      query, ...filters, ...matching === undefined ? {} : { matching }, ...isListedAnew === true ? { isListedAnew } : {},
    }
    const growth = new Growth(run, found, this.drawing, signal)
    /** All of the results, where they take the place of others. */
    let instead: WorkspaceFileSearchMatch[] | undefined = run.isAfterChange ? [] : undefined
    for await (const frame of this.remote.search(sessionId, request, signal)) {
      signal.throwIfAborted()
      if (frame.startsOver === true) instead = []
      if (instead === undefined) growth.add(frame)
      else instead = instead.concat(frame.matches)
      if (!frame.isLast) continue
      if (instead !== undefined) growth.replace(frame, instead)
      await growth.whole
      return frame
    }
    throw /* plain-error: the Host ends every search with its last page, so this is a defect there */ new Error('The search ended early')
  }
}
