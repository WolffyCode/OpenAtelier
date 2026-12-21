/**
 * A browser tab in the real canvas window (0321, task B): the kind in the grid, the page at a typed address, Back,
 * Forward and Reload, tabs apart, the page let go, the sandbox, refused addresses, the card's size and sight, the
 * keyboard focus, the state after the application reopens; and `ctx.browser` through a probe that injects `browser`
 * and nothing else. Each test opens its own window on a real Host, dark and headless.
 * @module
 */
import type { Locator, Page } from 'playwright'
import { describe, expect, it } from 'vitest'
import {
  EN, ENGLISH, SECOND_CARD_POINT, type BrowserProbe, type CommandAnswer, type OpenAnswer, type OpenedTab, type TabSnapshot,
  addressBar, bodySays, browserBody, browserCard, browserProbe, closeTab, dragEdge, gridTile, hasAttribute,
  hasKeyboardFocus, headSays, hostRecordSaysLoaded, newBlankCard, pageFrame, pageOf, openBrowserCanvas, panCanvas,
  pickBrowser, showsAddress, showsHeading, showsPage, tabsOnCanvas,
  startTestSite, tabIds, tool, toolWorks, typeAddress,
} from './support/browser-window.ts'

const BROWSER_KIND = 'openatelier.browser'
const CHAT_KIND = 'openatelier.chat'
const CHAT_TREE_KIND = 'openatelier.chat-tree'
const GLYPH = 'g-globe'
/**
 * DSH's rule for the page's iframe, written out here once: the attribute the kernel puts on a real iframe must be
 * exactly this, whatever the constant is called.
 */
const DSH_SANDBOX = 'allow-scripts allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox'
/** The site's pages are at this host, which is the title a web tab gives them. */
const SITE_HOST = '127.0.0.1'
/** How far the card's right edge is dragged out, and the least the page must grow with it. */
const WIDEN_BY = 120
const LEAST_GROWTH = 40
/** The least size the kind allows a card, and how far past it the edges are dragged. */
const LEAST_SIZE = { width: 320, height: 220 }
const SHRINK_BY = 400
/** How far the canvas is panned to put a card out of sight: past the window and its half again. */
const OUT_OF_SIGHT_BY = 2600
/** A pixel of slack for what is drawn at a fraction. */
const PIXEL = 1
const PAGE_HEADING = {
  one: 'Page one',
  two: 'Page two',
  three: 'Page three',
} as const

/** The card `open` made the tab in. */
function cardOf(page: Page, opened: OpenedTab): Locator {
  return page.locator(`[data-oa-card="${opened.cardId}"]`)
}

/** The tab `open` made, or the test ends saying why it did not. */
function openedTab(answer: OpenAnswer): OpenedTab {
  if (answer.status !== 'opened') throw new Error(`the tab did not open: ${JSON.stringify(answer.reason)}`)
  return answer
}

/** The command came to `done`, or the test ends saying why it did not. */
function done(answer: CommandAnswer): void {
  expect(answer).toEqual({ status: 'done' })
}

/** A tab's snapshot without the field that is the tab's own, so two tabs' can be compared. */
async function snapshotWithoutId(probe: BrowserProbe, tabId: string): Promise<Record<string, unknown>> {
  const snapshot = await probe.getSnapshot(tabId)
  if (snapshot === undefined) throw new Error(`no snapshot of ${tabId}`)
  return Object.fromEntries(Object.entries(snapshot).filter(([key]) => key !== 'tabId'))
}

/** Wait until the tab's latest snapshot has these fields. */
async function latestSnapshotIs(probe: BrowserProbe, tabId: string, fields: Partial<TabSnapshot>): Promise<void> {
  await expect.poll(async () => {
    const latest = (await probe.seen(tabId)).at(-1)
    if (latest === undefined) return 'no snapshot yet'
    const missed = Object.entries(fields).filter(([key, value]) => JSON.stringify(latest[key]) !== JSON.stringify(value))
    return missed.length === 0 ? 'as expected' : `still ${JSON.stringify(missed.map(([key]) => [key, latest[key]]))}`
  }, { message: `the latest snapshot of ${tabId} should have ${JSON.stringify(fields)}` }).toBe('as expected')
}

describe('a browser tab on the canvas', () => {
  it('is offered in a new card\'s grid after the chat kinds, and opens blank in that card with the address bar ready', async () => {
    const { page } = await openBrowserCanvas()
    const card = await newBlankCard(page, ENGLISH)
    const cardsWithGrid = await page.locator('[data-oa-card]').count()
    const tiles = card.locator('[data-oa-grid] button')
    const kinds = await tiles.evaluateAll((items: HTMLElement[]) => items.map(item => item.getAttribute('data-kind') ?? ''))
    const browserAt = kinds.indexOf(BROWSER_KIND)
    const chatAt = kinds.indexOf(CHAT_KIND)
    const chatTreeAt = kinds.indexOf(CHAT_TREE_KIND)
    expect(browserAt).toBeGreaterThanOrEqual(0)
    expect(chatAt).toBeGreaterThanOrEqual(0)
    expect(chatTreeAt).toBeGreaterThanOrEqual(0)
    expect(browserAt).toBeGreaterThan(chatAt)
    expect(browserAt).toBeGreaterThan(chatTreeAt)
    const tile = tiles.nth(browserAt)
    expect(await tile.innerText()).toBe(EN.kind)
    expect(await tile.locator(`[data-oa-icon="${GLYPH}"]`).count()).toBe(1)

    await tile.click()
    await card.locator(browserBody).waitFor()

    // Still the same card, with a browser tab where the grid was.
    expect(await page.locator('[data-oa-card]').count()).toBe(cardsWithGrid)
    expect(await card.locator(gridTile).count()).toBe(0)
    await headSays(card, EN.kind)
    expect(await card.locator(`[data-oa-card-head] [data-oa-icon="${GLYPH}"]`).count()).toBe(1)
    await bodySays(card, EN.start)
    await showsAddress(card, '')
    await showsPage(card, false)
    // Nothing to go back or forward to, nothing to reload or to open elsewhere.
    for (const name of [EN.back, EN.forward, EN.reload, EN.external]) await toolWorks(card, name, false)
    // The canvas gave the tab the keyboard and the bar took it: an address can be typed at once.
    await hasKeyboardFocus(addressBar(card))
  })

  it('shows the page at the address typed into its bar, and names its tab after the site', async () => {
    const { page } = await openBrowserCanvas()
    const site = await startTestSite()
    const card = await browserCard(page)
    const url = site.page('/one')

    await typeAddress(page, card, url)

    await showsHeading(card, PAGE_HEADING.one)
    await showsAddress(card, url)
    await headSays(card, SITE_HOST)
    await bodySays(card, EN.start, false)
    await toolWorks(card, EN.reload, true)
    await toolWorks(card, EN.external, true)
    expect(site.requests).toEqual(['/one'])
  })

  it('goes back, forward and reloads through the addresses it was given', async () => {
    const { page } = await openBrowserCanvas()
    const site = await startTestSite()
    const card = await browserCard(page)
    const one = site.page('/one')
    const two = site.page('/two')
    await typeAddress(page, card, one)
    await typeAddress(page, card, two)
    await showsHeading(card, PAGE_HEADING.two)
    await toolWorks(card, EN.back, true)
    await toolWorks(card, EN.forward, false)

    await tool(card, EN.back).click()
    await showsHeading(card, PAGE_HEADING.one)
    await showsAddress(card, one)
    await toolWorks(card, EN.forward, true)

    await tool(card, EN.forward).click()
    await showsHeading(card, PAGE_HEADING.two)
    await showsAddress(card, two)

    await tool(card, EN.reload).click()
    await showsHeading(card, PAGE_HEADING.two)
    // Each step asked the site for its page once.
    expect(site.requests).toEqual(['/one', '/two', '/one', '/two', '/two'])
  })

  it('says so when the page moves on to an address it cannot read, and takes the next address', async () => {
    const { page } = await openBrowserCanvas()
    const site = await startTestSite()
    const card = await browserCard(page)
    const one = site.page('/one')
    await typeAddress(page, card, one)
    // A link inside the page: the iframe loads another document, whose address the web carrier cannot read.
    await pageOf(card).locator('#to-two').click()
    await showsHeading(card, PAGE_HEADING.two)

    await bodySays(card, EN.addressChanged)
    await bodySays(card, EN.addressUnknown)
    // The bar keeps the address last asked for; opening it elsewhere is off, as are Back and Forward.
    await showsAddress(card, one)
    await toolWorks(card, EN.back, false)
    await toolWorks(card, EN.forward, false)
    await toolWorks(card, EN.external, false)

    await typeAddress(page, card, site.page('/two'))
    await showsHeading(card, PAGE_HEADING.two)
    await bodySays(card, EN.addressChanged, false)
    // The addresses the tab was given are its history again, from the one before the page moved on.
    await toolWorks(card, EN.back, true)
    await tool(card, EN.back).click()
    await showsHeading(card, PAGE_HEADING.one)
    await showsAddress(card, one)
  })

  it('keeps two browser tabs of one card apart, and lets the closed tab\'s page go', async () => {
    const { page } = await openBrowserCanvas()
    const site = await startTestSite()
    const probe = browserProbe(page)
    const card = await browserCard(page)
    const one = site.page('/one')
    const three = site.page('/three')
    await typeAddress(page, card, one)
    // The head's button for another tab: a grid, and the browser picked in it.
    await card.locator('[data-oa-card-head]').getByRole('button', { name: ENGLISH.addTab, exact: true }).click()
    await pickBrowser(card)
    await typeAddress(page, card, three)
    const [first, second] = await tabIds(card)
    if (first === undefined || second === undefined) throw new Error('the card does not list two tabs')

    // Back and forth: each tab keeps its own address and page.
    await card.locator(`[data-tab="${first}"]`).click()
    await showsHeading(card, PAGE_HEADING.one)
    await showsAddress(card, one)
    await card.locator(`[data-tab="${second}"]`).click()
    await showsHeading(card, PAGE_HEADING.three)
    await showsAddress(card, three)

    const goneBefore = site.unloaded.length
    await closeTab(page, second)
    await expect.poll(() => card.locator(`[data-tab="${second}"]`).count()).toBe(0)
    // The page of the closed tab said it went away, once.
    await expect.poll(() => site.unloaded.slice(goneBefore)).toEqual(['three'])
    // The canvas no longer lists the tab, and the service knows it is gone.
    expect(await tabsOnCanvas(page)).not.toContain(second)
    expect(await probe.getSnapshot(second)).toBeUndefined()
    expect(await probe.navigate(second, site.page('/two'))).toEqual({ status: 'rejected', reason: 'missing-tab' })
    // The other tab is where it was, and its page was never let go.
    await showsHeading(card, PAGE_HEADING.one)
    await showsAddress(card, one)
    expect(site.unloaded.slice(goneBefore)).toEqual(['three'])
  })

  it('shows its page under DSH\'s sandbox, lifted only with a warning, and puts it back', async () => {
    const { page } = await openBrowserCanvas()
    const site = await startTestSite()
    const card = await browserCard(page)
    await typeAddress(page, card, site.page('/one'))
    await showsHeading(card, PAGE_HEADING.one)
    const frame = card.locator(pageFrame)

    expect(await frame.getAttribute('sandbox')).toBe(DSH_SANDBOX)
    await bodySays(card, EN.sandboxWarning, false)

    const askedBefore = site.requests.length
    await tool(card, EN.liftSandbox).click()
    await bodySays(card, EN.sandboxWarning)
    // Lifting the sandbox shows the page again.
    await expect.poll(() => site.requests.length).toBe(askedBefore + 1)
    await expect.poll(() => frame.getAttribute('sandbox')).toBeNull()
    await showsHeading(card, PAGE_HEADING.one)

    await tool(card, EN.restoreSandbox).click()
    await expect.poll(() => frame.getAttribute('sandbox')).toBe(DSH_SANDBOX)
    await bodySays(card, EN.sandboxWarning, false)
    await showsHeading(card, PAGE_HEADING.one)
  })

  it('refuses the addresses DSH refused, each in its own words, and loads nothing of them', async () => {
    const { page } = await openBrowserCanvas()
    const site = await startTestSite()
    const card = await browserCard(page)
    const alert = card.locator(browserBody).getByRole('alert')
    const sitePort = new URL(site.page('/one')).port
    const refusals: readonly (readonly [string, string])[] = [
      ['file:///etc/hosts', EN.refusedProtocol],
      ['javascript:window.name="x"', EN.refusedProtocol],
      [`http://name:secret@${SITE_HOST}:${sitePort}/one`, EN.refusedCredentials],
      [new URL(page.url()).origin, EN.refusedApplication],
    ]
    for (const [address, words] of refusals) {
      await typeAddress(page, card, address)
      await expect.poll(() => alert.innerText()).toBe(words)
      await showsPage(card, false)
    }
    expect(site.requests).toEqual([])

    await typeAddress(page, card, site.page('/one'))
    await showsHeading(card, PAGE_HEADING.one)
    await expect.poll(() => alert.count()).toBe(0)
  })

  it('is as large as its card\'s body, grows with the card, and keeps the card from growing smaller than the kind allows', async () => {
    const { page } = await openBrowserCanvas()
    const site = await startTestSite()
    const card = await browserCard(page)
    await typeAddress(page, card, site.page('/one'))
    await showsHeading(card, PAGE_HEADING.one)
    const body = card.locator('[data-oa-card-body]')
    const frame = card.locator(pageFrame)

    const bodyBefore = await body.boundingBox()
    const frameBefore = await frame.boundingBox()
    if (bodyBefore === null || frameBefore === null) throw new Error('the card shows no page')
    expect(Math.abs(frameBefore.width - bodyBefore.width)).toBeLessThanOrEqual(PIXEL)

    await dragEdge(page, card, 'e', WIDEN_BY)
    const hasGrown = async (): Promise<boolean> => ((await body.boundingBox())?.width ?? 0) >= bodyBefore.width + LEAST_GROWTH
    await expect.poll(hasGrown).toBe(true)

    const bodyAfter = await body.boundingBox()
    const frameAfter = await frame.boundingBox()
    if (bodyAfter === null || frameAfter === null) throw new Error('the widened card shows no page')
    expect(Math.abs(frameAfter.width - bodyAfter.width)).toBeLessThanOrEqual(PIXEL)
    expect(frameAfter.width - frameBefore.width).toBe(bodyAfter.width - bodyBefore.width)
    // The body does not scroll sideways: the page fits it.
    const overflow = await body.evaluate((element: HTMLElement) => element.scrollWidth - element.clientWidth)
    expect(overflow).toBeLessThanOrEqual(PIXEL)
    await showsHeading(card, PAGE_HEADING.one)

    // Drawn in further than the kind allows, the card stops at the kind's least size, and the tab still works there.
    await dragEdge(page, card, 'e', -SHRINK_BY)
    await dragEdge(page, card, 's', -SHRINK_BY)
    await expect.poll(async () => Math.round((await card.boundingBox())?.width ?? 0)).toBe(LEAST_SIZE.width)
    expect(Math.round((await card.boundingBox())?.height ?? 0)).toBe(LEAST_SIZE.height)
    await showsHeading(card, PAGE_HEADING.one)
    await showsAddress(card, site.page('/one'))
    const leastBody = await body.boundingBox()
    const leastFrame = await frame.boundingBox()
    if (leastBody === null || leastFrame === null) throw new Error('the smallest card shows no page')
    expect(Math.abs(leastFrame.width - leastBody.width)).toBeLessThanOrEqual(PIXEL)
    expect(leastFrame.height).toBeGreaterThan(0)
  })

  it('is let go with its card out of sight, and loads its address again when the card is back', async () => {
    const { page } = await openBrowserCanvas()
    const site = await startTestSite()
    const card = await browserCard(page)
    const url = site.page('/one')
    await typeAddress(page, card, url)
    await showsHeading(card, PAGE_HEADING.one)
    // The canvas keeps the card the keyboard works in wherever that card is: another card takes the keyboard first.
    const other = await newBlankCard(page, ENGLISH, SECOND_CARD_POINT)
    await hasAttribute(other, 'data-focused', '')
    await hasAttribute(card, 'data-focused', null)

    await panCanvas(page, -OUT_OF_SIGHT_BY)
    await expect.poll(() => card.count()).toBe(0)
    await expect.poll(() => page.locator(pageFrame).count()).toBe(0)
    const askedWhileAway = site.requests.length

    await panCanvas(page, OUT_OF_SIGHT_BY)
    await showsHeading(card, PAGE_HEADING.one)
    await showsAddress(card, url)
    expect(await card.count()).toBe(1)
    // Shown again in the same run, the page loads by itself, and nothing was asked while it was away.
    expect(site.requests).toEqual(['/one', '/one'])
    expect(askedWhileAway).toBe(1)
  })

  it('gives its card the keyboard focus when the pointer goes into the page', async () => {
    const { page } = await openBrowserCanvas()
    const site = await startTestSite()
    const card = await browserCard(page)
    await typeAddress(page, card, site.page('/one'))
    await showsHeading(card, PAGE_HEADING.one)
    // Another card takes the focus first.
    const other = await newBlankCard(page, ENGLISH, SECOND_CARD_POINT)
    await hasAttribute(other, 'data-focused', '')
    await hasAttribute(card, 'data-focused', null)

    await pageOf(card).locator('h1').click()

    await hasAttribute(card, 'data-focused', '')
    await hasAttribute(other, 'data-focused', null)
  })

  it('after the application reopens, offers the page it last showed and loads it only from Restore page', async () => {
    const window = await openBrowserCanvas()
    const site = await startTestSite()
    const card = await browserCard(window.page)
    const url = site.page('/one')
    await typeAddress(window.page, card, url)
    await showsHeading(card, PAGE_HEADING.one)
    const askedBefore = site.requests.length
    // What the application reopens from is the Host's record: wait until the page's arrival is written there.
    const [tabId] = await tabsOnCanvas(window.page)
    if (tabId === undefined) throw new Error('the canvas lists no tab')
    await hostRecordSaysLoaded(window.home, tabId)

    await window.restart()

    await card.locator(browserBody).waitFor()
    await bodySays(card, EN.restorePrevious)
    await toolWorks(card, EN.restorePage, true)
    await bodySays(card, url)
    await headSays(card, SITE_HOST)
    // Nothing was asked of the site until Restore page.
    await showsPage(card, false)
    expect(site.requests).toHaveLength(askedBefore)

    await tool(card, EN.restorePage).click()
    await showsHeading(card, PAGE_HEADING.one)
    expect(site.requests).toHaveLength(askedBefore + 1)
  })
})

describe('ctx.browser, through a probe that injects browser and nothing else', () => {
  it('opens a tab at an address without the interface, in a card of its own, and reports it', async () => {
    const { page } = await openBrowserCanvas()
    const site = await startTestSite()
    const probe = browserProbe(page)
    const cards = page.locator('[data-oa-card]')
    const cardsBefore = await cards.count()
    const url = site.page('/one')

    const opened = openedTab(await probe.open({ url }))
    const card = cardOf(page, opened)

    await expect.poll(() => cards.count()).toBe(cardsBefore + 1)
    await showsHeading(card, PAGE_HEADING.one)
    await showsAddress(card, url)
    expect(await tabsOnCanvas(page)).toContain(opened.tabId)
    await expect.poll(async () => (await probe.getSnapshot(opened.tabId))?.isLoading).toBe(false)
    expect(await probe.getSnapshot(opened.tabId)).toMatchObject({
      tabId: opened.tabId,
      url,
      title: SITE_HOST,
      isLoading: false,
      canGoBack: false,
      canGoForward: false,
      isAttached: true,
      restoreTarget: undefined,
      error: undefined,
    })
  })

  it('opens a blank browser without an address, the same as the grid does', async () => {
    const { page } = await openBrowserCanvas()
    const probe = browserProbe(page)
    await browserCard(page)
    // A card with one tab shows its name where a strip of tabs would be: the canvas's list names the tab.
    const [gridTab] = await tabsOnCanvas(page)
    if (gridTab === undefined) throw new Error('the grid made no tab')

    const opened = openedTab(await probe.open())
    const card = cardOf(page, opened)

    await card.locator(browserBody).waitFor()
    await bodySays(card, EN.start)
    await showsAddress(card, '')
    await showsPage(card, false)
    expect(await snapshotWithoutId(probe, opened.tabId)).toEqual(await snapshotWithoutId(probe, gridTab))
  })

  it('opens a tab in the card asked for, or in a new card beside the card named', async () => {
    const { page } = await openBrowserCanvas()
    const site = await startTestSite()
    const probe = browserProbe(page)
    const cards = page.locator('[data-oa-card]')
    const home = openedTab(await probe.open({ url: site.page('/one') }))
    const homeCard = cardOf(page, home)
    await expect.poll(async () => (await cards.count()) > 0).toBe(true)
    const cardsWithHome = await cards.count()

    const joined = openedTab(await probe.open({ url: site.page('/two'), cardId: home.cardId }))
    const joinedCard = cardOf(page, joined)

    expect(joined.cardId).toBe(home.cardId)
    expect(await cards.count()).toBe(cardsWithHome)
    expect((await tabIds(homeCard)).length).toBe(2)
    await showsHeading(joinedCard, PAGE_HEADING.two)

    const beside = openedTab(await probe.open({ url: site.page('/three'), near: home.cardId }))
    const besideCard = cardOf(page, beside)

    expect(beside.cardId).not.toBe(home.cardId)
    await expect.poll(() => cards.count()).toBe(cardsWithHome + 1)
    await showsHeading(besideCard, PAGE_HEADING.three)
    // The new card stands beside the one named, not on it.
    const homeBox = await homeCard.boundingBox()
    const besideBox = await besideCard.boundingBox()
    if (homeBox === null || besideBox === null) throw new Error('a card is not drawn')
    const sideBySide = besideBox.x >= homeBox.x + homeBox.width || homeBox.x >= besideBox.x + besideBox.width
    const stacked = besideBox.y >= homeBox.y + homeBox.height || homeBox.y >= besideBox.y + besideBox.height
    expect(sideBySide || stacked).toBe(true)
  })

  it('navigates, goes back, forward and reloads, and tells a subscriber each step', async () => {
    const { page } = await openBrowserCanvas()
    const site = await startTestSite()
    const probe = browserProbe(page)
    const one = site.page('/one')
    const two = site.page('/two')
    const opened = openedTab(await probe.open({ url: one }))
    const card = cardOf(page, opened)
    await showsHeading(card, PAGE_HEADING.one)
    await probe.watch(opened.tabId)

    done(await probe.navigate(opened.tabId, two))
    await showsHeading(card, PAGE_HEADING.two)
    await showsAddress(card, two)
    await latestSnapshotIs(probe, opened.tabId, { url: two, title: SITE_HOST, isLoading: false, canGoBack: true, canGoForward: false })

    done(await probe.goBack(opened.tabId))
    await showsHeading(card, PAGE_HEADING.one)
    await latestSnapshotIs(probe, opened.tabId, { url: one, isLoading: false, canGoBack: false, canGoForward: true })

    done(await probe.goForward(opened.tabId))
    await showsHeading(card, PAGE_HEADING.two)

    const askedBefore = site.requests.length
    done(await probe.reload(opened.tabId))
    await expect.poll(() => site.requests.length).toBe(askedBefore + 1)
    await showsHeading(card, PAGE_HEADING.two)

    // The subscriber heard the tab load: a snapshot taken while it loaded came between the ones at rest.
    const seen = await probe.seen(opened.tabId)
    expect(seen.some(snapshot => snapshot.isLoading)).toBe(true)
    expect(seen.every(snapshot => snapshot.tabId === opened.tabId)).toBe(true)
  })

  it('refuses an address and a tab that is not there, and opens nothing then', async () => {
    const { page } = await openBrowserCanvas()
    const site = await startTestSite()
    const probe = browserProbe(page)
    const cards = page.locator('[data-oa-card]')
    const cardsBefore = await cards.count()

    expect(await probe.open({ url: 'javascript:window.name="x"' })).toEqual({
      status: 'rejected', reason: { kind: 'address', failure: 'protocol' },
    })
    expect(await probe.open({ url: 'file:///etc/hosts' })).toEqual({
      status: 'rejected', reason: { kind: 'address', failure: 'protocol' },
    })
    expect(await cards.count()).toBe(cardsBefore)

    const blank = openedTab(await probe.open())
    expect(await probe.navigate(blank.tabId, 'file:///etc/hosts')).toEqual({ status: 'rejected', reason: 'protocol' })
    expect(await probe.goBack(blank.tabId)).toEqual({ status: 'rejected', reason: 'unavailable' })
    expect(await probe.goForward(blank.tabId)).toEqual({ status: 'rejected', reason: 'unavailable' })
    expect(await probe.reload(blank.tabId)).toEqual({ status: 'rejected', reason: 'unavailable' })
    expect(await probe.navigate('no-such-tab', site.page('/one'))).toEqual({ status: 'rejected', reason: 'missing-tab' })
    expect(await probe.getSnapshot('no-such-tab')).toBeUndefined()
    expect(await cards.count()).toBe(cardsBefore + 1)
    await showsPage(cardOf(page, blank), false)
  })
})
