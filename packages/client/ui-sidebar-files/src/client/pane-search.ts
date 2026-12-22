/**
 * One pane's search: it has the Host keep the files listed while the pane may search, runs one search at a time, and
 * gathers what comes into a tree. How much of it is drawn at once follows how long drawing takes, so that thousands of
 * matches leave the page to its reader.
 */
import type {
  WorkspaceDirectoryOrder, WorkspaceFileFilters, WorkspaceFileListingFrame, WorkspaceFileSearchFrame, WorkspaceFileSearchMatch,
  WorkspaceFileSearchRequest,
} from '@deepseek-ai/dsh-api-workspace-files/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { FoundTree, type FoundDifference } from './search-tree.ts'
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
export interface SearchRun extends SearchPlace, Pick<WorkspaceFileSearchRequest, 'query' | 'isByName' | 'isListedAnew'> {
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

/** How many entries are drawn at once at least, and in the first drawing. */
const DRAWN_AT_LEAST = 3000
/** A drawing that took longer than the most brings fewer entries the next time, and one that took less than the least more. */
const DRAWING_MS = { least: 20, most: 35 } as const
/** While more pages come, what came is drawn this often. The pages of files listed already all come sooner. */
const DRAWING_GAP_MS = 200
/** Entries are brought into the tree this long before the page has its turn, and this many before the clock is read. */
const TAKING_MS = 10
const TAKEN_AT_ONCE = 250
/** Some rules have the files listed anew; one that is typed goes with every letter, and this long after the last is waited. */
const RULES_SETTLE_MS = 400

/** Whether files were left out of a listing by a rule that is not among those of a search. */
function lacksRuleOf(filters: WorkspaceFileFilters, listed: WorkspaceFileFilters): boolean {
  return listed.excludedPaths.some(path => !filters.excludedPaths.includes(path))
}

interface Listing {
  readonly place: SearchPlace
  readonly controller: AbortController
  /** The last listing the Host told of. */
  told: WorkspaceFileListingFrame | undefined
}

function isOfSameKinds(filters: WorkspaceFileFilters, listed: WorkspaceFileFilters): boolean {
  return filters.includeHidden === listed.includeHidden && filters.respectGitignore === listed.respectGitignore
}

/** Whether the files listed hold all that a search asks for. */
function isCoveredBy({ root, sessionId, filters }: SearchPlace, { place, told }: Listing): boolean {
  const listed = place.filters
  if (place.root !== root || place.sessionId !== sessionId) return false
  // A listing that was cut lacks files that leaving out others makes room for.
  if (told?.isCut === true && lacksRuleOf(listed, filters)) return false
  return isOfSameKinds(filters, listed) && !lacksRuleOf(filters, listed)
}

interface Running {
  readonly run: SearchRun
  readonly controller: AbortController
}

/**
 * Brings what a search found into the drawn tree. The first page is drawn as it comes, as it holds what is in sight; the
 * rest is brought into the tree a slice at a time, and drawn all at once unless that would take too long.
 */
class Growth {
  /** Everything told of is drawn, the last page included. */
  readonly whole: Promise<void>
  private readonly ending = Promise.withResolvers<undefined>()
  private coming: WorkspaceFileSearchMatch[] = []
  private comingFrom = 0
  /** Gone before any more comes, as one entry may have become another by the same name. */
  private going: readonly string[] = []
  /** Set while what comes is to take the place of what is drawn. */
  private instead: FoundDifference | undefined
  private frame: WorkspaceFileSearchFrame | undefined
  private isFirst = true
  private isWorking = false
  /** Until it is time to draw, with nothing left to take; whatever comes ends it. */
  private waiting: ReturnType<typeof setTimeout> | undefined
  private undrawn = 0
  private drawnAt = 0
  private drawnFrame: WorkspaceFileSearchFrame | undefined
  private most = DRAWN_AT_LEAST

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
    if (this.instead === undefined) {
      for (const match of frame.matches) this.coming.push(match)
    } else {
      this.instead.take(frame.matches)
      if (!frame.isLast) return
      this.coming = this.instead.added
      this.going = this.instead.removed()
      this.instead = undefined
    }
    this.frame = frame
    this.workNow()
  }

  /** What comes from now on takes the place of all that came before, once it is whole. */
  startOver(): void {
    this.coming = []
    this.comingFrom = 0
    this.instead = this.found.difference()
  }

  private get isAllTaken(): boolean {
    return this.going.length === 0 && this.comingFrom === this.coming.length
  }

  private workNow(): void {
    if (this.isWorking && this.waiting === undefined) return
    clearTimeout(this.waiting)
    this.waiting = undefined
    this.work()
  }

  /** One turn: draw when it is time, or take some of what came. */
  private work(): void {
    if (this.signal.aborted) return
    this.isWorking = true
    const started = performance.now()
    try {
      const wasDue = this.isTimeToDraw(started)
      if (!wasDue) this.take(started + TAKING_MS)
      // Taking and drawing are a turn each, but for the first page, which nobody waits for longer than they must.
      if (wasDue || (this.isFirst && this.isTimeToDraw(started))) {
        this.draw(started)
        return
      }
    } catch (error) {
      this.ending.reject(error)
      return
    }
    if (!this.isAllTaken || this.isTimeToDraw(started)) {
      this.workAgain()
      return
    }
    this.waiting = setTimeout(() => { this.workNow() }, this.drawnAt + DRAWING_GAP_MS - started)
  }

  private workAgain(): void {
    const isIdle = this.isAllTaken && this.undrawn === 0 && this.drawnFrame === this.frame
    if (isIdle) {
      this.isWorking = false
      if (this.frame?.isLast === true) this.ending.resolve(undefined)
      return
    }
    setTimeout(() => { this.work() }, 0)
  }

  private take(until: number): void {
    do {
      if (this.going.length > 0) {
        this.found.remove(this.going.slice(0, TAKEN_AT_ONCE))
        this.undrawn += Math.min(TAKEN_AT_ONCE, this.going.length)
        this.going = this.going.slice(TAKEN_AT_ONCE)
        continue
      }
      const taken = this.coming.slice(this.comingFrom, this.comingFrom + TAKEN_AT_ONCE)
      this.found.add(taken)
      this.comingFrom += taken.length
      this.undrawn += taken.length
    } while (!this.isAllTaken && this.undrawn < this.most && performance.now() < until)
    if (!this.isAllTaken) return
    this.coming = []
    this.comingFrom = 0
  }

  private isTimeToDraw(now: number): boolean {
    const isUpToDate = this.undrawn === 0 && this.drawnFrame === this.frame
    if (isUpToDate) return false
    if (this.undrawn >= this.most) return true
    if (!this.isAllTaken) return false
    return this.isFirst || this.frame?.isLast === true || now - this.drawnAt >= DRAWING_GAP_MS
  }

  private draw(started: number): void {
    const { frame } = this
    if (frame === undefined) return
    this.drawing.found(this.run, this.found, { ...frame, isLast: frame.isLast && this.isAllTaken }, this.isFirst)
    this.isFirst = false
    this.undrawn = 0
    this.drawnAt = started
    this.drawnFrame = this.isAllTaken ? frame : undefined
    // The page draws at the end of this task, so the next one tells how long all of it took.
    setTimeout(() => {
      const took = performance.now() - started
      if (took > DRAWING_MS.most) this.most = Math.max(DRAWN_AT_LEAST, Math.round(this.most * DRAWING_MS.most / took))
      else if (took < DRAWING_MS.least) this.most *= 2
      this.workAgain()
    }, 0)
  }
}

/** One pane's search. */
export class PaneSearch {
  private listing: Listing | undefined
  private running: Running | undefined
  /**
   * The last search that came to its end, with the listing it looked through, and the last one told of before it began,
   * as the Host may answer from another it keeps.
   */
  private ended: {
    readonly run: SearchRun
    readonly searched: number
    readonly known: number | undefined
    readonly found: FoundTree
  } | undefined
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
    if (listing === undefined || !isCoveredBy(place, listing)) this.listFor(place)
  }

  /** Have the files listed for a place, in whichever of its listings the Host would search now. */
  private listFor(place: SearchPlace): void {
    const last = this.listing
    const next: Listing = { place, controller: new AbortController(), told: undefined }
    this.listing = next
    void this.follow(next)
    // Not before, or the Host would give up what the two have in common.
    last?.controller.abort()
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
      for await (const told of this.remote.keepListed(sessionId, filters, signal)) {
        listing.told = told
        this.catchUp()
      }
    } catch (error) {
      // A search says why files cannot be listed, and asks for another listing.
      void error
    }
    if (this.listing === listing) this.listing = undefined
  }

  /** Search again what was found when there is another listing since. */
  private catchUp(): void {
    const { ended, listing } = this
    if (this.running !== undefined || ended === undefined || listing === undefined) return
    // One that turned out to be cut may not do for the rules of this search.
    if (!isCoveredBy(ended.run, listing)) this.expect(ended.run)
    if (listing.told === undefined || listing.told.revision === ended.searched) return
    if (listing.told.revision === ended.known) {
      // Another listing answered, which may change while this one does not: that one is to be heard of from now on.
      this.ended = { ...ended, known: undefined }
      this.listFor(ended.run)
      return
    }
    const { isListedAnew: _isListedAnew, ...run } = ended.run
    this.start({ ...run, isAfterChange: true })
  }

  private async carryOut(running: Running): Promise<void> {
    const { run, controller: { signal } } = running
    const { listing, rulesSettledAt } = this
    const now = performance.now()
    const isAnotherRule = listing !== undefined && listing.place.root === run.root
      && isOfSameKinds(run.filters, listing.place.filters) && !isCoveredBy(run, listing)
    if (isAnotherRule) this.rulesSettledAt = now + RULES_SETTLE_MS
    try {
      if (isAnotherRule && now < rulesSettledAt) await new Promise((resolve) => { setTimeout(resolve, RULES_SETTLE_MS) })
      if (signal.aborted) return
      this.expect(run)
      const known = this.listing?.told?.revision
      const found = this.ended?.found ?? new FoundTree(treeRootOf(run.root), run.order)
      const { revision } = await this.gather(run, found, signal)
      if (this.running !== running) return
      this.running = undefined
      this.ended = { run, searched: revision, known, found }
      this.catchUp()
    } catch (error) {
      if (this.running !== running) return
      this.running = undefined
      this.drawing.failed(run, error)
    }
  }

  /** Draw the pages as they come. @returns the last one. */
  private async gather(run: SearchRun, found: FoundTree, signal: AbortSignal): Promise<WorkspaceFileSearchFrame> {
    const { sessionId, query, isByName, order, isListedAnew, filters } = run
    const request: WorkspaceFileSearchRequest = {
      query, order, ...filters, ...isByName === true ? { isByName } : {}, ...isListedAnew === true ? { isListedAnew } : {},
    }
    const growth = new Growth(run, found, this.drawing, signal)
    if (run.isAfterChange) growth.startOver()
    for await (const frame of this.remote.search(sessionId, request, signal)) {
      signal.throwIfAborted()
      if (frame.startsOver === true) growth.startOver()
      growth.add(frame)
      if (!frame.isLast) continue
      await growth.whole
      return frame
    }
    throw /* plain-error: the Host ends every search with its last page, so this is a defect there */ new Error('The search ended early')
  }
}
