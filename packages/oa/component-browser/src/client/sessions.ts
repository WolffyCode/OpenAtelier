/**
 * The browser sessions of the canvas tabs: the model behind `ctx.browser` and behind each tab's view. One session per tab,
 * living longer than the tab's body: it keeps the tab's navigation record, answers the commands and publishes the tab's
 * snapshot. A page (an iframe, or a desktop guest) is attached to a session only while a body is mounted, because a page
 * cannot live without its place in the document.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CanvasComponentInfo, CardId, ComponentId } from '@openatelier/canvas/client/contract'
import { derived, ValueSource } from '@openatelier/canvas/client/observable'
import type {
  BrowserAddressFailure, BrowserCommandRejection, BrowserCommandResult, BrowserKind, BrowserTabSnapshot, BrowserTabState,
  BrowserTarget,
} from '../contract.ts'
import { BrowserNavigation } from './kernel/BrowserNavigation.ts'
import { currentBrowserTarget } from './kernel/BrowserPersistence.ts'
import type { BrowserPage, BrowserPageFactory } from './kernel/BrowserPage.ts'
import { parseBrowserAddress } from './kernel/url.ts'
import { browserStateSchema } from './state.ts'

const DONE: BrowserCommandResult = { status: 'done' }

/** What a mounted body gives its tab's session while it is mounted. */
export interface BodyAttachment {
  /** The id of the element the page is shown in. */
  readonly viewportId: string
  /** Aborted when the body unmounts. */
  readonly signal: AbortSignal
  /** The canvas's write entry for the tab's state; only a mounted body holds it. */
  readonly setState: CanvasComponentInfo<BrowserKind>['actions']['setState']
}

/** The record a tab begins with, or the rule that refused its address. */
export type BeginResult = BrowserTabState | { readonly failure: BrowserAddressFailure }

/** What one session needs from around it. */
export interface BrowserSessionOptions {
  readonly tabId: ComponentId
  /** The tab's record as the canvas has it when the session is made. */
  readonly initial: BrowserTabState
  /** The origin of the application document: the browser refuses to show it inside a tab. */
  readonly applicationOrigin: () => string | undefined
  /** The tab's record as the canvas has it now; undefined once the tab is gone. */
  readonly readRecord: () => BrowserTabState | undefined
  /** Whether this window showed the tab's page earlier in this run. */
  readonly hasShownInRun: () => boolean
  /** Says this window showed the tab's page. */
  readonly noteShown: () => void
  /** A guest page asked for a new tab at an address. */
  readonly openRequested: (url: string) => void
}

function refused(reason: BrowserCommandRejection): BrowserCommandResult {
  return { status: 'rejected', reason }
}

/**
 * The snapshot of a tab whose page is not shown: what its record says, without a page's live state.
 * @param tabId - the tab.
 * @param record - its record.
 * @returns the snapshot.
 */
function idleSnapshot(tabId: ComponentId, record: BrowserTabState): BrowserTabSnapshot {
  const target = currentBrowserTarget(record)
  return {
    tabId,
    url: target?.url,
    title: target?.title ?? '',
    address: target === undefined ? 'empty' : 'requested',
    isLoading: false,
    canGoBack: BrowserNavigation.canGoBack(record),
    canGoForward: BrowserNavigation.canGoForward(record),
    isAttached: false,
    error: undefined,
    sandboxEnabled: undefined,
    hasAcceptedCertificate: false,
    restoreTarget: undefined,
    addressFailure: undefined,
    isRevocationUnsaved: false,
    addressRevision: 0,
  }
}

/** Whether two snapshots say the same thing, so a subscriber hears only real changes. */
function sameSnapshot(left: BrowserTabSnapshot, right: BrowserTabSnapshot): boolean {
  const isSameAddress = left.tabId === right.tabId && left.url === right.url && left.title === right.title
    && left.address === right.address
  const isSamePage = left.isLoading === right.isLoading && left.canGoBack === right.canGoBack
    && left.canGoForward === right.canGoForward && left.isAttached === right.isAttached && left.error === right.error
    && left.sandboxEnabled === right.sandboxEnabled && left.hasAcceptedCertificate === right.hasAcceptedCertificate
  const isSameAsks = left.restoreTarget === right.restoreTarget && left.addressFailure === right.addressFailure
    && left.isRevocationUnsaved === right.isRevocationUnsaved && left.addressRevision === right.addressRevision
  return isSameAddress && isSamePage && isSameAsks
}

/** One browser tab's model: its record, its commands, and its page while a body shows it. */
export class BrowserSession implements HostObservable<BrowserTabSnapshot> {
  private readonly store: ValueSource<BrowserTabSnapshot>
  /** The record the kernel reported last. */
  private record: BrowserTabState
  /** The record the canvas took last; it differs from `record` while a save was not taken. */
  private savedRecord: BrowserTabState
  private page: BrowserPage | undefined
  private attachment: BodyAttachment | undefined
  private hide: (() => void) | undefined
  private stopFrame: (() => void) | undefined
  private detachOnAbort: (() => void) | undefined
  private writes: Promise<void> = Promise.resolve()
  private addressFailure: BrowserAddressFailure | undefined
  private isRevocationUnsaved = false
  private addressRevision = 0
  private isDisposed = false

  /** @param options - the tab, its record and what the session needs from around it. */
  constructor(private readonly options: BrowserSessionOptions) {
    this.record = options.initial
    this.savedRecord = options.initial
    this.store = new ValueSource(idleSnapshot(options.tabId, options.initial), sameSnapshot)
  }

  /** @returns the tab's snapshot. */
  readonly getSnapshot = (): BrowserTabSnapshot => this.store.getSnapshot()
  /** @param listener - called after each change. @returns the unsubscribe. */
  readonly subscribe = (listener: () => void): (() => void) => this.store.subscribe(listener)

  /**
   * Show the tab's page in a mounted body until the body is gone. The page carries out what was asked of the tab while it
   * had none.
   * @param attachment - what the body gives: its viewport, its lifetime and the canvas's write entry.
   * @param createPage - makes the page for this attachment.
   * @returns detaches the page; the body's signal does the same.
   */
  attach(attachment: BodyAttachment, createPage: BrowserPageFactory): () => void {
    this.detach()
    if (this.isDisposed) return () => {}
    this.takeStoredRecord()
    const page = createPage({
      initial: this.record,
      persist: (state) => { this.remember(state) },
      openRequested: (value) => { this.openRequested(value) },
    })
    this.page = page
    this.attachment = attachment
    const detach = (): void => { this.release(page) }
    try {
      this.stopFrame = page.frame.subscribe(() => { this.followFrame() })
      this.hide = page.presentation.mount(attachment.viewportId)
    } catch (error) {
      this.release(page)
      throw error
    }
    attachment.signal.addEventListener('abort', detach, { once: true })
    this.detachOnAbort = detach
    this.save(this.record)
    this.resume()
    this.followFrame()
    return detach
  }

  /**
   * Have the page show an address.
   * @param value - the address, as the address bar takes it.
   * @returns whether the tab took it.
   */
  navigate(value: string): BrowserCommandResult {
    if (this.isDisposed) return refused('missing-tab')
    const failure = this.showAddress(value)
    return failure === undefined ? DONE : refused(failure)
  }

  /** Move the page back through its history. */
  goBack(): BrowserCommandResult {
    if (this.isDisposed) return refused('missing-tab')
    if (this.page === undefined) return this.askWithoutPage(navigation => navigation.back())
    if (!this.page.frame.getSnapshot().canGoBack) return refused('unavailable')
    this.command((page) => { page.frame.goBack() })
    return DONE
  }

  /** Move the page forward through its history. */
  goForward(): BrowserCommandResult {
    if (this.isDisposed) return refused('missing-tab')
    if (this.page === undefined) return this.askWithoutPage(navigation => navigation.forward())
    if (!this.page.frame.getSnapshot().canGoForward) return refused('unavailable')
    this.command((page) => { page.frame.goForward() })
    return DONE
  }

  /** Load the address again; a tab that only offers a saved address loads that one, and a blank tab has none. */
  reload(): BrowserCommandResult {
    if (this.isDisposed) return refused('missing-tab')
    if (this.page === undefined) return this.askWithoutPage(navigation => navigation.reload())
    if (this.offeredAddress() !== undefined) {
      this.restore()
      return DONE
    }
    if (currentBrowserTarget(this.record) === undefined) return refused('unavailable')
    this.command((page) => { page.frame.reload() })
    return DONE
  }

  /** Load the address kept from before this run, which the tab offers until asked. */
  restore(): void {
    const offered = this.offeredAddress()
    if (offered !== undefined) this.showAddress(offered.url)
  }

  /**
   * Enforce or lift the carrier's embedding sandbox; a carrier without that control is unchanged.
   * @param enabled - whether to enforce it.
   */
  setSandbox(enabled: boolean): void {
    const sandbox = this.page?.frame.sandbox
    if (sandbox === undefined) return
    this.command(() => { sandbox.setEnabled(enabled) })
  }

  /**
   * Load the page in spite of its certificate, because the user said so in the tab's own view. `ctx.browser` has no such
   * command, and none of the next two: whoever calls it is not the user.
   * @param refusalId - which refusal the user was asked about.
   */
  acceptCertificate(refusalId: string): void {
    this.command((page) => { page.frame.certificates?.accept(refusalId) })
  }

  /** Leave the page a certificate keeps from loading: to the one before it, or to a blank tab. */
  leaveRefusedPage(): void {
    this.command((page) => { page.frame.certificates?.leave() })
  }

  /** Be warned again of the certificates of the page's host. */
  revokeCertificates(): void {
    this.command((page) => {
      page.frame.certificates?.revoke().catch((error: unknown) => {
        console.error(`browser tab ${String(this.options.tabId)}: what was accepted is taken back for this run only`, error)
        if (this.page !== page || this.isDisposed) return
        this.isRevocationUnsaved = true
        this.store.set({ ...this.store.getSnapshot(), isRevocationUnsaved: true })
      })
    })
  }

  /**
   * Open an address in a tab beside this one, as a link of the page does.
   * @param url - the address.
   */
  openBeside(url: string): void {
    this.openRequested(url)
  }

  /** End the session: its page goes, and nothing more can be asked of it. */
  dispose(): void {
    this.detach()
    this.isDisposed = true
  }

  private detach(): void {
    if (this.page !== undefined) this.release(this.page)
  }

  private release(page: BrowserPage): void {
    const attachment = this.attachment
    if (attachment !== undefined && this.detachOnAbort !== undefined) {
      attachment.signal.removeEventListener('abort', this.detachOnAbort)
    }
    this.detachOnAbort = undefined
    this.hide?.()
    this.hide = undefined
    this.stopFrame?.()
    this.stopFrame = undefined
    this.attachment = undefined
    if (this.page !== page) return
    this.page = undefined
    // The record stays with the session and the canvas; a page that will not go only leaves its element behind.
    void page.frame.dispose().catch((error: unknown) => {
      console.error(`browser tab ${String(this.options.tabId)}: releasing its page failed`, error)
    })
    this.store.set(idleSnapshot(this.options.tabId, this.record))
  }

  /** Take what the canvas has now, unless this window holds a record the canvas has not taken yet. */
  private takeStoredRecord(): void {
    if (this.record !== this.savedRecord) return
    const stored = this.options.readRecord()
    if (stored === undefined) return
    this.record = stored
    this.savedRecord = stored
  }

  /**
   * Carry out what was asked of the tab while it had no page: a request no load has answered yet, or the address this
   * window showed before it lost its page.
   */
  private resume(): void {
    const target = currentBrowserTarget(this.record)
    if (target === undefined) return
    const isRequestUnanswered = this.record.navigation.status === 'loading'
    if (isRequestUnanswered || this.options.hasShownInRun()) this.showAddress(target.url)
  }

  /** The address a page without one offers to restore: this window has not shown the tab in this run. */
  private offeredAddress(): BrowserTarget | undefined {
    if (this.options.hasShownInRun()) return undefined
    return currentBrowserTarget(this.record)
  }

  /**
   * Validate an address and have the page load it.
   * @param value - the address, as the address bar takes it.
   * @returns why it was refused; undefined once the tab took it.
   */
  private showAddress(value: string): BrowserAddressFailure | undefined {
    const parsed = parseBrowserAddress(value, this.options.applicationOrigin())
    if (!parsed.ok) {
      this.addressFailed(parsed.reason)
      return parsed.reason
    }
    this.options.noteShown()
    if (this.page === undefined) {
      this.askWithoutPage(navigation => navigation.navigate(parsed.target))
      return undefined
    }
    this.command((page) => { page.frame.loadUrl(parsed.target) })
    return undefined
  }

  /**
   * Carry a command into the record while no page is shown: the record then holds a request the next page carries out.
   * @param move - the step to take in the tab's history.
   * @returns `unavailable` when the history has no such step.
   */
  private askWithoutPage(move: (navigation: BrowserNavigation) => BrowserTabState['request']): BrowserCommandResult {
    const navigation = new BrowserNavigation(this.record)
    if (move(navigation) === undefined) return refused('unavailable')
    this.remember(navigation.snapshot)
    this.store.set(idleSnapshot(this.options.tabId, this.record))
    return DONE
  }

  /** Keep the record the kernel reports and hand it to the canvas. */
  private remember(state: BrowserTabState): void {
    this.record = state
    this.save(state)
  }

  private save(state: BrowserTabState): void {
    const setState = this.attachment?.setState
    if (setState === undefined) return
    this.writes = this.writes
      .then(() => setState(state))
      .then((result) => {
        if (result.status === 'written') {
          this.savedRecord = state
          return
        }
        console.warn(`browser tab ${String(this.options.tabId)}: the canvas did not take its address (${result.reason})`)
      })
      .catch((error: unknown) => {
        // The record stays with the session and the next change saves all of it again, so the tab can go on.
        console.error(`browser tab ${String(this.options.tabId)}: saving its address failed`, error)
      })
  }

  /** Run a navigation command: the address given last is no longer refused, and the view clears its address bar. */
  private command(run: (page: BrowserPage) => void): void {
    const page = this.page
    if (page === undefined || this.isDisposed) return
    this.addressFailure = undefined
    this.isRevocationUnsaved = false
    this.addressRevision += 1
    this.store.set({
      ...this.store.getSnapshot(), addressFailure: undefined, isRevocationUnsaved: false, addressRevision: this.addressRevision,
    })
    run(page)
  }

  private addressFailed(reason: BrowserAddressFailure): void {
    this.addressFailure = reason
    this.store.set({ ...this.store.getSnapshot(), addressFailure: reason })
  }

  /** A guest page asked for a new tab at an address: the rule of the address bar applies to it too. */
  private openRequested(value: string): void {
    if (this.isDisposed) return
    const parsed = parseBrowserAddress(value, this.options.applicationOrigin())
    if (!parsed.ok) {
      this.addressFailed(parsed.reason)
      return
    }
    this.options.openRequested(parsed.target.url)
  }

  /** Publish what the page reports, as the tab's snapshot. */
  private followFrame(): void {
    const page = this.page
    if (page === undefined || this.isDisposed) return
    const frame = page.frame.getSnapshot()
    const isAddressChanged = frame.target?.url !== this.store.getSnapshot().url
    if (isAddressChanged) {
      this.addressFailure = undefined
      this.isRevocationUnsaved = false
      this.addressRevision += 1
    }
    this.store.set({
      tabId: this.options.tabId,
      url: frame.target?.url,
      title: frame.target?.title ?? '',
      address: frame.address,
      isLoading: frame.loading,
      canGoBack: frame.canGoBack,
      canGoForward: frame.canGoForward,
      isAttached: true,
      error: frame.error,
      sandboxEnabled: frame.sandboxEnabled,
      hasAcceptedCertificate: frame.hasAcceptedCertificate,
      restoreTarget: frame.target === undefined ? this.offeredAddress() : undefined,
      addressFailure: this.addressFailure,
      isRevocationUnsaved: this.isRevocationUnsaved,
      addressRevision: this.addressRevision,
    })
  }
}

/** One tab as the sessions read the canvas's list of them. */
export interface ListedTab {
  readonly id: ComponentId
  readonly cardId: CardId
  readonly state: unknown
}

/** What the sessions need from the canvas and the carrier. */
export interface BrowserSessionsOptions {
  /** The tabs of the canvas shown; a browser tab's session lives while its tab is listed. */
  readonly tabs: HostObservable<readonly ListedTab[]>
  /** Makes the pages shown in a card; the desktop keeps one storage account per canvas. */
  readonly createPage: (cardId: CardId) => BrowserPageFactory
  readonly applicationOrigin: () => string | undefined
  /** A tab's guest page asked for a new tab at an address. */
  readonly openRequested: (tabId: ComponentId, url: string) => void
}

/** The browser sessions of the tabs on the canvas shown. */
export interface BrowserSessions {
  /**
   * The session of a tab, made when first asked for.
   * @param tabId - the tab.
   * @returns its session; undefined while no browser tab of that id is on the canvas shown.
   */
  sessionOf(tabId: ComponentId): BrowserSession | undefined
  /**
   * Show a tab's page in a mounted body until the body is gone.
   * @param tabId - the tab.
   * @param attachment - what the body gives the page.
   * @returns detaches the page; nothing to detach when the tab is not on the canvas shown.
   */
  attach(tabId: ComponentId, attachment: BodyAttachment): () => void
  /** The record a blank tab begins with: what the grid's 「浏览器」 and `open()` with no address open. */
  blankTab(): BrowserTabState
  /**
   * The record of a tab beginning at an address: one its first page loads at once.
   * @param url - the address, as the address bar takes it.
   * @returns the record, or why the address was refused.
   */
  addressTab(url: string): BeginResult
  /**
   * The name a tab shows: the title of the address its page is at, as its session knows it; of the address it offers
   * from an earlier run while the page is not there; empty for a blank tab, so the canvas shows the kind's name. That
   * is the canvas's record, and also what was asked of the tab while no body showed it, which the canvas learns once a
   * body does.
   * @param tabId - the tab.
   * @returns the title.
   */
  titleOf(tabId: ComponentId): HostObservable<string>
  /** Hear of the canvas's list of tabs changing. */
  follow(listener: () => void): () => void
  dispose(): void
}

/**
 * Make the sessions of the tabs on the canvas shown.
 * @param options - the canvas's list of tabs, the carrier's pages and where a guest's new tab goes.
 * @returns the sessions.
 */
export function createBrowserSessions(options: BrowserSessionsOptions): BrowserSessions {
  const sessions = new Map<ComponentId, BrowserSession>()
  // Shown earlier in this run by this window. A tab id is never given to a second tab, so none is taken out.
  const shownInRun = new Set<ComponentId>()
  // Counts each change of any session, for what reads the sessions from outside a body (a tab's title).
  const changes = new ValueSource(0)
  const tabOf = (tabId: ComponentId): ListedTab | undefined => options.tabs.getSnapshot().find(tab => tab.id === tabId)
  const readRecordOf = (tabId: ComponentId): BrowserTabState | undefined => {
    const tab = tabOf(tabId)
    if (tab === undefined) return undefined
    const parsed = browserStateSchema.safeParse(tab.state)
    return parsed.success ? parsed.data : undefined
  }
  const sessionOf = (tabId: ComponentId): BrowserSession | undefined => {
    const existing = sessions.get(tabId)
    if (existing !== undefined) return existing
    const initial = readRecordOf(tabId)
    if (initial === undefined) return undefined
    const session = new BrowserSession({
      tabId,
      initial,
      readRecord: () => readRecordOf(tabId),
      applicationOrigin: options.applicationOrigin,
      hasShownInRun: () => shownInRun.has(tabId),
      noteShown: () => { shownInRun.add(tabId) },
      openRequested: (url) => { options.openRequested(tabId, url) },
    })
    session.subscribe(() => { changes.set(changes.getSnapshot() + 1) })
    sessions.set(tabId, session)
    changes.set(changes.getSnapshot() + 1)
    return session
  }
  const stopTabs = options.tabs.subscribe(() => {
    const listed = new Set(options.tabs.getSnapshot().map(tab => tab.id))
    for (const [tabId, session] of sessions) {
      if (listed.has(tabId)) continue
      session.dispose()
      sessions.delete(tabId)
      changes.set(changes.getSnapshot() + 1)
    }
  })
  return {
    sessionOf,
    attach(tabId, attachment) {
      const session = sessionOf(tabId)
      const cardId = tabOf(tabId)?.cardId
      if (session === undefined || cardId === undefined) return () => {}
      return session.attach(attachment, options.createPage(cardId))
    },
    blankTab() {
      return new BrowserNavigation().snapshot
    },
    addressTab(url) {
      const parsed = parseBrowserAddress(url, options.applicationOrigin())
      if (!parsed.ok) return { failure: parsed.reason }
      const navigation = new BrowserNavigation()
      navigation.navigate(parsed.target)
      return navigation.snapshot
    },
    titleOf(tabId) {
      const read = (): string => {
        const snapshot = sessionOf(tabId)?.getSnapshot()
        if (snapshot === undefined) return ''
        return snapshot.title || snapshot.restoreTarget?.title || ''
      }
      return derived([options.tabs, changes], read)
    },
    follow(listener) {
      return options.tabs.subscribe(listener)
    },
    dispose() {
      stopTabs()
      for (const session of sessions.values()) session.dispose()
      sessions.clear()
    },
  }
}
