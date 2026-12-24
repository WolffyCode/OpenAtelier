/**
 * Canvas registration of the web browser: the kind `openatelier.browser`, its tab body, and `ctx.browser`, the service every
 * browser tab is opened and driven through.
 * @module
 */
import { CHAT_SCENES } from '@openatelier/component-chat/contract'
import type {} from '@openatelier/component-chat/client/service'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { DesktopBrowserBridge } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import type { HostObservable, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  CanvasComponentType, CanvasService, CardId, NewComponent,
} from '@openatelier/canvas/client/contract'
import { declarePluginIcon } from '@openatelier/ui-brand/client/plugin-icons'
import {
  BROWSER_IMPLEMENTATION, BROWSER_KIND, BROWSER_SERVICE, type BrowserKind, type BrowserOpenOptions, type BrowserTabState,
} from '../contract.ts'
import type { BrowserPageFactory } from './kernel/BrowserPage.ts'
import { createElectronPage } from './kernel/electron-page.ts'
import { createIframePage } from './kernel/iframe-page.ts'
import { dictionaries } from './locales.ts'
import { createBrowserService } from './service.ts'
import { createBrowserSessions } from './sessions.ts'
import { browserStateSchema } from './state.ts'
import { desktopBrowserBridge } from './desktop-bridge.ts'
import { BrowserTab } from './view/BrowserTab.tsx'

/** The copy namespace of the browser tab. */
const LOCALE = 'oaBrowser'
/** Where the kind sits in a grid: after the conversation (10), the conversation tree (1000) and the terminal (1100). */
const BROWSER_ORDER = 1200
/** A new card of a browser tab: a page and the toolbar above it read well here. */
const DEFAULT_SIZE = { w: 640, h: 480 }
/** Below this the toolbar's five buttons leave the address bar no room to speak of. */
const MIN_SIZE = { w: 320, h: 220 }
/** How the desktop names the storage of a canvas's browser tabs. */
const CANVAS_STORAGE_PREFIX = 'canvas:'
/** The desktop's storage of a tab whose card's canvas is not known: one account for the whole application. */
const SHARED_STORAGE = 'openatelier:browser'

declare module '@openatelier/canvas/client/contract' {
  interface CanvasComponentStateMap {
    [BROWSER_KIND]: BrowserTabState
  }
}

/** The plugin's package name, under which it gives its icon. */
const PLUGIN = '@openatelier/component-browser'

/** Services required to offer the browser in the grid and as `ctx.browser`. */
export const inject = ['canvas', 'slots', 'locale']

/**
 * The desktop storage account of a card's browser tabs: the canvas's, as all tabs of a canvas share what sites remember.
 * @param cards - the cards of the canvas shown.
 * @param cardId - the card.
 * @returns the account.
 */
function storageAccountOf(cards: CanvasService['cards'], cardId: CardId): string {
  const canvasId = cards.getSnapshot().find(card => card.id === cardId)?.canvasId
  if (canvasId === undefined) return SHARED_STORAGE
  return `${CANVAS_STORAGE_PREFIX}${canvasId}`
}

/**
 * Make the pages of a card's browser tabs: the web page shows iframes; the desktop app shows guests of one storage account.
 * @param desktop - the desktop bridge, if the page runs in the desktop app.
 * @param cards - the cards of the canvas shown.
 * @param cardId - the card.
 * @returns the page factory of the card's tabs.
 */
function pageFactoryOf(desktop: DesktopBrowserBridge | undefined, cards: CanvasService['cards'], cardId: CardId): BrowserPageFactory {
  if (desktop === undefined) return createIframePage
  const storageAccount = storageAccountOf(cards, cardId)
  return options => createElectronPage(options, desktop, () => Promise.resolve(storageAccount))
}

/**
 * Put a new browser tab on the canvas: in the card asked for, or in a new one.
 * @param ctx - the plugin scope, for the canvas.
 * @param state - the record the tab begins with.
 * @param options - where the tab goes, and whether the canvas brings it to the user.
 * @returns what the canvas came to.
 */
function addTabWith(ctx: Context, state: BrowserTabState, options: BrowserOpenOptions) {
  const tab: NewComponent = { kind: BROWSER_KIND, mode: 'state', state }
  const userInitiated = options.userInitiated ?? true
  if (options.cardId !== undefined) return ctx.canvas.addComponent(options.cardId, tab, { userInitiated })
  const near = options.near
  if (near === undefined) return ctx.canvas.createCard({ first: tab, userInitiated })
  return ctx.canvas.createCard({ first: tab, userInitiated, near })
}

/**
 * A tab's name as the canvas shows it: the site's host once the tab is at an address, and the kind's name while it is
 * blank. The card's head takes a kind's name only from a kind that gives no title at all, so the blank tab is named
 * here, and named again when the language changes.
 * @param site - what the sessions know of the tab's address.
 * @param t - the kind's copy, in the language shown.
 * @param language - the language, which may change while the tab is blank.
 * @returns the name, and what tells the canvas it changed.
 */
function tabTitleOf(site: HostObservable<string>, t: TranslateNS<typeof LOCALE>, language: Context['locale']): HostObservable<string> {
  return {
    getSnapshot: () => site.getSnapshot() || t('kind'),
    subscribe: (listener) => {
      const stopSite = site.subscribe(listener)
      const stopLanguage = language.subscribe(listener)
      return () => {
        stopSite()
        stopLanguage()
      }
    },
  }
}

/**
 * Offer the web browser: the kind, its body and `ctx.browser`.
 * @param ctx - browser plugin scope.
 */
export function apply(ctx: Context): void {
  declarePluginIcon(ctx, PLUGIN, { glyph: 'g-globe', color: 'orchid' })
  ctx.effect(() => ctx.locale.register(LOCALE, dictionaries), 'component-browser: locale')
  const t = ctx.locale.bind(LOCALE)
  const desktop = desktopBrowserBridge()
  const cards = ctx.canvas.cards
  const tabs = ctx.canvas.components
  const sessions = createBrowserSessions({
    tabs,
    createPage: cardId => pageFactoryOf(desktop, cards, cardId),
    applicationOrigin: () => window.location.origin,
    // A guest page's new tab opens in the card of the page that asked, without pulling the user to it.
    openRequested: (tabId, url) => {
      const cardId = tabs.getSnapshot().find(tab => tab.id === tabId)?.cardId
      if (cardId === undefined) return
      void service.open({ url, cardId, userInitiated: false }).catch((error: unknown) => {
        console.error('browser: opening the address a page asked for failed', error)
      })
    },
  })
  ctx.effect(() => () => { sessions.dispose() }, 'component-browser: sessions')
  const service = createBrowserService({
    sessions,
    addTab: (state, options) => addTabWith(ctx, state, options),
  })
  ctx.effect(() => ctx.reflect.provide(BROWSER_SERVICE, service), 'component-browser: service')
  const type: CanvasComponentType<BrowserKind> = {
    kind: BROWSER_KIND,
    implementation: BROWSER_IMPLEMENTATION,
    label: () => t('kind'),
    plugin: PLUGIN,
    order: BROWSER_ORDER,
    defaultSize: DEFAULT_SIZE,
    minSize: MIN_SIZE,
    host: 'client',
    multiple: true,
    state: browserStateSchema,
    accepts: {
      [CHAT_SCENES.web]: ({ address }) => {
        if (!/^https?:\/\//iu.test(address)) return undefined
        const tab = sessions.addressTab(address)
        return 'failure' in tab ? undefined : tab
      },
    },
    // The grid's 「浏览器」 opens a blank tab: the record `open()` with no address gives one too.
    start: () => sessions.blankTab(),
    title: ref => tabTitleOf(sessions.titleOf(ref.id), t, ctx.locale),
  }
  ctx.effect(() => ctx.canvas.registerType(type), 'component-browser: kind')
  ctx.effect(() => ctx.slots.inject('canvas.component.body', () => ctx.slots.register({
    name: 'canvas.component.body',
    key: BROWSER_IMPLEMENTATION,
    locale: LOCALE,
    inject: () => ({ sessions, language: () => ctx.locale.getLocale().active }),
  }, BrowserTab)), 'component-browser: body')
}
