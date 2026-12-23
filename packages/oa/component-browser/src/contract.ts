/**
 * The web browser plugin's public contract: its kind, the values a caller meets, and the service `ctx.browser`. Types and
 * constants only, so any package can `import type` it; a browser plugin reaches the service through `inject: ['browser']`.
 * Whatever a browser tab can do is a method here (the owner's rule of 2026-12-21: a component owns its ability and offers
 * it as a standard API); the tab's own view sends the same commands.
 * @module @openatelier/component-browser/client/contract
 */
import type { CardId, ComponentId, OpenResult } from '@openatelier/canvas/client/contract'
import type { BrowserFrameState, BrowserLoadError } from './client/kernel/BrowserFrame.ts'
import type { BrowserHistoryEntry, BrowserNavigationStatus, BrowserTabState } from './client/kernel/BrowserPersistence.ts'
import type { BrowserAddressFailure, BrowserTarget } from './client/kernel/url.ts'

/** The browser component kind. */
export const BROWSER_KIND = 'openatelier.browser'
/** The literal type of {@link BROWSER_KIND}. */
export type BrowserKind = typeof BROWSER_KIND
/** `<package>#<name>`: the key the body slot `canvas.component.body` dispatches on. */
export const BROWSER_IMPLEMENTATION = '@openatelier/component-browser#browser'

export type {
  BrowserAddressFailure, BrowserHistoryEntry, BrowserLoadError, BrowserNavigationStatus, BrowserTabState, BrowserTarget,
}

/** How well a tab knows the address its page is at. */
export type BrowserAddressKnowledge = BrowserFrameState['address']

/** What a browser tab shows now: one record for its view and for `ctx.browser`. */
export interface BrowserTabSnapshot {
  readonly tabId: ComponentId
  /** The address the page is at; undefined while the tab is blank. */
  readonly url: string | undefined
  /** The page's title: its site's host name on the web, the page's own title in the desktop app. Empty while blank. */
  readonly title: string
  /**
   * `empty` while blank; `requested` while the page loads the address the tab asked for; `observed` once the page
   * reported it; `unknown` after the page moved on to an address the carrier cannot read.
   */
  readonly address: BrowserAddressKnowledge
  readonly isLoading: boolean
  readonly canGoBack: boolean
  readonly canGoForward: boolean
  /**
   * A page is attached to a mounted body now. Without one the tab keeps its record and carries out what was asked of it
   * once a body comes back.
   */
  readonly isAttached: boolean
  /** Why there is no page, as far as the carrier says. */
  readonly error: BrowserLoadError | undefined
  /** Whether the page runs under the sandbox; undefined for a carrier without that control. */
  readonly sandboxEnabled: boolean | undefined
  /** The page's host is one whose certificate the user accepted although the system does not trust it. */
  readonly hasAcceptedCertificate: boolean
  /**
   * The address kept from before this run (or by another window): the tab offers it and loads it only when the user asks.
   * Undefined while the page has an address.
   */
  readonly restoreTarget: BrowserTarget | undefined
  /** Why the address given last was refused; cleared by the next address or command. */
  readonly addressFailure: BrowserAddressFailure | undefined
  /**
   * The user asked to be warned of the page's host again, and that could not be saved: it holds until the application
   * quits. Cleared by the next address or command.
   */
  readonly isRevocationUnsaved: boolean
  /** Grows each time the address changes or a command is sent; a view clears what was typed in the address bar then. */
  readonly addressRevision: number
}

/** Options of {@link BrowserService.open}. */
export interface BrowserOpenOptions {
  /** The address to show; without it the tab is blank. Only HTTP and HTTPS, as the address bar. */
  readonly url?: string
  /** The open card the tab joins; without it the tab opens in a new card. */
  readonly cardId?: CardId
  /** The new card goes beside this card, not where the canvas puts a new one. */
  readonly near?: CardId
  /** Whether the canvas brings the tab to the user and gives it the keyboard, as a click does. Yes by default. */
  readonly userInitiated?: boolean
}

/** What {@link BrowserService.open} came to. */
export type BrowserOpenResult =
  | { readonly status: 'opened'; readonly tabId: ComponentId; readonly cardId: CardId }
  | { readonly status: 'rejected'; readonly reason: BrowserOpenRejection }

/** Why {@link BrowserService.open} opened nothing. */
export type BrowserOpenRejection =
  /** The address broke the browser's HTTP(S) rule. */
  | { readonly kind: 'address'; readonly failure: BrowserAddressFailure }
  /** The canvas did not add the tab; `result` is what it answered. */
  | { readonly kind: 'canvas'; readonly result: Exclude<OpenResult, { readonly status: 'opened' | 'revealed' }> }

/** What a command sent to a tab came to. */
export type BrowserCommandResult =
  | { readonly status: 'done' }
  | { readonly status: 'rejected'; readonly reason: BrowserCommandRejection }

/** Why a command did nothing. */
export type BrowserCommandRejection =
  /** No browser tab of that id is on the canvas shown. */
  | 'missing-tab'
  /** Nothing to go back or forward to, or no address to reload. */
  | 'unavailable'
  /** Why the address was refused; the tab's snapshot keeps it too. */
  | BrowserAddressFailure

/** `ctx.browser`: the web browser of the canvas. */
export interface BrowserService {
  /**
   * Open a browser tab: blank, or at an address; in a card, or in a new one. The tab a grid's 「浏览器」 opens is the same
   * as `open()` with no address.
   * @param options - where and what.
   * @returns the tab and its card, or why nothing opened.
   */
  open(options?: BrowserOpenOptions): Promise<BrowserOpenResult>
  /**
   * Have a tab show an address. A tab with no page mounted keeps the address and shows it once its page is back.
   * @param tabId - the tab.
   * @param url - the address, as the address bar takes it.
   * @returns whether the tab took it.
   */
  navigate(tabId: ComponentId, url: string): BrowserCommandResult
  /** Move a tab back through its history. */
  goBack(tabId: ComponentId): BrowserCommandResult
  /** Move a tab forward through its history. */
  goForward(tabId: ComponentId): BrowserCommandResult
  /** Load a tab's address again; a tab that only offers a saved address loads that one. */
  reload(tabId: ComponentId): BrowserCommandResult
  /**
   * What a tab shows now.
   * @param tabId - the tab.
   * @returns its snapshot; undefined while no browser tab of that id is on the canvas shown.
   */
  getSnapshot(tabId: ComponentId): BrowserTabSnapshot | undefined
  /**
   * Hear of each change of a tab's snapshot.
   * @param tabId - the tab; one that is not there yet counts once it comes.
   * @param listener - called after each change.
   * @returns the unsubscribe.
   */
  subscribe(tabId: ComponentId, listener: () => void): () => void
}

/** The service name of {@link BrowserService}. */
export const BROWSER_SERVICE = 'browser'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The web browser of the canvas, provided by `@openatelier/component-browser`. */
    browser: BrowserService
  }
}
