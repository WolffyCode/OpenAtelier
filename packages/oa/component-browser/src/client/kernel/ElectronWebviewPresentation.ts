/** Electron tag DOM inside a stable content container. */
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { DesktopBrowserReservation } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import { OA_BROWSER_GUEST_WITHOUT_VIEWPORT, OA_BROWSER_VIEWPORT_MISSING } from '../../error-codes.ts'
import css from '../view/browser.module.css'
import type { BrowserPresentation } from './BrowserPresentation.ts'

/** The Electron tag API used by its navigation provider. */
export interface WebviewElement extends HTMLElement {
  loadURL(url: string): Promise<void>
  getURL(): string
  getTitle(): string
  canGoBack(): boolean
  canGoForward(): boolean
  clearHistory(): void
  goBack(): void
  goForward(): void
  reload(): void
  isLoading(): boolean
  executeJavaScript(code: string): Promise<unknown>
}

/** Physical attachment notifications; hiding a retained body emits neither. */
export interface ElectronPresentationEvents {
  readonly mounted: () => void
  readonly unmounted: () => void
}

/** Owns tag creation and attachment, without measuring or following another element. */
export class ElectronWebviewPresentation implements BrowserPresentation {
  private element: WebviewElement | undefined
  private host: HTMLElement | undefined

  constructor(private readonly events: ElectronPresentationEvents) {}

  /** @param viewportId - committed content container. @returns ends attachment and releases its guest. */
  mount(viewportId: string): () => void {
    const host = document.getElementById(viewportId)
    if (host === null) {
      throw new HarnessError('browser: the page has no viewport to be shown in', OA_BROWSER_VIEWPORT_MISSING)
    }
    if (this.host !== undefined) this.events.unmounted()
    this.host = host
    this.events.mounted()
    return () => {
      if (this.host !== host) return
      this.events.unmounted()
      this.host = undefined
    }
  }

  /**
   * Configure a detached webview for an approved guest reservation.
   * @param reservation - main-approved partition and bootstrap lease.
   * @returns a detached, configured webview.
   */
  createElement(reservation: DesktopBrowserReservation): WebviewElement {
    const element = document.createElement('webview') as WebviewElement
    element.className = css.webview as string
    // DSH's shortcuts know a trusted embedded page by this attribute and forward a desktop guest's keys by it.
    element.dataset.sidebarBrowserFrame = 'webview'
    element.setAttribute('name', reservation.lease)
    element.setAttribute('partition', reservation.partition)
    element.setAttribute('allowpopups', '')
    element.setAttribute('src', 'about:blank#' + reservation.lease)
    return element
  }

  /**
   * Attach a prepared guest, removing any previous guest DOM from the container.
   * @param element - configured guest with its navigation listeners already installed.
   * @throws when no content container is mounted.
   */
  present(element: WebviewElement): void {
    if (this.host === undefined) {
      throw new HarnessError('browser: a desktop guest cannot be shown without a viewport', OA_BROWSER_GUEST_WITHOUT_VIEWPORT)
    }
    this.clear()
    this.element = element
    this.host.append(element)
  }

  /**
   * Set the guest element's accessible label.
   * @param title - observed document title.
   */
  show(title: string): void {
    this.element?.setAttribute('aria-label', title)
  }

  /** Destroy only the guest DOM; a replacement may use the same mounted container. */
  clear(): void {
    this.element?.remove()
    this.element = undefined
  }

  /** Destroy the guest DOM and release its content container. */
  dispose(): void {
    this.clear()
    this.host = undefined
  }
}
