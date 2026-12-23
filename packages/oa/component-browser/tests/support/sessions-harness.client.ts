/**
 * The sessions under test on both carriers: the web page's real iframes, and the desktop guest of the Electron fixture the
 * kernel tests brought over (a real navigation and presentation, a fake main-process bridge, native operations spied). A
 * test drives a carrier the way the page or the guest would report what happened to it.
 * @module
 */
import type {
  DesktopBrowserBridge, DesktopBrowserLeaseId, DesktopBrowserRefusedCertificate, DesktopBrowserReservation,
} from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CardId, ComponentId, ComponentWriteResult } from '@openatelier/canvas/client/contract'
import { ValueSource } from '@openatelier/canvas/client/observable'
import { vi, type Mock } from 'vitest'
import type { BrowserTabState } from '../../src/contract.ts'
import { createElectronPage } from '../../src/client/kernel/electron-page.ts'
import {
  ElectronWebviewPresentation, type WebviewElement,
} from '../../src/client/kernel/ElectronWebviewPresentation.ts'
import { createIframePage } from '../../src/client/kernel/iframe-page.ts'
import type { BrowserPageFactory, BrowserPageOptions } from '../../src/client/kernel/BrowserPage.ts'
import { createBrowserSessions, type BrowserSessions, type ListedTab } from '../../src/client/sessions.ts'

/** How long a carrier gets to do nothing in, before a test reads that it began nothing. */
const SETTLE_MS = 20

/** Tells the hosts of successive tests apart. */
let hostSequence = 0

/** Wait until `read` holds; fail the test with `message` if it never does. */
async function until(read: () => boolean, message: string): Promise<void> {
  await vi.waitFor(() => { if (!read()) throw new Error(message) })
}

function settle(): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, SETTLE_MS) })
}

/** A desktop guest as the test drives it: a real `<webview>` element whose native operations are spies. */
export interface DrivenGuest {
  readonly element: WebviewElement
  readonly loadURL: Mock<WebviewElement['loadURL']>
  readonly goBack: Mock<WebviewElement['goBack']>
  readonly goForward: Mock<WebviewElement['goForward']>
  readonly reload: Mock<WebviewElement['reload']>
  emit(type: string, fields?: object): void
  /** The guest reports the address and title it shows now. */
  show(address: string, title: string): void
}

/** The desktop guests made from now on, driven by the test. */
export interface DrivenGuests {
  /** The guest made last; undefined until the desktop app made one. */
  latest(): DrivenGuest | undefined
  restore(): void
}

/**
 * Make every guest the desktop carrier makes from now on a driven one.
 * @returns the guests; `restore` gives the carrier its real guests back.
 */
export function drivenGuests(): DrivenGuests {
  // Bound on purpose: the real method makes an element from its argument alone, whatever `this` is.
  const createElement = ElectronWebviewPresentation.prototype.createElement.bind(ElectronWebviewPresentation.prototype)
  const guests: DrivenGuest[] = []
  const spy = vi.spyOn(ElectronWebviewPresentation.prototype, 'createElement')
    .mockImplementation((approved: DesktopBrowserReservation): WebviewElement => {
      const element = createElement(approved)
      const shown = { address: 'about:blank', title: '', loading: true }
      // The guest's native history: the bootstrap document, then each address it was asked for.
      const history = ['about:blank']
      let position = 0
      const goBack = vi.fn<WebviewElement['goBack']>(() => {
        position -= 1
        shown.address = history[position]!
      })
      const goForward = vi.fn<WebviewElement['goForward']>(() => {
        position += 1
        shown.address = history[position]!
      })
      const reload = vi.fn<WebviewElement['reload']>()
      const loadURL = vi.fn(async (address: string): Promise<void> => {
        history.splice(position + 1, history.length, address)
        position = history.length - 1
        shown.address = address
      })
      Object.assign(element, {
        loadURL, goBack, goForward, reload,
        clearHistory: vi.fn(() => { history.splice(0, history.length, shown.address); position = 0 }),
        getURL: () => shown.address, getTitle: () => shown.title, isLoading: () => shown.loading,
        canGoBack: () => position > 0, canGoForward: () => position < history.length - 1,
        executeJavaScript: vi.fn(async () => false),
      })
      guests.push({
        element, loadURL, goBack, goForward, reload,
        emit: (type, fields = {}) => { element.dispatchEvent(Object.assign(new Event(type), fields)) },
        show: (address, title) => { shown.address = address; shown.title = title; shown.loading = false },
      })
      // A real guest reports that it is ready by itself, once it is in the document.
      setTimeout(() => { element.dispatchEvent(new Event('dom-ready')) }, 0)
      return element
    })
  return { latest: () => guests.at(-1), restore: () => { spy.mockRestore() } }
}

/** A main-process bridge as a test reads it: which account each guest was asked for, and what its pages ask for. */
export function fakeBridge() {
  let reservationCount = 0
  const listeners = new Map<DesktopBrowserLeaseId, (url: string) => void>()
  const bridge = {
    acquire: vi.fn(async (_storage: string): Promise<DesktopBrowserReservation> => {
      reservationCount += 1
      return { lease: brandString<DesktopBrowserLeaseId>(`lease-${String(reservationCount)}`), partition: 'partition' }
    }),
    release: vi.fn(async (lease: DesktopBrowserLeaseId): Promise<void> => { listeners.delete(lease) }),
    onOpenRequested: vi.fn((lease: DesktopBrowserLeaseId, listener: (url: string) => void): (() => void) => {
      listeners.set(lease, listener)
      return () => { listeners.delete(lease) }
    }),
    refusedCertificate: vi.fn(async (_lease: DesktopBrowserLeaseId): Promise<DesktopBrowserRefusedCertificate | undefined> => undefined),
    acceptCertificate: vi.fn(async (_lease: DesktopBrowserLeaseId, _refusalId: string) => true),
    isCertificateAccepted: vi.fn(async (_lease: DesktopBrowserLeaseId) => false),
    revokeCertificates: vi.fn(async (_lease: DesktopBrowserLeaseId) => {}),
  } satisfies DesktopBrowserBridge
  return { bridge, listeners }
}

/** A carrier as a test drives it. */
export interface Carrier {
  /** Makes the pages of one test. */
  pages(): BrowserPageFactory
  /** The element the page shows in; null while the tab shows no page. */
  embedOf(root: HTMLElement): HTMLElement | null
  /** The address the page was last asked to show; null while it was asked none. */
  addressOf(root: HTMLElement): string | null
  /** Waits long enough to tell that the carrier began nothing. */
  settled(): Promise<void>
  /** The page reports having arrived at the address it was asked for. */
  arrive(root: HTMLElement, address: string, title: string): Promise<void>
  /** The page reports that its load failed. */
  fail(root: HTMLElement): Promise<void>
  /** The page moved on by itself to another address. */
  moveOn(root: HTMLElement): Promise<void>
  /** Nothing of the page is left in the root, and the carrier released what it made. */
  expectReleased(root: HTMLElement): Promise<void>
  reset(): void
}

function iframeCarrier(): Carrier {
  const iframeOf = (root: HTMLElement): HTMLIFrameElement | null => root.querySelector('iframe')
  const shown = (root: HTMLElement): HTMLIFrameElement => {
    const iframe = iframeOf(root)
    if (iframe === null) throw new Error('the web page shows no iframe')
    return iframe
  }
  return {
    pages: () => createIframePage,
    embedOf: iframeOf,
    addressOf: root => iframeOf(root)?.getAttribute('src') ?? null,
    settled: settle,
    async arrive(root, address) {
      const iframe = shown(root)
      if (iframe.getAttribute('src') !== address) {
        throw new Error(`the web page was asked for ${String(iframe.getAttribute('src'))}, not ${address}`)
      }
      iframe.dispatchEvent(new Event('load'))
    },
    async fail(root) {
      shown(root).dispatchEvent(new Event('error'))
    },
    async moveOn(root) {
      // The kernel cannot read where the page went: it only hears that the page loaded again.
      shown(root).dispatchEvent(new Event('load'))
    },
    async expectReleased(root) {
      await until(() => iframeOf(root) === null, 'the web page still shows the iframe')
    },
    reset: () => {},
  }
}

function electronCarrier(): Carrier {
  const { bridge } = fakeBridge()
  const guests = drivenGuests()
  const guestOf = async (root: HTMLElement): Promise<DrivenGuest> => {
    await until(() => root.querySelector('webview') !== null, 'the desktop app attached no guest')
    const guest = guests.latest()
    if (guest === undefined) throw new Error('the desktop app made no guest')
    return guest
  }
  return {
    pages: () => options => createElectronPage(options, bridge, async () => 'canvas:canvas-1'),
    embedOf: root => root.querySelector('webview'),
    addressOf: () => guests.latest()?.loadURL.mock.calls.at(-1)?.[0] ?? null,
    settled: settle,
    async arrive(root, address, title) {
      const guest = await guestOf(root)
      await until(() => guest.loadURL.mock.calls.some(([asked]) => asked === address), `the guest was never asked for ${address}`)
      guest.show(address, title)
      guest.emit('did-navigate')
      guest.emit('did-stop-loading')
    },
    async fail(root) {
      const guest = await guestOf(root)
      guest.emit('did-fail-load', { isMainFrame: true, errorCode: -105, errorDescription: 'ERR_NAME_NOT_RESOLVED', validatedURL: 'https://example.test/' })
    },
    async moveOn(root) {
      const guest = await guestOf(root)
      guest.show('https://elsewhere.test/moved', 'Elsewhere')
      guest.emit('did-navigate')
      guest.emit('did-stop-loading')
    },
    async expectReleased(root) {
      await until(() => root.querySelector('webview') === null, 'the desktop app still shows the guest')
      await until(() => bridge.release.mock.calls.length > 0, 'the guest lease was not released')
    },
    reset: () => { guests.restore() },
  }
}

/** A body as the canvas mounts one. */
export interface Body {
  /** Ends the body: its signal aborts, as it does when the canvas unmounts it. */
  abort(): void
}

/** One test's sessions on one carrier, with the canvas list the sessions read. */
export interface Harness {
  readonly carrier: Carrier
  readonly sessions: BrowserSessions
  readonly openRequested: Mock<(tabId: ComponentId, url: string) => void>
  /** What the bodies' write entries answer; a record is kept only when they answer `written`. */
  readonly setState: Mock<(next: BrowserTabState) => Promise<ComponentWriteResult>>
  /** What each page was made with; the callbacks in it are what a guest page reports through. */
  readonly pageOptions: BrowserPageOptions[]
  readonly host: HTMLElement
  /** Put a browser tab with this record on the canvas. */
  list(record: BrowserTabState): ComponentId
  /** Put a tab of any state on the canvas, as a tab of another kind would be. */
  listOther(state: unknown): ComponentId
  /** The card a listed tab is on. */
  cardOf(tabId: ComponentId): CardId
  /** Replace the record the canvas has for a tab, as another window's save would. */
  replaceRecord(tabId: ComponentId, state: unknown): void
  unlist(tabId: ComponentId): void
  /** Mount the body of a tab. */
  attach(tabId: ComponentId): Body
  dispose(): Promise<void>
}

const carriers: Record<string, () => Carrier> = { 'the web page': iframeCarrier, 'the desktop app': electronCarrier }

/**
 * Make one test's sessions on a carrier.
 * @param name - `the web page` or `the desktop app`.
 * @returns the harness.
 */
export function newHarness(name: string): Harness {
  const makeCarrier = carriers[name]
  if (makeCarrier === undefined) throw new Error(`no carrier named ${name}`)
  const carrier = makeCarrier()
  const tabs = new ValueSource<ListedTab[]>([])
  const openRequested = vi.fn<(tabId: ComponentId, url: string) => void>()
  const setState = vi.fn(async (_next: BrowserTabState): Promise<ComponentWriteResult> => ({ status: 'written' }))
  const pageOptions: BrowserPageOptions[] = []
  const pages = carrier.pages()
  const sessions = createBrowserSessions({
    tabs,
    createPage: () => (options) => {
      pageOptions.push(options)
      return pages(options)
    },
    applicationOrigin: () => 'https://app.example',
    openRequested,
  })
  const host = document.createElement('div')
  hostSequence += 1
  host.id = `browser-session-host-${String(hostSequence)}`
  document.body.append(host)
  // The canvas keeps a tab's record, as it does when a write lands or another window saves.
  const store = (tabId: ComponentId, state: unknown): void => {
    tabs.set(tabs.getSnapshot().map(tab => tab.id === tabId ? { ...tab, state } : tab))
  }
  let tabCount = 0
  const cards = new Map<ComponentId, CardId>()
  const addTab = (state: unknown): ComponentId => {
    tabCount += 1
    const id = brandString<ComponentId>(`tab-${String(hostSequence)}-${String(tabCount)}`)
    const cardId = brandString<CardId>(`card-${String(hostSequence)}`)
    cards.set(id, cardId)
    const tab: ListedTab = { id, cardId, state }
    tabs.set([...tabs.getSnapshot(), tab])
    return id
  }
  return {
    carrier, sessions, openRequested, setState, pageOptions, host,
    list: addTab,
    listOther: addTab,
    cardOf: (tabId) => {
      const cardId = cards.get(tabId)
      if (cardId === undefined) throw new Error('the tab is not on the canvas')
      return cardId
    },
    replaceRecord: (tabId, state) => { store(tabId, state) },
    unlist(tabId) {
      tabs.set(tabs.getSnapshot().filter(tab => tab.id !== tabId))
    },
    attach(tabId) {
      const lifetime = new AbortController()
      sessions.attach(tabId, {
        viewportId: host.id,
        signal: lifetime.signal,
        // The canvas takes a record only when it says so, as its write entry does.
        setState: async (next) => {
          const result = await setState(next)
          if (result.status === 'written') store(tabId, next)
          return result
        },
      })
      return { abort: () => { lifetime.abort() } }
    },
    async dispose() {
      sessions.dispose()
      host.remove()
      carrier.reset()
    },
  }
}
