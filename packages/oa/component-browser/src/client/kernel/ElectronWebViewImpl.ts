/** Electron navigation and guest lifetime, independent from DOM placement. */
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { DesktopBrowserBridge, DesktopBrowserLeaseId } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import type { ElectronWebviewPresentation, WebviewElement } from './ElectronWebviewPresentation.ts'
import {
  emptyBrowserFrame, type BrowserCertificateControl, type BrowserFrame, type BrowserFrameState, type BrowserLoadError,
} from './BrowserFrame.ts'
import { BrowserNavigation } from './BrowserNavigation.ts'
import type { BrowserPageOptions } from './BrowserPage.ts'
import { browserAddressCheckpoint, currentBrowserTarget } from './BrowserPersistence.ts'
import { parseBrowserAddress, type BrowserTarget } from './url.ts'

interface NavigationEvent extends Event { readonly isMainFrame: boolean }
interface StartEvent extends NavigationEvent { readonly isInPlace: boolean }
interface LoadFailureEvent extends NavigationEvent {
  readonly errorCode: number
  readonly errorDescription: string
  readonly validatedURL: string
}
interface CommitEvent extends Event {
  readonly url: string
  readonly httpResponseCode: number
}
interface ProcessGoneEvent extends Event { readonly details: { readonly exitCode: number } }

/** Chromium's number for a load given up for another one. */
const ERR_ABORTED = -3
/** Chromium's numbers for what can be wrong with a certificate. */
const CERTIFICATE_ERRORS = { first: -299, last: -200 } as const
const FIRST_HTTP_ERROR = 400
/** Run in the page: whether the site sent nothing for it. A page that lies about it is only taken for an empty one. */
const IS_NOTHING_SENT = 'performance.getEntriesByType("navigation")[0]?.decodedBodySize === 0'

function isAboutCertificate(code: number): boolean {
  return code >= CERTIFICATE_ERRORS.first && code <= CERTIFICATE_ERRORS.last
}

/** Owns native history and translates Electron observations into common frame state. */
export class ElectronWebViewImpl implements BrowserFrame {
  readonly certificates: BrowserCertificateControl = {
    accept: (refusalId) => { this.acceptCertificate(refusalId) },
    leave: () => { this.leave() },
    revoke: () => { this.revokeCertificates() },
  }
  private readonly store: SnapshotStore<BrowserFrameState>
  private readonly lifetime = new AbortController()
  private guestLifetime: AbortController | undefined
  private element: WebviewElement | undefined
  private lease: DesktopBrowserLeaseId | undefined
  private workspaceKey: string | undefined
  private initializing: Promise<void> | undefined
  private ready = false
  private pending: BrowserTarget | undefined
  private revision = 0
  /** Counts the pages the guest went to, so that what is found out of one is not taken for the next. */
  private navigation = 0
  /** The page the guest is at, until its loading ends, when the site called it an error. */
  private httpError: { readonly status: number; readonly url: string } | undefined
  private firstDocument = true
  private checkpoint: BrowserTarget | undefined
  private disposal: Promise<void> | undefined
  private attachment: AbortController | undefined
  private readonly releases = new Set<Promise<void>>()

  /**
   * @param options - saved address, persistence and source-tab opening callback.
   * @param bridge - main-process guest operations.
   * @param workspace - resolves the storage account once for this frame lifetime.
   * @param presentation - tag and container placement adapter.
   */
  constructor(private readonly options: BrowserPageOptions, private readonly bridge: DesktopBrowserBridge,
    private readonly workspace: (signal: AbortSignal) => Promise<string>,
    private readonly presentation: ElectronWebviewPresentation) {
    this.checkpoint = currentBrowserTarget(options.initial)
    this.store = createSnapshotStore(emptyBrowserFrame())
  }

  /** @returns immutable carrier-neutral navigation state. */
  getSnapshot = (): BrowserFrameState => this.store.getSnapshot()
  /** @param listener - state invalidation. @returns unsubscribe callback. */
  subscribe = (listener: () => void): (() => void) => this.store.subscribe(listener)

  /** A physical mount may recreate a lost guest; ordinary hiding never calls this. */
  attach(): void {
    if (this.lifetime.signal.aborted) return
    this.attachment = new AbortController()
    this.pending ??= this.store.getSnapshot().target
    if (this.pending !== undefined) {
      this.store.set({ ...this.store.getSnapshot(), address: 'requested', loading: true,
        canGoBack: false, canGoForward: false, error: undefined })
      this.initialize()
    }
  }

  /** Invalidate pending attachment before the containing DOM is removed. */
  detach(): void {
    this.attachment?.abort()
    this.attachment = undefined
    this.pending = this.store.getSnapshot().target
    void this.dropGuest()
  }

  /** @param target - validated address, loaded without replacing the guest. */
  loadUrl(target: BrowserTarget): void {
    if (this.lifetime.signal.aborted) return
    const current = this.store.getSnapshot()
    if (this.ready && current.address === 'observed' && current.target?.url === target.url) {
      this.reload()
      return
    }
    this.revision++
    this.pending = target
    this.store.set({ ...current, target, address: 'requested', loading: true, error: undefined })
    this.persist(target)
    if (this.ready) this.loadPending()
    else this.initialize()
  }

  /** Move backward through Chromium history. */
  goBack(): void {
    if (this.store.getSnapshot().canGoBack) this.navigate('goBack')
  }

  /** Move forward through Chromium history. */
  goForward(): void {
    if (this.store.getSnapshot().canGoForward) this.navigate('goForward')
  }

  /** Reload the actual current page, or retry failed guest creation. */
  reload(): void {
    const current = this.store.getSnapshot()
    if (this.lifetime.signal.aborted || current.target === undefined) return
    if (!this.ready || current.error !== undefined) {
      this.revision++
      this.pending = current.target
      this.store.set({ ...current, loading: true, error: undefined })
      if (this.ready) this.loadPending()
      else this.initialize()
    } else this.navigate('reload')
  }

  /** @returns after pending initialization and the owned guest have been released. */
  dispose(): Promise<void> {
    if (this.disposal !== undefined) return this.disposal
    this.lifetime.abort()
    this.pending = undefined
    this.disposal = Promise.all([this.dropGuest(), this.initializing])
      .then(() => Promise.all(this.releases)).then(() => {})
    this.presentation.dispose()
    return this.disposal
  }

  private acceptCertificate(refusalId: string): void {
    const { lease, revision } = this
    if (lease === undefined || this.lifetime.signal.aborted) return
    const isStillAsked = (): boolean => this.lease === lease && this.revision === revision && !this.lifetime.signal.aborted
    this.bridge.acceptCertificate(lease, refusalId).then(
      // Refused, the site shows another certificate by now, which loading again tells.
      () => { if (isStillAsked()) this.reload() },
      (error: unknown) => { if (isStillAsked()) this.commandFailed(error) },
    )
  }

  private leave(): void {
    if (this.lifetime.signal.aborted) return
    if (this.store.getSnapshot().canGoBack) {
      this.goBack()
      return
    }
    this.revision++
    this.pending = undefined
    void this.dropGuest()
    this.store.set(emptyBrowserFrame())
    this.checkpoint = undefined
    this.options.persist(BrowserNavigation.empty())
  }

  private revokeCertificates(): void {
    const { lease } = this
    if (lease === undefined) return
    // The main process loads the page again, whether or not it could save that.
    this.bridge.revokeCertificates(lease).catch((error: unknown) => {
      console.error('Desktop browser: what was accepted is taken back for this run only', error)
    })
  }

  private navigate(command: 'goBack' | 'goForward' | 'reload'): void {
    if (this.lifetime.signal.aborted || !this.ready || this.element === undefined) return
    this.revision++
    this.pending = undefined
    this.store.set({ ...this.store.getSnapshot(), loading: true, error: undefined })
    try { this.element[command]() }
    catch (error) { this.commandFailed(error) }
  }

  private initialize(): void {
    const attachment = this.attachment
    if (attachment === undefined || this.initializing !== undefined || this.element !== undefined || this.lifetime.signal.aborted) return
    const signal = AbortSignal.any([this.lifetime.signal, attachment.signal])
    this.initializing = this.createGuest(signal).catch(async (error: unknown) => {
      await this.dropGuest()
      if (!signal.aborted) this.commandFailed(error)
    }).finally(() => {
      this.initializing = undefined
      if (this.attachment !== attachment && this.pending !== undefined) this.initialize()
    })
  }

  private async createGuest(attachmentSignal: AbortSignal): Promise<void> {
    this.workspaceKey ??= await this.workspace(attachmentSignal)
    if (attachmentSignal.aborted) return
    const reservation = await this.bridge.acquire(this.workspaceKey)
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- The signal can abort while acquire is pending.
    if (attachmentSignal.aborted) { await this.release(reservation.lease); return }
    this.lease = reservation.lease
    this.guestLifetime = new AbortController()
    const signal = AbortSignal.any([attachmentSignal, this.guestLifetime.signal])
    const element = this.presentation.createElement(reservation)
    this.element = element
    const unsubscribeOpen = this.bridge.onOpenRequested(reservation.lease, (url) => {
      if (this.element === element && !signal.aborted) this.options.openRequested(url)
    })
    signal.addEventListener('abort', unsubscribeOpen, { once: true })
    element.addEventListener('dom-ready', () => {
      this.ready = true
      this.observe(this.store.getSnapshot().address !== 'requested')
      this.loadPending()
    }, { signal })
    element.addEventListener('did-navigate', (event) => {
      this.observe(true)
      this.arrived(reservation.lease, event as CommitEvent)
    }, { signal })
    element.addEventListener('did-navigate-in-page', (event) => {
      if ((event as NavigationEvent).isMainFrame) this.observe(true)
    }, { signal })
    element.addEventListener('did-start-navigation', (event) => {
      const { isMainFrame, isInPlace } = event as StartEvent
      if (isMainFrame) {
        if (!isInPlace) this.navigation++
        this.store.set({ ...this.store.getSnapshot(), loading: true, error: undefined })
      }
    }, { signal })
    for (const name of ['did-start-loading', 'did-stop-loading', 'page-title-updated']) {
      element.addEventListener(name, () => {
        this.observe(name === 'page-title-updated' && this.store.getSnapshot().address === 'observed')
      }, { signal })
    }
    element.addEventListener('did-stop-loading', () => { this.checkHttpError(element) }, { signal })
    element.addEventListener('did-fail-load', (event) => {
      const failure = event as LoadFailureEvent
      if (failure.isMainFrame && failure.errorCode !== ERR_ABORTED) this.loadFailed(reservation.lease, failure)
    }, { signal })
    element.addEventListener('render-process-gone', (event) => {
      const { exitCode } = (event as ProcessGoneEvent).details
      void this.dropGuest()
      this.failed({ kind: 'crashed', exitCode })
    }, { signal })
    element.addEventListener('destroyed', () => { void this.dropGuest(); this.failed() }, { signal })
    this.presentation.present(element)
  }

  private loadPending(): void {
    const target = this.pending
    const element = this.element
    if (!this.ready || target === undefined || element === undefined) return
    const revision = this.revision
    this.pending = undefined
    void element.loadURL(target.url).catch((error: unknown) => {
      if (this.element !== element || this.lifetime.signal.aborted || this.revision !== revision) return
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ERR_ABORTED') return
      if (this.store.getSnapshot().error === undefined) this.commandFailed(error)
    })
  }

  /** Tell why a page did not load; what is wrong with a certificate only the main process knows. */
  private loadFailed(lease: DesktopBrowserLeaseId, { errorCode, errorDescription, validatedURL }: LoadFailureEvent): void {
    const failure: BrowserLoadError = { kind: 'network', code: errorCode, name: errorDescription, url: validatedURL }
    if (!isAboutCertificate(errorCode)) {
      this.failed(failure)
      return
    }
    const { navigation } = this
    this.bridge.refusedCertificate(lease).then((refusal) => {
      if (this.lease !== lease || this.navigation !== navigation) return
      const isThisPage = refusal?.url === validatedURL
      this.failed(isThisPage ? { kind: 'certificate', refusal, url: validatedURL } : failure)
    }, (error: unknown) => {
      console.error('Desktop browser: what is wrong with a certificate could not be asked', error)
      if (this.lease === lease && this.navigation === navigation) this.failed(failure)
    })
  }

  /** A page of the site is there: whether the site calls it an error, and whether its certificate was accepted by the user. */
  private arrived(lease: DesktopBrowserLeaseId, { url, httpResponseCode }: CommitEvent): void {
    this.httpError = httpResponseCode >= FIRST_HTTP_ERROR ? { status: httpResponseCode, url } : undefined
    const { navigation } = this
    this.bridge.isCertificateAccepted(lease).then((hasAcceptedCertificate) => {
      if (this.lease !== lease || this.navigation !== navigation) return
      const current = this.store.getSnapshot()
      if (current.hasAcceptedCertificate !== hasAcceptedCertificate) this.store.set({ ...current, hasAcceptedCertificate })
    }, (error: unknown) => { console.error('Desktop browser: the accepted certificates could not be asked for', error) })
  }

  /** An error of the site with a page of its own is shown as the site sent it; one without gets a page of ours. */
  private checkHttpError(element: WebviewElement): void {
    const { httpError, navigation } = this
    if (httpError === undefined) return
    this.httpError = undefined
    element.executeJavaScript(IS_NOTHING_SENT).then((isNothingSent) => {
      const isStillThere = this.element === element && this.navigation === navigation
      if (isStillThere && isNothingSent === true) this.failed({ kind: 'http', ...httpError })
    }, (error: unknown) => { console.error('Desktop browser: a page could not be asked whether it is empty', error) })
  }

  private observe(committed: boolean): void {
    if (!this.ready || this.element === undefined || this.lifetime.signal.aborted) return
    try { this.observeReady(this.element, committed) }
    catch (error) { this.commandFailed(error) }
  }

  private observeReady(element: WebviewElement, committed: boolean): void {
    const current = this.store.getSnapshot()
    const parsed = committed ? parseBrowserAddress(element.getURL()) : undefined
    if (parsed?.ok && this.firstDocument) {
      // The lease-bearing bootstrap document is not a user history entry.
      element.clearHistory()
      this.firstDocument = false
    }
    let target = current.target
    let address = current.address
    if (parsed?.ok) {
      target = { ...parsed.target, title: element.getTitle() || parsed.target.title }
      address = 'observed'
      this.presentation.show(target.title)
    }
    const loading = current.error === undefined && element.isLoading()
    // Before the first page there is only the bootstrap document, which is nobody's to go back to.
    const canGoBack = !this.firstDocument && element.canGoBack()
    const canGoForward = element.canGoForward()
    if (target?.url !== current.target?.url || target?.title !== current.target?.title || address !== current.address
      || loading !== current.loading || canGoBack !== current.canGoBack || canGoForward !== current.canGoForward) {
      this.store.set({ ...current, target, address, loading, canGoBack, canGoForward })
    }
    if (parsed?.ok && target !== undefined) this.persist(target)
  }

  private persist(target: BrowserTarget): void {
    if (target.url === this.checkpoint?.url && target.title === this.checkpoint.title) return
    this.checkpoint = target
    this.options.persist(browserAddressCheckpoint(target, this.revision))
  }

  private failed(error: BrowserLoadError = { kind: 'unknown' }): void {
    if (this.lifetime.signal.aborted) return
    const current = this.store.getSnapshot()
    // Only a site that answered was reached, by the certificate it showed.
    const hasAcceptedCertificate = error.kind === 'http' && current.hasAcceptedCertificate
    this.store.set({ ...current, loading: false, error, hasAcceptedCertificate,
      canGoBack: this.ready && current.canGoBack, canGoForward: this.ready && current.canGoForward })
  }

  private commandFailed(error: unknown): void {
    console.error('Desktop browser operation failed', error)
    this.failed()
  }

  private dropGuest(): Promise<void> {
    this.guestLifetime?.abort()
    this.guestLifetime = undefined
    this.presentation.clear()
    this.element = undefined
    this.ready = false
    this.firstDocument = true
    const lease = this.lease
    this.lease = undefined
    return lease === undefined ? Promise.resolve() : this.release(lease)
  }

  private release(lease: DesktopBrowserLeaseId): Promise<void> {
    const released = this.bridge.release(lease)
      .catch((error: unknown) => { console.error('Desktop browser guest release failed', error) })
      .finally(() => { this.releases.delete(released) })
    this.releases.add(released)
    return released
  }
}
