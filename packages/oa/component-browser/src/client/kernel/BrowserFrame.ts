/** Carrier-neutral page navigation and observable state. */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { DesktopBrowserRefusedCertificate } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import type { BrowserTarget } from './url.ts'

/** Why there is no page. Each `url` is the one that did not load, which a redirect can make another than the one asked for. */
export type BrowserLoadError =
  /** The network's or the browser's own reason: Chromium's number and name for it, as -105 and `ERR_NAME_NOT_RESOLVED`. */
  | { readonly kind: 'network'; readonly code: number; readonly name: string; readonly url: string }
  /** The site's certificate keeps the page from loading. */
  | { readonly kind: 'certificate'; readonly refusal: DesktopBrowserRefusedCertificate; readonly url: string }
  /** The site answered with an error and nothing to show for it. */
  | { readonly kind: 'http'; readonly status: number; readonly url: string }
  /** The page's process ended. */
  | { readonly kind: 'crashed'; readonly exitCode: number }
  /** The carrier does not say. */
  | { readonly kind: 'unknown' }

/** State consumed by common browser chrome, without DOM or carrier identifiers. */
export interface BrowserFrameState {
  readonly target: BrowserTarget | undefined
  readonly address: 'empty' | 'requested' | 'observed' | 'unknown'
  readonly loading: boolean
  readonly canGoBack: boolean
  readonly canGoForward: boolean
  readonly error: BrowserLoadError | undefined
  /** Undefined when this provider does not expose a sandbox control. */
  readonly sandboxEnabled: boolean | undefined
  /** The page's host is one whose certificate the user accepted although the system does not trust it. */
  readonly hasAcceptedCertificate: boolean
}

/** Optional iframe policy control, not an Electron process-sandbox switch. */
export interface BrowserSandboxControl {
  /** @param enabled - whether the provider's embedding sandbox is enforced. */
  setEnabled(enabled: boolean): void
}

/** What the user decides about certificates the system does not trust, for a provider that can pass over one. */
export interface BrowserCertificateControl {
  /**
   * Accept the certificate that keeps the page from loading, and load it.
   * @param refusalId - which refusal the user was asked about.
   */
  accept(refusalId: string): void
  /** Leave the page that does not load: to the one before it, or, with none before, to no address at all. */
  leave(): void
  /**
   * Take back what was accepted for the page's host, which is then kept from loading again.
   * @returns once that is saved; rejects when it holds for this run only.
   */
  revoke(): Promise<void>
}

/** Navigation owns page lifetime; mounting and hiding belong to BrowserPresentation. */
export interface BrowserFrame extends HostObservable<BrowserFrameState> {
  readonly sandbox?: BrowserSandboxControl
  readonly certificates?: BrowserCertificateControl
  /** @param target - validated HTTP(S) address; loading failures are published in state. */
  loadUrl(target: BrowserTarget): void
  /** Move backward when the provider reports an available entry. */
  goBack(): void
  /** Move forward when the provider reports an available entry. */
  goForward(): void
  /** Reload the current address without creating a new history entry. */
  reload(): void
  /** @returns after the page, listeners and pending initialization have been released; repeated calls join disposal. */
  dispose(): Promise<void>
}

/**
 * Create idle navigation state without a page target.
 * @returns state before any page has been requested.
 */
export function emptyBrowserFrame(): BrowserFrameState {
  return { target: undefined, address: 'empty', loading: false, canGoBack: false, canGoForward: false,
    error: undefined, sandboxEnabled: undefined, hasAcceptedCertificate: false }
}
