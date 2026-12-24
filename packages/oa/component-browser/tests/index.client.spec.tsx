// @vitest-environment jsdom
import { Context } from '@deepseek-ai/cordis'
import type { DesktopBrowserBridge } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {
  CanvasId, CanvasComponentType, CardId, ComponentCreateContext, ComponentId, ComponentRef, ComponentWriteResult,
  CreateCardOptions, NewComponent, OpenResult,
} from '@openatelier/canvas/client/contract'
import { ValueSource } from '@openatelier/canvas/client/observable'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import {
  BROWSER_IMPLEMENTATION, BROWSER_KIND, BROWSER_SERVICE, type BrowserKind, type BrowserService, type BrowserTabState,
} from '../src/contract.ts'
import { apply, inject } from '../src/client/index.ts'
import { BrowserNavigation } from '../src/client/kernel/BrowserNavigation.ts'
import { browserAddressCheckpoint } from '../src/client/kernel/BrowserPersistence.ts'
import { dictionaries, en, zh } from '../src/client/locales.ts'
import type { BrowserSessions, ListedTab } from '../src/client/sessions.ts'
import { BrowserTab } from '../src/client/view/BrowserTab.tsx'
import { drivenGuests, fakeBridge } from './support/sessions-harness.client.ts'

const ADDRESS_ONE = 'https://example.test/one'
const CANVAS_ONE = brandString<CanvasId>('canvas-1')
const CANVAS_TWO = brandString<CanvasId>('canvas-2')
const CARD_ONE = brandString<CardId>('card-1')
const CARD_TWO = brandString<CardId>('card-2')
/** The dictionary the faked language answers from; a test may switch it. */
let messages: Readonly<Record<string, string>> = zh
/** Whom the faked language tells when it changed, as the real one does. */
const languageListeners = new Set<() => void>()
/** How long a page gets to do nothing in, before a test reads that it began nothing. */
const SETTLE_MS = 20
let hostCount = 0

/** What the plugin hands `slots.register` for its body, as the test reads it. */
interface BodyRegistration {
  readonly name: string
  readonly key?: string
  readonly locale?: string
  readonly inject?: () => unknown
}

/** A card as the canvas lists its cards: where it is. */
interface ListedCard {
  readonly id: CardId
  readonly canvasId: CanvasId
}

/** The canvas as the plugin sees it, doing what the real one does with a tab of a given state. */
interface Canvas {
  readonly tabs: ValueSource<ListedTab[]>
  readonly cards: ValueSource<ListedCard[]>
  readonly addComponent: Mock<(cardId: CardId, component: NewComponent, options: { userInitiated: boolean }) => Promise<OpenResult>>
  readonly createCard: Mock<(options: CreateCardOptions) => Promise<OpenResult>>
  /** Put a browser tab on the canvas, on the first card unless told otherwise. */
  put(state: BrowserTabState, cardId?: CardId): ComponentId
  cardOf(tabId: ComponentId): CardId
}

interface Plugged {
  readonly ctx: Context
  readonly canvas: Canvas
  readonly registered: { readonly options: BodyRegistration; readonly component: unknown }[]
  /** What the plugin asked of the canvas, the copy and the slots. */
  readonly registerType: Mock<(type: CanvasComponentType<BrowserKind>) => () => void>
  readonly localeRegister: Mock<() => () => void>
  readonly slotsInject: Mock<(slot: string, register: () => () => void) => () => void>
  readonly service: BrowserService
  /** Every service the plugin provided to the context, with what it gave. */
  readonly provided: Mock<(name: string, value: unknown) => unknown>
  /** What the plugin took and must give back when its scope ends. */
  readonly released: { readonly copy: Mock<() => void>; readonly kind: Mock<() => void> }
}

const plugged: Plugged[] = []
const uninstallers: (() => void)[] = []

afterEach(async () => {
  for (const uninstall of uninstallers.splice(0)) uninstall()
  for (const plugin of plugged.splice(0)) await plugin.ctx.fiber.dispose()
  document.body.replaceChildren()
  vi.restoreAllMocks()
  // A test may have switched the faked language: the next one starts in Chinese.
  messages = zh
  languageListeners.clear()
})

function makeCanvas(): Canvas {
  const tabs = new ValueSource<ListedTab[]>([])
  const cards = new ValueSource<ListedCard[]>([
    { id: CARD_ONE, canvasId: CANVAS_ONE }, { id: CARD_TWO, canvasId: CANVAS_TWO },
  ])
  const cardsOf = new Map<ComponentId, CardId>()
  let count = 0
  const list = (state: unknown, cardId: CardId): ComponentId => {
    count += 1
    const tabId = brandString<ComponentId>(`tab-${String(count)}`)
    cardsOf.set(tabId, cardId)
    tabs.set([...tabs.getSnapshot(), { id: tabId, cardId, state }])
    return tabId
  }
  const addComponent = vi.fn(async (cardId: CardId, component: NewComponent): Promise<OpenResult> => {
    const isListed = cards.getSnapshot().some(card => card.id === cardId)
    if (!isListed) return { status: 'rejected', reason: 'invalid-target' }
    if (component.mode !== 'state') throw new Error('the plugin asked for a tab to be made by an init')
    return { status: 'opened', cardId, componentId: list(component.state, cardId) }
  })
  const createCard = vi.fn(async (options: CreateCardOptions): Promise<OpenResult> => {
    const first = options.first
    if (first === undefined || first.mode !== 'state') throw new Error('the plugin asked for an empty card')
    count += 1
    const cardId = brandString<CardId>(`card-made-${String(count)}`)
    return { status: 'opened', cardId, componentId: list(first.state, cardId) }
  })
  return {
    tabs,
    cards,
    addComponent,
    createCard,
    put: (state, cardId = CARD_ONE) => list(state, cardId),
    cardOf: (tabId) => {
      const cardId = cardsOf.get(tabId)
      if (cardId === undefined) throw new Error('the tab is not on the canvas')
      return cardId
    },
  }
}

/** Apply the plugin to a real Context that carries the canvas, the slots and the copy as fakes. */
function applyPlugin(): Plugged {
  const canvas = makeCanvas()
  const registered: Plugged['registered'] = []
  const released = { copy: vi.fn<() => void>(), kind: vi.fn<() => void>() }
  const registerType = vi.fn((_type: CanvasComponentType<BrowserKind>): (() => void) => released.kind)
  const localeRegister = vi.fn((): (() => void) => released.copy)
  const slotsInject = vi.fn((_slot: string, register: () => () => void): (() => void) => register())
  const ctx = Object.assign(new Context(), {
    canvas: {
      registerType,
      components: canvas.tabs,
      cards: canvas.cards,
      addComponent: canvas.addComponent,
      createCard: canvas.createCard,
    },
    locale: {
      register: localeRegister,
      bind: () => (key: string): string => messages[key] ?? key,
      subscribe: (listener: () => void): (() => void) => {
        languageListeners.add(listener)
        return () => { languageListeners.delete(listener) }
      },
    },
    slots: {
      inject: slotsInject,
      register: vi.fn((options: BodyRegistration, component: unknown): (() => void) => {
        registered.push({ options, component })
        return () => {}
      }),
    },
  })
  const provided = vi.spyOn(ctx.reflect, 'provide')
  apply(ctx)
  plugged.push({ ctx, canvas, registered, registerType, localeRegister, slotsInject, service: ctx.browser, provided, released })
  return { ctx, canvas, registered, registerType, localeRegister, slotsInject, service: ctx.browser, provided, released }
}

function registeredType(plugin: Plugged): CanvasComponentType<BrowserKind> {
  const type = plugin.registerType.mock.calls[0]?.[0]
  if (type === undefined) throw new Error('the kind was not registered')
  return type
}

/** How a grid tab turns into a browser tab: the kind is offered in a grid only through it. */
function startOf(type: CanvasComponentType<BrowserKind>): NonNullable<CanvasComponentType<BrowserKind>['start']> {
  const start = type.start
  if (start === undefined) throw new Error('the kind does not start a tab, so a grid cannot offer it')
  return start
}

/** Whether what the body registration injects carries the sessions. */
function hasSessions(value: unknown): value is { sessions: BrowserSessions } {
  return typeof value === 'object' && value !== null && 'sessions' in value
}

/** The sessions the registered body subscribes to. */
function sessionsOf(plugin: Plugged): BrowserSessions {
  const injectBody = plugin.registered[0]?.options.inject
  if (injectBody === undefined) throw new Error('the body registration injects nothing')
  const injected = injectBody()
  if (!hasSessions(injected)) throw new Error('what the body registration injects has no sessions')
  return injected.sessions
}

/** Mount the body of a tab as the canvas does, and give the element its page is shown in. */
function attachBodyOf(plugin: Plugged, tabId: ComponentId): HTMLElement {
  const host = document.createElement('div')
  hostCount += 1
  host.id = `browser-plugin-host-${String(hostCount)}`
  document.body.append(host)
  sessionsOf(plugin).attach(tabId, {
    viewportId: host.id,
    signal: new AbortController().signal,
    setState: async (): Promise<ComponentWriteResult> => ({ status: 'written' }),
  })
  return host
}

/** Run what follows in the desktop app, whose page carries a browser bridge. Undone after the test. */
function runInDesktop(protocolVersion: number, bridge: DesktopBrowserBridge): void {
  const carrier = globalThis as typeof globalThis & {
    dshDesktop?: { readonly protocolVersion: number; readonly browser?: DesktopBrowserBridge }
  }
  const before = carrier.dshDesktop
  carrier.dshDesktop = { protocolVersion, browser: bridge }
  uninstallers.push(() => {
    if (before === undefined) delete carrier.dshDesktop
    else carrier.dshDesktop = before
  })
}

function createContext(cardId: CardId): ComponentCreateContext {
  return { canvasId: CANVAS_ONE, cardId, host: undefined, near: undefined, signal: new AbortController().signal }
}

async function openedTab(service: BrowserService, options?: Parameters<BrowserService['open']>[0]): Promise<ComponentId> {
  const opened = await service.open(options)
  if (opened.status !== 'opened') throw new Error(`the tab did not open: ${JSON.stringify(opened)}`)
  return opened.tabId
}

describe('the browser plugin', () => {
  it('asks for the canvas, the slots and the copy, and provides ctx.browser and nothing else', () => {
    const plugin = applyPlugin()
    expect(inject).toEqual(['canvas', 'slots', 'locale'])
    expect(plugin.ctx.browser).toBe(plugin.service)
    expect(plugin.provided).toHaveBeenCalledExactlyOnceWith(BROWSER_SERVICE, plugin.service)
    expect(typeof plugin.service.open).toBe('function')
    expect(typeof plugin.service.navigate).toBe('function')
    expect(typeof plugin.service.goBack).toBe('function')
    expect(typeof plugin.service.goForward).toBe('function')
    expect(typeof plugin.service.reload).toBe('function')
    expect(typeof plugin.service.getSnapshot).toBe('function')
    expect(typeof plugin.service.subscribe).toBe('function')
    expect(BROWSER_SERVICE).toBe('browser')
  })

  it('registers its copy under one namespace in the eight shipped languages', () => {
    const plugin = applyPlugin()
    expect(plugin.localeRegister).toHaveBeenCalledExactlyOnceWith('oaBrowser', dictionaries)
    expect(Object.keys(dictionaries).toSorted()).toEqual(['de', 'en', 'es', 'fr', 'ja', 'pt', 'ru', 'zh'])
    const keys = Object.keys(zh).toSorted()
    for (const dictionary of Object.values(dictionaries)) expect(Object.keys(dictionary).toSorted()).toEqual(keys)
  })

  it('registers the kind as the grid and a new tab need it', () => {
    const plugin = applyPlugin()
    const type = registeredType(plugin)
    expect(plugin.registerType).toHaveBeenCalledOnce()
    expect(type).toMatchObject({
      kind: BROWSER_KIND,
      implementation: BROWSER_IMPLEMENTATION,
      plugin: '@openatelier/component-browser',
      order: 1200,
      host: 'client',
      multiple: true,
      defaultSize: { w: 640, h: 480 },
      minSize: { w: 320, h: 220 },
    })
    expect(type.label()).toBe(zh.kind)
    const started = startOf(type)(createContext(CARD_ONE))
    expect(started).toEqual({ entries: [], index: -1, request: undefined, navigation: { status: 'empty' } })
    expect(type.state.safeParse(started).success).toBe(true)
    expect(type.state.safeParse({ entries: 'not a record' }).success).toBe(false)
  })

  it('has the grid open the same blank tab as open() with no address', async () => {
    const plugin = applyPlugin()
    const fromGrid = startOf(registeredType(plugin))(createContext(CARD_ONE))

    const tabId = await openedTab(plugin.service)
    expect(plugin.canvas.createCard).toHaveBeenCalledExactlyOnceWith({
      first: { kind: BROWSER_KIND, mode: 'state', state: fromGrid }, userInitiated: true,
    })
    expect(plugin.service.getSnapshot(tabId)).toMatchObject({
      tabId, url: undefined, restoreTarget: undefined, isAttached: false, isLoading: false,
    })
  })

  it('names a tab after the address it is at, and follows it', () => {
    const plugin = applyPlugin()
    const titleOf = registeredType(plugin).title
    if (titleOf === undefined) throw new Error('the kind names no tab')
    const blankRecord = new BrowserNavigation().snapshot
    const keptRecord = browserAddressCheckpoint({ kind: 'https', url: ADDRESS_ONE, title: 'Saved page' }, 1)
    const blankTab = plugin.canvas.put(blankRecord)
    const keptTab = plugin.canvas.put(keptRecord)
    const ref = (tabId: ComponentId, state: BrowserTabState): ComponentRef<BrowserKind> =>
      ({ id: tabId, cardId: plugin.canvas.cardOf(tabId), hostId: undefined, state })

    expect(titleOf(ref(blankTab, blankRecord)).getSnapshot()).toBe(zh.kind)
    expect(titleOf(ref(keptTab, keptRecord)).getSnapshot()).toBe('Saved page')

    const live = titleOf(ref(blankTab, blankRecord))
    const listener = vi.fn()
    const stop = live.subscribe(listener)
    expect(plugin.service.navigate(blankTab, ADDRESS_ONE)).toEqual({ status: 'done' })
    expect(live.getSnapshot()).toBe('example.test')
    expect(listener).toHaveBeenCalledOnce()
    stop()
  })

  it('names a blank tab after the kind, and names it again when the language changes', () => {
    const plugin = applyPlugin()
    const titleOf = registeredType(plugin).title
    if (titleOf === undefined) throw new Error('the kind names no tab')
    const blankRecord = new BrowserNavigation().snapshot
    const tabId = plugin.canvas.put(blankRecord)
    const title = titleOf({ id: tabId, cardId: plugin.canvas.cardOf(tabId), hostId: undefined, state: blankRecord })
    const listener = vi.fn()
    expect(title.getSnapshot()).toBe(zh.kind)

    const stop = title.subscribe(listener)
    messages = en
    for (const tell of languageListeners) tell()

    expect(title.getSnapshot()).toBe(en.kind)
    expect(listener).toHaveBeenCalledOnce()
    stop()
    // Told no longer: a change of the language does not reach the one that stopped listening.
    expect(languageListeners.size).toBe(0)
  })

  it("registers its body under the kind's implementation, with the sessions it subscribes to", () => {
    const plugin = applyPlugin()
    expect(plugin.slotsInject).toHaveBeenCalledExactlyOnceWith('canvas.component.body', expect.any(Function))
    const registration = plugin.registered[0]
    if (registration === undefined) throw new Error('no body was registered')
    expect(registration.options).toMatchObject({ name: 'canvas.component.body', key: BROWSER_IMPLEMENTATION, locale: 'oaBrowser' })
    expect(registration.component).toBe(BrowserTab)
    expect(sessionsOf(plugin)).toHaveProperty('sessionOf')
  })

  it('opens a tab in the card asked for, in a new card beside another, or not at all', async () => {
    const plugin = applyPlugin()
    const target = { kind: 'https', url: ADDRESS_ONE, title: 'example.test' }

    const tabId = await openedTab(plugin.service, { url: ADDRESS_ONE, cardId: CARD_TWO, userInitiated: false })
    expect(plugin.canvas.cardOf(tabId)).toBe(CARD_TWO)
    expect(plugin.canvas.addComponent).toHaveBeenCalledExactlyOnceWith(CARD_TWO, {
      kind: BROWSER_KIND,
      mode: 'state',
      state: { entries: [target], index: 0, request: { revision: 1, target }, navigation: { status: 'loading', revision: 1 } },
    }, { userInitiated: false })

    await openedTab(plugin.service, { url: ADDRESS_ONE, near: CARD_ONE })
    const firstTab = plugin.canvas.addComponent.mock.calls[0]?.[1]
    expect(plugin.canvas.createCard).toHaveBeenCalledExactlyOnceWith({ first: firstTab, userInitiated: true, near: CARD_ONE })

    expect(await plugin.service.open({ url: 'ftp://example.test/' })).toEqual({
      status: 'rejected', reason: { kind: 'address', failure: 'protocol' },
    })
    expect(await plugin.service.open({ url: ADDRESS_ONE, cardId: brandString<CardId>('no-such-card') })).toEqual({
      status: 'rejected', reason: { kind: 'canvas', result: { status: 'rejected', reason: 'invalid-target' } },
    })
    // The card that is not there was still asked: the canvas refused it.
    expect(plugin.canvas.addComponent).toHaveBeenCalledTimes(2)
    expect(plugin.canvas.createCard).toHaveBeenCalledOnce()
  })

  it('shows the page of a tab in an iframe in a plain web page, and in a desktop guest in the desktop app', async () => {
    const web = applyPlugin()
    const webHost = attachBodyOf(web, await openedTab(web.service, { url: ADDRESS_ONE }))
    expect(webHost.querySelector('iframe')?.getAttribute('src')).toBe(ADDRESS_ONE)
    expect(webHost.querySelector('webview')).toBeNull()

    const { bridge } = fakeBridge()
    drivenGuests()
    runInDesktop(1, bridge)
    const desktop = applyPlugin()
    const desktopHost = attachBodyOf(desktop, await openedTab(desktop.service, { url: ADDRESS_ONE }))
    await vi.waitFor(() => { if (desktopHost.querySelector('webview') === null) throw new Error('the desktop app attached no guest') })
    expect(desktopHost.querySelector('iframe')).toBeNull()
    expect(bridge.acquire).toHaveBeenCalledOnce()
  })

  it('ignores a desktop carrier of a protocol it does not read', async () => {
    const { bridge } = fakeBridge()
    drivenGuests()
    runInDesktop(2, bridge)
    const plugin = applyPlugin()
    const host = attachBodyOf(plugin, await openedTab(plugin.service, { url: ADDRESS_ONE }))
    expect(host.querySelector('iframe')?.getAttribute('src')).toBe(ADDRESS_ONE)
    expect(bridge.acquire).not.toHaveBeenCalled()
  })

  it('keeps one storage account per canvas in the desktop app, and one for all when the canvas is not known', async () => {
    const { bridge } = fakeBridge()
    drivenGuests()
    runInDesktop(1, bridge)
    const plugin = applyPlugin()

    const onFirstCanvas = await openedTab(plugin.service, { url: ADDRESS_ONE, cardId: CARD_ONE })
    const onFirstCanvasAgain = await openedTab(plugin.service, { url: ADDRESS_ONE, cardId: CARD_ONE })
    const onSecondCanvas = await openedTab(plugin.service, { url: ADDRESS_ONE, cardId: CARD_TWO })
    // A tab whose card the canvas does not list has no canvas to share with.
    const onNoCanvas = plugin.canvas.put(new BrowserNavigation().snapshot, brandString<CardId>('card-not-listed'))
    expect(plugin.service.navigate(onNoCanvas, ADDRESS_ONE)).toEqual({ status: 'done' })
    for (const tabId of [onFirstCanvas, onFirstCanvasAgain, onSecondCanvas, onNoCanvas]) attachBodyOf(plugin, tabId)

    await vi.waitFor(() => { expect(bridge.acquire).toHaveBeenCalledTimes(4) })
    expect(bridge.acquire.mock.calls.map(([account]) => account)).toEqual([
      'canvas:canvas-1', 'canvas:canvas-1', 'canvas:canvas-2', 'openatelier:browser',
    ])
  })

  it("opens in the page's card what a guest page asks for, without pulling the user to it", async () => {
    const { bridge, listeners } = fakeBridge()
    drivenGuests()
    runInDesktop(1, bridge)
    const plugin = applyPlugin()
    const tabId = await openedTab(plugin.service, { url: ADDRESS_ONE, cardId: CARD_ONE })
    attachBodyOf(plugin, tabId)
    await vi.waitFor(() => { if (listeners.size === 0) throw new Error('no guest page listens yet') })
    const ask = [...listeners.values()][0]

    ask?.('https://new.example/path')
    await vi.waitFor(() => { expect(plugin.canvas.addComponent).toHaveBeenCalledTimes(2) })
    const popup = plugin.canvas.addComponent.mock.calls[1]
    if (popup === undefined || popup[1].mode !== 'state') throw new Error('the page\'s address was not opened in a tab')
    expect(popup[0]).toBe(CARD_ONE)
    expect(popup[1].kind).toBe(BROWSER_KIND)
    expect(popup[1].state).toMatchObject({ index: 0, navigation: { status: 'loading' } })
    expect(popup[2]).toEqual({ userInitiated: false })

    ask?.('file:/secret')
    await new Promise((resolve) => { setTimeout(resolve, SETTLE_MS) })
    expect(plugin.canvas.addComponent).toHaveBeenCalledTimes(2)
  })

  it('takes its copy, its kind and its service back when its scope ends', async () => {
    const plugin = applyPlugin()

    await plugin.ctx.fiber.dispose()

    expect(plugin.released.copy).toHaveBeenCalledOnce()
    expect(plugin.released.kind).toHaveBeenCalledOnce()
    expect(plugin.ctx.browser).toBeUndefined()
  })
})

it('accepts web links including local development servers and refuses other schemes and credentials', () => {
  const accept = registeredType(applyPlugin()).accepts?.['openatelier.chat/web']
  for (const address of ['http://localhost:5173/dev', 'https://example.test/page']) {
    expect(accept?.({ address }, undefined)).toBeDefined()
  }
  for (const address of ['javascript:alert(1)', 'file:///work/a', 'https://user@example.test/', 'ftp://example.test', 'example.test']) {
    expect(accept?.({ address }, undefined)).toBeUndefined()
  }
})
