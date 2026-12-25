/**
 * The canvas window for the browser's suites: beside the canvas's own probe, a browser probe that injects `browser`
 * and nothing else; a local site for the pages a tab shows; and the helpers that drive a browser tab the way a person
 * does. The window fails its test on a page error, a boot warning or a request off this machine, as the canvas's window
 * does (packages/oa/canvas/tests/support/composition-window.ts). Its opening is written out here rather than changed
 * there: that file is the canvas's, and it takes no probe but its own.
 * @module
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { chromium, type FrameLocator, type Locator, type Page } from 'playwright'
import { expect, onTestFinished } from 'vitest'
import { probeOverlay, verifyBoot } from '../../../canvas/tests/support/composition-window.ts'
import { isolatedEnvironment, startCanvasWeb } from '../../../shell/tests/composition/isolation.ts'
import { endSandbox } from '../../../shell/tests/composition/sandbox-end.ts'

/** The plugin the browser probe is, and the instance its patch layer inserts it as. */
const BROWSER_PROBE_PLUGIN = '@fixture/oa-browser-probe'
const BROWSER_PROBE_ID = 'oa-browser-probe'
/** The first-run notice of a new home, which the first window clicks through. */
const FIRST_RUN_BUTTON = 'Continue'
const FIRST_RUN_TITLE = 'About OpenAtelier 2.0'
/** What the canvas's window counts as a failed boot: the same lines, so a browser tab is held to the same rule. */
const BOOT_WARNING = /web boot: warning:|did not activate|is not declared|layout compat:/u
const LOOPBACK = '127.0.0.1'
const HTTP_NO_CONTENT = 204
const VIEWPORT = { width: 1680, height: 1000 }
const FAVICON = '/favicon.ico'
/** The page that answers late, and how long it keeps a tab loading. */
const SLOW_PAGE = '/slow'
const SLOW_PAGE_MS = 1500
/** Where a page says it went away: a beacon on `pagehide`, which the sandbox lets through. */
const UNLOADED_PREFIX = '/unloaded/'
const HTML_HEADERS = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } as const
/** The links each page carries, by its path; every page also has its own name as title and heading. */
const SITE_LINKS: Readonly<Record<string, string>> = {
  '/one': '<a id="to-two" href="/two">To page two</a>',
  '/two': '<a id="to-one" href="/one">To page one</a>',
}
/** Empty points of the canvas, where its menu comes up: one for the first new card, one clear of it for the next. */
export const MENU_POINT = { x: 350, y: 200 }
export const SECOND_CARD_POINT = { x: 1100, y: 300 }
/** Where the Host files the canvas's documents under a home. */
const CANVAS_DOCUMENTS = 'openatelier_canvas'
/** What a tab's record says of its navigation once no request is waiting: the page arrived, or it moved on unreadable. */
const NAVIGATION_AT_REST = ['known', 'unknown']
/** Where a drag with ⇧⌘ starts and how far it goes at most: the canvas follows the pointer. */
const PAN_FROM = { x: 1500, y: 900 }
const PAN_STEP = 1200
const PAN_MOVE_STEPS = 8
/** The keys that type over what an input holds, in the browser a suite drives. */
const SELECT_ALL = 'Meta+A'
const SUBMIT = 'Enter'
/** How many pointer moves a drag of a card's edge is made of. */
const EDGE_DRAG_STEPS = 6

/**
 * The browser probe's client module, in the shape the canvas's probe is written: a plugin that injects `browser` and
 * nothing else, and puts the service on the window as it is. That it activates at all is the proof that `ctx.browser`
 * is a service of its own.
 */
const BROWSER_PROBE_CLIENT = `window.__OA_BROWSER_SEEN__={};window.__OA_BROWSER_STOPS__=[];
window.__ModuleLoader__.load({id:'${BROWSER_PROBE_PLUGIN}',factory:require=>({
  inject:['browser'],
  apply(ctx){
    const browser=ctx.browser
    window.__OA_BROWSER_PROBE__={
      open:options=>browser.open(options),
      navigate:(tabId,url)=>browser.navigate(tabId,url),
      goBack:tabId=>browser.goBack(tabId),
      goForward:tabId=>browser.goForward(tabId),
      reload:tabId=>browser.reload(tabId),
      getSnapshot:tabId=>browser.getSnapshot(tabId),
      watch:tabId=>{
        const seen=[]
        window.__OA_BROWSER_SEEN__[tabId]=seen
        seen.push(browser.getSnapshot(tabId))
        window.__OA_BROWSER_STOPS__.push(browser.subscribe(tabId,()=>seen.push(browser.getSnapshot(tabId))))
      },
      seen:tabId=>window.__OA_BROWSER_SEEN__[tabId]??[],
    }
  }
})})`

/*
 * What crosses `page.evaluate` is plain data. These are the shapes of `ctx.browser`'s answers as the window hands them
 * out (packages/oa/component-browser/src/contract.ts has them with branded ids); they are written out here because a
 * suite of the window is checked with the Host program, which does not hold the package's browser-side contract.
 */

/** A tab `open` made. */
export interface OpenedTab {
  readonly status: 'opened'
  readonly tabId: string
  readonly cardId: string
}

/** Why `open` opened nothing: the address broke the rule, or the canvas did not add the tab. */
export type OpenRefusal =
  | { readonly kind: 'address'; readonly failure: string }
  | { readonly kind: 'canvas'; readonly result: unknown }

/** What `ctx.browser.open` answered. */
export type OpenAnswer = OpenedTab | { readonly status: 'rejected'; readonly reason: OpenRefusal }

/** What a command sent to a tab came to. */
export type CommandAnswer =
  | { readonly status: 'done' }
  | { readonly status: 'rejected'; readonly reason: string }

/** The options of `open` as a suite writes them. */
export interface OpenOptions {
  readonly url?: string
  readonly cardId?: string
  readonly near?: string
  readonly userInitiated?: boolean
}

/** `ctx.browser` as the browser probe puts it on the window. */
export interface BrowserProbe {
  /** Open a tab: blank without options. */
  open(options?: OpenOptions): Promise<OpenAnswer>
  navigate(tabId: string, url: string): Promise<CommandAnswer>
  goBack(tabId: string): Promise<CommandAnswer>
  goForward(tabId: string): Promise<CommandAnswer>
  reload(tabId: string): Promise<CommandAnswer>
  /** The tab's snapshot; undefined when no browser tab of that id is on the canvas shown. */
  getSnapshot(tabId: string): Promise<TabSnapshot | undefined>
  /** Collect the tab's snapshot now and at each change. */
  watch(tabId: string): Promise<void>
  /** The snapshots collected so far, oldest first; none before `watch`. */
  seen(tabId: string): Promise<TabSnapshot[]>
}

/** The fields of a tab's snapshot a suite reads; whatever else it carries is left alone. */
export interface TabSnapshot {
  readonly tabId: string
  /** The address the page is at; absent while the tab is blank. */
  readonly url?: string
  readonly title: string
  readonly isLoading: boolean
  readonly canGoBack: boolean
  readonly canGoForward: boolean
  readonly isAttached: boolean
  readonly [field: string]: unknown
}

declare global {
  interface Window {
    __OA_BROWSER_PROBE__: BrowserProbe
    /** The snapshots each watched tab published, by tab id. */
    __OA_BROWSER_SEEN__: Record<string, TabSnapshot[]>
    /** The subscriptions of the watched tabs, kept so nothing collects them. */
    __OA_BROWSER_STOPS__: (() => void)[]
  }
}

/** One page of the site: its name as title and heading, its links, and the beacon for when it goes away. */
function sitePage(path: string): string {
  const name = path.slice(1)
  return `<!doctype html><html><head><meta charset="utf-8"><title>${name}</title></head><body>
<h1>Page ${name}</h1>${SITE_LINKS[path] ?? ''}
<script>addEventListener('pagehide',function(){navigator.sendBeacon('${UNLOADED_PREFIX}${name}')})</script>
</body></html>`
}

/** The local site a browser tab shows pages from. */
export interface TestSite {
  /** The address of one of the site's pages. */
  page(path: string): string
  /** The pages asked for, in order; a favicon or a page going away is not among them. */
  readonly requests: string[]
  /** The pages that said they went away, in order. */
  readonly unloaded: string[]
}

/** Start the site on this machine; nothing a tab shows is asked from anywhere else. */
export async function startTestSite(): Promise<TestSite> {
  const requests: string[] = []
  const unloaded: string[] = []
  const delayedAnswers: Set<NodeJS.Timeout> = new Set()
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', `http://${LOOPBACK}`).pathname
    if (path === FAVICON) {
      response.writeHead(HTTP_NO_CONTENT).end()
      return
    }
    if (path.startsWith(UNLOADED_PREFIX)) {
      unloaded.push(path.slice(UNLOADED_PREFIX.length))
      response.end()
      return
    }
    requests.push(path)
    const answer = (): void => {
      response.writeHead(200, HTML_HEADERS)
      response.end(sitePage(path))
    }
    if (path !== SLOW_PAGE) {
      answer()
      return
    }
    const timer = setTimeout(() => {
      delayedAnswers.delete(timer)
      answer()
    }, SLOW_PAGE_MS)
    delayedAnswers.add(timer)
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, LOOPBACK, () => {
      server.off('error', reject)
      resolve()
    })
  })
  onTestFinished(() => {
    for (const timer of delayedAnswers) clearTimeout(timer)
    server.closeAllConnections()
    server.close()
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('the test site has no port')
  const origin = `http://${LOOPBACK}:${String(address.port)}`
  return { page: path => `${origin}${path}`, requests, unloaded }
}

/** One plugin a patch layer inserts: its instance id and its entry file. */
interface InsertedPlugin {
  readonly id: string
  readonly name: string
}

/** Write the browser probe under the sandbox home, into the patch layer the canvas probe is in. */
function browserProbePatch(home: string): string {
  const root = join(home, 'browser-probe')
  mkdirSync(root)
  writeFileSync(join(root, 'package.json'), JSON.stringify({
    name: BROWSER_PROBE_PLUGIN, version: '1.0.0', type: 'module',
    exports: { '.': './index.js', './client': './client.js' },
    dsh: { client: { platform: 'web' } },
  }))
  writeFileSync(join(root, 'index.js'), 'export function apply() {}')
  writeFileSync(join(root, 'client.js'), BROWSER_PROBE_CLIENT)
  const layers = JSON.parse(readFileSync(probeOverlay(home, 'fixed'), 'utf8')) as { readonly insert?: readonly InsertedPlugin[] }[]
  const canvasLayer = layers[0]
  if (canvasLayer?.insert === undefined) throw new Error('the canvas probe patch inserts nothing')
  const plugins = [...canvasLayer.insert, { id: BROWSER_PROBE_ID, name: join(root, 'index.js') }]
  const patch = join(root, 'probe.yml')
  writeFileSync(patch, JSON.stringify([{ insert: plugins }, ...layers.slice(1)]))
  return patch
}

/**
 * Make a test window fail its test on a page error, a boot warning or a request off this machine, which it blocks.
 * @param page - the window, before it loads the canvas.
 * @returns letting through the errors a test brings about on purpose, matched by a pattern.
 */
async function watchWindow(page: Page): Promise<(expected: RegExp) => void> {
  page.setDefaultTimeout(8000)
  const errors: string[] = []
  const expected: RegExp[] = []
  page.on('pageerror', (error) => { errors.push(error.message) })
  page.on('console', (line) => {
    if (BOOT_WARNING.test(line.text())) errors.push(line.text())
  })
  await page.route('**/*', async (route) => {
    if (new URL(route.request().url()).hostname === LOOPBACK) return route.continue()
    errors.push(`Unexpected browser request to ${new URL(route.request().url()).hostname}`)
    await route.abort()
  })
  onTestFinished(() => {
    expect(errors.filter(error => !expected.some(pattern => pattern.test(error)))).toEqual([])
  })
  return (pattern) => { expected.push(pattern) }
}

/** Load the canvas, wait until both probes are there, and click through the first-run notice of a new home. */
async function launch(page: Page, url: string, isFirstRun: boolean): Promise<void> {
  await page.goto(url)
  await verifyBoot(page)
  await page.waitForFunction('!!window.__OA_BROWSER_PROBE__')
  if (!isFirstRun) return
  const next = page.getByRole('button', { name: FIRST_RUN_BUTTON, exact: true })
  await next.waitFor()
  await page.getByText(FIRST_RUN_TITLE, { exact: true }).waitFor()
  await next.click()
  await next.waitFor({ state: 'hidden' })
}

/** The canvas window with both probes, and what a suite does to it. */
export interface BrowserWindow {
  readonly page: Page
  /** The sandbox home the Host keeps the canvas's records in; it lives across `restart`. */
  readonly home: string
  /** Let a page error through, by pattern; a test names the errors it brings about on purpose. */
  allowErrors(expected: RegExp): void
  /** Stop the Host, start it on the port it had and bring the window back: what reopening the application does. */
  restart(): Promise<void>
}

/** Open the canvas window, in English and dark, with the canvas probe and the browser probe. */
export async function openBrowserCanvas(): Promise<BrowserWindow> {
  const sandbox = isolatedEnvironment()
  endSandbox(sandbox)
  const probe = browserProbePatch(sandbox.home)
  let web = await startCanvasWeb(sandbox, { probe })
  onTestFinished(() => web.stop())
  const browser = await chromium.launch({ headless: true })
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: VIEWPORT, locale: 'en-US', colorScheme: 'dark' })
  const allowErrors = await watchWindow(page)
  await launch(page, web.url, true)
  return {
    page,
    home: sandbox.home,
    allowErrors,
    restart: async () => {
      // The Host answers on the port it had, so what the window stored is still its own.
      await page.goto('about:blank')
      await web.stop()
      web = await startCanvasWeb(sandbox, { probe, port: new URL(web.url).port })
      await launch(page, web.url, false)
    },
  }
}

/** How another window looks: its language and its pixel ratio. */
export interface WindowLook {
  readonly locale: string
  readonly deviceScaleFactor: number
}

/**
 * Another window on the canvas of `first`, the way a second browser tab shows it: the same Host, signed in as the first
 * window is, with a size, a language and a pixel ratio of its own.
 * @param first - the suite's first window.
 * @param viewport - the new window's size.
 * @param look - its language and pixel ratio.
 * @returns the new window, booted, with both probes.
 */
export async function openAnotherCanvasWindow(
  first: Page, viewport: { readonly width: number; readonly height: number }, look: WindowLook,
): Promise<Page> {
  const browser = first.context().browser()
  if (browser === null) throw new Error('the first window has no browser')
  const context = await browser.newContext({
    storageState: await first.context().storageState(), viewport, locale: look.locale, colorScheme: 'dark',
    deviceScaleFactor: look.deviceScaleFactor,
  })
  onTestFinished(() => context.close())
  const page = await context.newPage()
  await watchWindow(page)
  await launch(page, first.url(), false)
  return page
}

/** `ctx.browser` through the browser probe: every call runs inside the page, where the service lives. */
export function browserProbe(page: Page): BrowserProbe {
  return {
    open: async options => page.evaluate(options => window.__OA_BROWSER_PROBE__.open(options), options),
    navigate: async (tabId, url) =>
      page.evaluate(([tabId, url]) => window.__OA_BROWSER_PROBE__.navigate(tabId, url), [tabId, url] as const),
    goBack: async tabId => page.evaluate(tabId => window.__OA_BROWSER_PROBE__.goBack(tabId), tabId),
    goForward: async tabId => page.evaluate(tabId => window.__OA_BROWSER_PROBE__.goForward(tabId), tabId),
    reload: async tabId => page.evaluate(tabId => window.__OA_BROWSER_PROBE__.reload(tabId), tabId),
    getSnapshot: tabId => page.evaluate(tabId => window.__OA_BROWSER_PROBE__.getSnapshot(tabId), tabId),
    watch: async (tabId) => {
      await page.evaluate(async (tabId) => { await window.__OA_BROWSER_PROBE__.watch(tabId) }, tabId)
    },
    seen: tabId => page.evaluate(tabId => window.__OA_BROWSER_PROBE__.seen(tabId), tabId),
  }
}

/** What the helpers click by name, in the language of the window they drive. */
export interface Words {
  /** The canvas menu's item that makes a blank card. */
  readonly newCard: string
  /** The card head's button that adds a tab, which shows the grid. */
  readonly addTab: string
}

export const ENGLISH: Words = { newCard: 'New card', addTab: 'Add another tab' }
export const CHINESE: Words = { newCard: '新增卡片', addTab: '新增页签' }

/** The body of a browser tab, the page it shows, and the tile the grid offers the kind by. */
export const browserBody = '[data-oa-browser]'
export const pageFrame = 'iframe[data-sidebar-browser-frame]'
export const gridTile = '[data-oa-grid] button[data-kind="openatelier.browser"]'
/** The name the toolbar's buttons and the tab's texts go by, in English: as the dictionary has them. */
export const EN = {
  kind: 'Browser',
  start: 'Enter an HTTP(S) address to start browsing',
  back: 'Back',
  forward: 'Forward',
  reload: 'Reload',
  external: 'Open in system browser',
  liftSandbox: 'Disable sandbox restrictions',
  restoreSandbox: 'Restore sandbox restrictions',
  sandboxWarning: 'Sandbox restrictions are disabled;',
  restorePrevious: 'Previously opened',
  restorePage: 'Restore page',
  addressChanged: 'URL changed',
  addressUnknown: 'The page navigated; this carrier cannot read its new URL.',
  refusedProtocol: 'Only HTTP and HTTPS addresses are supported.',
  refusedCredentials: 'Addresses cannot contain a username or password.',
  refusedApplication: 'The embedded browser cannot open the OpenAtelier application itself.',
} as const

/** The address bar of the browser tab a card shows. */
export function addressBar(card: Locator): Locator {
  return card.locator(`${browserBody} input`)
}

/** One button of the toolbar of the browser tab a card shows, by the name it announces. */
export function tool(card: Locator, name: string): Locator {
  return card.locator(browserBody).getByRole('button', { name, exact: true })
}

/** The page the browser tab a card shows. */
export function pageOf(card: Locator): FrameLocator {
  return card.frameLocator(pageFrame)
}

/** Wait until the page a card shows has this text as its heading. */
export async function showsHeading(card: Locator, text: string): Promise<void> {
  await expect.poll(() => pageOf(card).locator('h1').innerText()).toBe(text)
}

/** Wait until the tab's address bar holds this address. */
export async function showsAddress(card: Locator, url: string): Promise<void> {
  await expect.poll(() => addressBar(card).inputValue()).toBe(url)
}

/** Wait until the tab's body says this, or stops saying it. */
export async function bodySays(card: Locator, text: string, says: boolean = true): Promise<void> {
  await expect.poll(async () => (await card.locator(browserBody).innerText()).includes(text)).toBe(says)
}

/** Wait until one toolbar button is enabled, or is not. */
export async function toolWorks(card: Locator, name: string, works: boolean): Promise<void> {
  await expect.poll(() => tool(card, name).isEnabled()).toBe(works)
}

/** Wait until the card shows a page, or shows none: only a tab that is shown has one. */
export async function showsPage(card: Locator, shows: boolean = true): Promise<void> {
  await expect.poll(() => card.locator(pageFrame).count()).toBe(shows ? 1 : 0)
}

/** Wait until the card head says the tab's name. */
export async function headSays(card: Locator, text: string): Promise<void> {
  await expect.poll(async () => (await card.locator('[data-oa-card-head]').innerText()).includes(text)).toBe(true)
}

/** Wait until an element has an attribute with this value, or has it not at all (`null`). */
export async function hasAttribute(locator: Locator, name: string, value: string | null): Promise<void> {
  await expect.poll(() => locator.getAttribute(name)).toBe(value)
}

/** Wait until an element is the one the document's keyboard focus is on. */
export async function hasKeyboardFocus(locator: Locator): Promise<void> {
  await expect.poll(() => locator.evaluate(element => element === document.activeElement)).toBe(true)
}

/** The fields of a tab's record as the Host stored it under a home. */
interface StoredTabRecord {
  readonly record?: {
    readonly id?: string
    readonly state?: { readonly navigation?: { readonly status?: string } }
  }
}

/** What the Host's record of a tab says of its navigation; undefined until the record is there. */
function storedNavigationOf(home: string, tabId: string): string | undefined {
  const documents = readdirSync(home, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.json') && entry.parentPath.includes(CANVAS_DOCUMENTS))
    .map(entry => JSON.parse(readFileSync(join(entry.parentPath, entry.name), 'utf8')) as StoredTabRecord)
  return documents.find(document => document.record?.id === tabId)?.record?.state?.navigation?.status
}

/**
 * Wait until the Host's own record of a tab has no request waiting: the page arrived, or it moved on to an address the
 * carrier cannot read. The canvas writes a tab's state there in its own time, so a suite that stops the Host reads it
 * first, or the application would reopen from an older record.
 * @param home - the sandbox home the Host keeps its records in.
 * @param tabId - the tab.
 */
export async function hostRecordIsAtRest(home: string, tabId: string): Promise<void> {
  const isAtRest = (): boolean => NAVIGATION_AT_REST.includes(storedNavigationOf(home, tabId) ?? '')
  await expect.poll(isAtRest).toBe(true)
}

/** The ids of the tabs on the canvas shown, as the canvas's own probe lists them. */
export async function tabsOnCanvas(page: Page): Promise<string[]> {
  return page.evaluate(() => window.__OA_PROBE__.sessions().map(([id]) => id))
}

/**
 * Make a blank card the way a person does: the canvas's menu, then its item for a new card. Answered by its id, so it
 * is still found once its grid tab has turned into a component.
 * @param page - the window.
 * @param words - what the window's menu calls a new card.
 * @param at - an empty point of the canvas to call the menu on.
 */
export async function newBlankCard(
  page: Page, words: Words, at: { readonly x: number; readonly y: number } = MENU_POINT,
): Promise<Locator> {
  const cards = page.locator('[data-oa-card]')
  const before = await cards.count()
  await page.mouse.click(at.x, at.y, { button: 'right' })
  await page.getByText(words.newCard, { exact: true }).click()
  await expect.poll(() => cards.count()).toBe(before + 1)
  const blank = cards.filter({ has: page.locator(gridTile) }).last()
  const cardId = await blank.getAttribute('data-oa-card')
  if (cardId === null) throw new Error('the new card has no id')
  return page.locator(`[data-oa-card="${cardId}"]`)
}

/** Pick the browser in the grid of a card, which turns the grid tab into a blank browser tab. */
export async function pickBrowser(card: Locator): Promise<void> {
  await card.locator(gridTile).click()
  await card.locator(browserBody).waitFor()
}

/** Make a blank card and pick the browser in it. */
export async function browserCard(page: Page, words: Words = ENGLISH): Promise<Locator> {
  const card = await newBlankCard(page, words)
  await pickBrowser(card)
  return card
}

/** Type an address into the tab's bar as a person does, over what is there, and press Enter. */
export async function typeAddress(page: Page, card: Locator, url: string): Promise<void> {
  const bar = addressBar(card)
  await bar.click()
  await page.keyboard.press(SELECT_ALL)
  await page.keyboard.insertText(url)
  await expect.poll(() => bar.inputValue()).toBe(url)
  await page.keyboard.press(SUBMIT)
}

/** The ids of the tabs a card's head lists, left to right. */
export async function tabIds(card: Locator): Promise<string[]> {
  const ids = await card.locator('[role="tab"]').evaluateAll(tabs => tabs.map(tab => tab.getAttribute('data-tab')))
  return ids.filter((id): id is string => id !== null)
}

/** Close one tab of a card from its own ✕. */
export async function closeTab(page: Page, tabId: string): Promise<void> {
  await page.locator(`[data-tab="${tabId}"]`).locator('[data-oa-tab-close]').click()
}

/**
 * Drag one straight edge of a card: to the right or down by `by` screen pixels when it is positive, the other way
 * when negative. The canvas stops the card at the least size its kind allows.
 * @param page - the window.
 * @param card - the card.
 * @param edge - `e` for the right edge, `s` for the bottom one.
 * @param by - how far, in screen pixels.
 */
export async function dragEdge(page: Page, card: Locator, edge: 'e' | 's', by: number): Promise<void> {
  const handle = await card.locator(`[data-edge="${edge}"]`).boundingBox()
  if (handle === null) throw new Error(`the card has no "${edge}" edge`)
  const start = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 }
  const end = edge === 'e' ? { x: start.x + by, y: start.y } : { x: start.x, y: start.y + by }
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: EDGE_DRAG_STEPS })
  await page.mouse.up()
}

/** Move the canvas with ⇧⌘ by `dx` screen pixels, in drags short enough for the window. */
export async function panCanvas(page: Page, dx: number): Promise<void> {
  await page.keyboard.down('Shift')
  await page.keyboard.down('Meta')
  let remaining = dx
  while (remaining !== 0) {
    const step = Math.max(-PAN_STEP, Math.min(PAN_STEP, remaining))
    // A drag to the right starts as far left as it needs room for; one to the left starts where there is room.
    const from = step > 0 ? { x: PAN_FROM.x - PAN_STEP, y: PAN_FROM.y } : PAN_FROM
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + step, from.y, { steps: PAN_MOVE_STEPS })
    await page.mouse.up()
    remaining -= step
  }
  await page.keyboard.up('Meta')
  await page.keyboard.up('Shift')
}
