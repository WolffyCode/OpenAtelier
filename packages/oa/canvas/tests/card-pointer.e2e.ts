/**
 * Real pointer input on the real canvas UI in headless Chromium. jsdom does not retarget events to a captured pointer,
 * so only a browser shows whether a click lands where the pointer is: a card that captured the pointer on
 * `pointerdown` kept the `pointerup` and `click` of a press on another card, and that card was never selected.
 */
import { join } from 'node:path'
import { build } from 'vite'
import tsconfigPaths from 'vite-tsconfig-paths'
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

/** What the fixture page (support/browser-canvas.client.tsx) publishes on `window.oaCanvasFixture`. */
/** One card as the tests read it. */
export interface FixtureCard {
  readonly id: string
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly status: string
  readonly tabs: number
  /** Component records of the card, shown or not. */
  readonly components: number
  readonly selected?: string
  readonly pinned?: { readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly scale: number }
}

/** What the page publishes. */
export interface CanvasFixture {
  readonly ids: { readonly a: string; readonly b: string; readonly c: string; readonly p: string }
  readonly focusedCard: () => string | undefined
  readonly cards: () => readonly FixtureCard[]
  readonly camera: () => { readonly x: number; readonly y: number; readonly zoom: number }
  /** Clicks the link in a card body received. */
  readonly linkClicks: () => number
  /** Another window writing to the same Host. */
  readonly elsewhere: {
    readonly move: (id: string, fields: { readonly x?: number; readonly y?: number; readonly w?: number; readonly h?: number }) => void
    readonly closeCard: (id: string) => void
  }
  /** Keep the Host's commits from reaching this window until they are released. */
  readonly holdEchoes: () => void
  readonly releaseEchoes: () => void
  /** The Host refuses the next write this window sends. */
  readonly refuseNextWrite: () => void
  /** Give the canvas a range, as a change of mode does (S14). */
  readonly setExtent: (extent: { readonly mode: string; readonly bounds: Record<string, number> }) => void
}

/** Measured places and heights are fractions of a pixel at a zoom other than 100%. */
const PIXEL_DIGITS = 1
const REPO_ROOT = join(import.meta.dirname, '../../../..')
const ENTRY = join(import.meta.dirname, 'support/browser-canvas.client.tsx')

let browser: Browser | undefined
let page: Page
let html = ''

const FIXTURE_URL = 'http://card-pointer.test/'

async function buildFixture(): Promise<string> {
  const result = await build({
    configFile: false,
    root: join(import.meta.dirname, '..'),
    logLevel: 'error',
    plugins: [tsconfigPaths({ projects: [join(REPO_ROOT, 'tsconfig.base.json')] })],
    oxc: { jsx: { runtime: 'automatic', development: false } },
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: { write: false, minify: false, lib: { entry: ENTRY, name: 'CanvasFixture', formats: ['iife'] } },
  })
  if ('on' in result) throw new Error('expected an in-memory build, not a watcher')
  const outputs = (Array.isArray(result) ? result : [result]).flatMap(bundle => bundle.output)
  const script = outputs.flatMap(output => output.type === 'chunk' ? [output.code] : []).join('\n')
  const css = outputs.flatMap((output) => {
    if (output.type !== 'asset' || !output.fileName.endsWith('.css')) return []
    return [typeof output.source === 'string' ? output.source : new TextDecoder().decode(output.source)]
  }).join('\n')
  return `<!doctype html><html><head><style>${css}</style></head>`
    + `<body style="margin:0"><div id="root" style="position:fixed;inset:0"></div><script>${script}</script></body></html>`
}

function fixture<T>(read: (canvas: CanvasFixture) => T): Promise<T> {
  return page.evaluate(`(${read.toString()})(window.oaCanvasFixture)`) as Promise<T>
}

const ids = (): Promise<CanvasFixture['ids']> => fixture(canvas => canvas.ids)
const focusedCard = (): Promise<string | undefined> => fixture(canvas => canvas.focusedCard())
const cardOf = async (id: string) => (await fixture(canvas => canvas.cards())).find(card => card.id === id)
const head = (id: string) => page.locator(`[data-oa-card="${id}"] [data-oa-card-head]`)
/** Where the page draws a card, in world pixels (the fixture's camera stays at 100%). */
const drawnRectOf = (id: string) => page.locator(`[data-oa-card="${id}"]`).evaluate((element: HTMLElement) => (
  { x: element.offsetLeft, y: element.offsetTop, w: element.offsetWidth, h: element.offsetHeight }
))

/**
 * Bring down the head of a maximized card with one tab, tucked away above the window (卡片实现规格 7): the pointer at
 * the window's top edge, until the head has slid all the way in.
 * @param id - the card.
 */
async function bringHeadDown(id: string): Promise<void> {
  await page.mouse.move(400, 2)
  await expect.poll(async () => Math.round((await head(id).boundingBox())?.y ?? Number.NaN)).toBe(0)
}

/** A point on a card's header away from its tabs and buttons. */
async function headSpot(id: string): Promise<{ x: number; y: number }> {
  const box = await head(id).boundingBox()
  if (box === null) throw new Error(`no header for ${id}`)
  return { x: box.x + box.width * 0.55, y: box.y + box.height / 2 }
}

beforeAll(async () => {
  html = await buildFixture()
  const executablePath = process.env.DSH_PLAYWRIGHT_EXECUTABLE_PATH
  browser = await chromium.launch(executablePath === undefined ? {} : { executablePath })
})

afterAll(async () => {
  await browser?.close()
})

beforeEach(async () => {
  if (browser === undefined) throw new Error('no browser')
  page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  const errors: string[] = []
  page.on('pageerror', (error) => { errors.push(error.message) })
  // The canvas keeps things in `localStorage`, which only a page with an address has.
  await page.route(FIXTURE_URL, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }))
  await page.goto(FIXTURE_URL)
  await page.waitForFunction('window.oaCanvasFixture !== undefined')
  expect(errors).toEqual([])
  return async () => { await page.close() }
})

describe('clicks land where the pointer is', () => {
  it('selects card A when it is clicked while card B is selected, and B again after', async () => {
    const { a, b } = await ids()
    expect(await focusedCard()).toBe(b)
    const spot = await headSpot(a)
    await page.mouse.move(spot.x, spot.y)
    await page.mouse.down()
    await page.mouse.up()
    expect(await focusedCard()).toBe(a)
    const back = await headSpot(b)
    await page.mouse.click(back.x, back.y)
    expect(await focusedCard()).toBe(b)
  })

  it('counts a press that moves less than the drag threshold as a click, and does not move the card', async () => {
    const { a } = await ids()
    const before = await cardOf(a)
    const spot = await headSpot(a)
    await page.mouse.move(spot.x, spot.y)
    await page.mouse.down()
    await page.mouse.move(spot.x + 2, spot.y + 1)
    await page.mouse.up()
    expect(await focusedCard()).toBe(a)
    expect(await cardOf(a)).toMatchObject({ x: before?.x, y: before?.y })
  })

  it('runs the header buttons: + adds a tab on a title line or a strip alike, × closes the card', async () => {
    const { b, c } = await ids()
    expect(await page.locator(`[data-oa-card="${b}"] button[aria-label="card.add"]`).isVisible()).toBe(true)
    await page.locator(`[data-oa-card="${c}"] button[aria-label="card.add"]`).click()
    await expect.poll(async () => (await cardOf(c))?.tabs).toBe(3)
    await page.locator(`[data-oa-card="${c}"] button[aria-label="card.close"]`).click()
    await expect.poll(async () => (await cardOf(c))?.status).toBe('closed')
    expect(await page.locator(`[data-oa-card="${c}"]`).count()).toBe(0)
  })

  it('closes a card whose first tab is still waiting from its header ×', async () => {
    const { p } = await ids()
    await page.locator(`[data-oa-card="${p}"] button[aria-label="card.close"]`).click()
    await expect.poll(() => cardOf(p)).toBeUndefined()
    expect(await page.locator(`[data-oa-card="${p}"]`).count()).toBe(0)
  })

  it('switches tabs and closes one with its ×', async () => {
    const { c } = await ids()
    const tabs = page.locator(`[data-oa-card="${c}"] [role="tab"]`)
    await tabs.nth(0).click({ position: { x: 14, y: 13 } })
    const first = await tabs.nth(0).getAttribute('data-tab')
    expect((await cardOf(c))?.selected).toBe(first)
    await tabs.nth(1).click({ position: { x: 14, y: 13 } })
    const second = await tabs.nth(1).getAttribute('data-tab')
    expect((await cardOf(c))?.selected).toBe(second)
    await tabs.nth(0).locator('button[aria-label="tab.close"]').click()
    await expect.poll(async () => (await cardOf(c))?.tabs).toBe(1)
  })

  it('keeps the tab after a very long title in sight and clickable', async () => {
    const { c } = await ids()
    const strip = await page.locator(`[data-oa-card="${c}"] [role="tablist"]`).boundingBox()
    const second = page.locator(`[data-oa-card="${c}"] [role="tab"]`).nth(1)
    const box = await second.boundingBox()
    if (strip === null || box === null) throw new Error('no tab strip')
    expect(box.x + box.width).toBeLessThanOrEqual(strip.x + strip.width + 1)
    await page.mouse.click(box.x + box.width / 3, box.y + box.height / 2)
    expect((await cardOf(c))?.selected).toBe(await second.getAttribute('data-tab'))
  })

  it('does not switch tabs when a drag starts on a tab: the tab comes out of its card instead', async () => {
    const { c } = await ids()
    const before = await cardOf(c)
    const cardCount = (await fixture(canvas => canvas.cards())).length
    const first = await page.locator(`[data-oa-card="${c}"] [role="tab"]`).nth(0).boundingBox()
    const strip = await page.locator(`[data-oa-card="${c}"] [role="tablist"]`).boundingBox()
    if (first === null || strip === null) throw new Error('no tab')
    // The strip scrolls the selected tab into sight, so only the end of the first tab may show: press its visible start,
    // clear of its close button.
    const pressX = Math.max(first.x, strip.x) + 6
    await page.mouse.move(pressX, first.y + first.height / 2)
    await page.mouse.down()
    await page.mouse.move(pressX, first.y + first.height / 2 + 120, { steps: 6 })
    await page.mouse.up()
    await expect.poll(async () => (await fixture(canvas => canvas.cards())).length).toBe(cardCount + 1)
    expect((await cardOf(c))?.selected).toBe(before?.selected)
    expect((await cardOf(c))?.y).toBe(before?.y)
  })
})

describe('drags capture the pointer only while they drag', () => {
  it('moves a card by its header and lets the pointer go on release', async () => {
    const { a } = await ids()
    const before = await cardOf(a)
    const spot = await headSpot(a)
    await page.mouse.move(spot.x, spot.y)
    await page.mouse.down()
    await page.mouse.move(spot.x + 60, spot.y + 30, { steps: 6 })
    expect(await head(a).evaluate(element => element.hasPointerCapture(1))).toBe(true)
    await page.mouse.move(spot.x + 120, spot.y + 60, { steps: 6 })
    await page.mouse.up()
    expect(await head(a).evaluate(element => element.hasPointerCapture(1))).toBe(false)
    await expect.poll(async () => (await cardOf(a))?.x).toBe((before?.x ?? 0) + 120)
    expect((await cardOf(a))?.y).toBe((before?.y ?? 0) + 60)
  })

  it('stops a card dragged past the range at its edge, lights that edge along the card, and keeps it there on release (S14 五)', async () => {
    const { b } = await ids()
    // The range ends inside the window, so the drag never reaches the window's edge, which would scroll the canvas.
    await fixture((canvas) => { canvas.setExtent({ mode: 'fixed', bounds: { left: 0, top: 0, right: 1000, bottom: 800 } }) })
    const right = 1000
    const before = await cardOf(b)
    const spot = await headSpot(b)
    await page.mouse.move(spot.x, spot.y)
    await page.mouse.down()
    // Down as well as right: straight along the header row the pointer would end on c's header, and the release would
    // merge b into c. Below the headers it ends on the empty canvas.
    await page.mouse.move(spot.x + 400, spot.y + 300, { steps: 12 })
    const edge = page.locator('[data-oa-bounds-edge="right"]')
    await edge.waitFor()
    const drawn = await drawnRectOf(b)
    expect(drawn.x + drawn.w).toBe(right)
    const camera = await fixture(canvas => canvas.camera())
    const lit = await edge.boundingBox()
    expect(lit === null ? undefined : [lit.x + lit.width / 2, lit.y, lit.height])
      .toEqual([(right - camera.x) * camera.zoom, (drawn.y - camera.y) * camera.zoom, drawn.h * camera.zoom])
    await page.screenshot({ path: '/tmp/oa-0313/C8/01-drag-stopped-at-right-edge.png' })
    await page.mouse.up()
    await expect.poll(async () => (await cardOf(b))?.x).toBe(right - (before?.w ?? 0))
    expect(await edge.count()).toBe(0)
  })

  it('shows the dot grid only while a card is moved or resized', async () => {
    const { a } = await ids()
    // The grid is a layer of its own under the cards, shown by its opacity (0313 审查 1.3).
    const grid = page.locator('[data-oa-dots]')
    const dotsShown = () => grid.evaluate(element => getComputedStyle(element).opacity === '1')
    expect(await dotsShown()).toBe(false)
    const spot = await headSpot(a)
    await page.mouse.move(spot.x, spot.y)
    await page.mouse.down()
    await page.mouse.move(spot.x + 40, spot.y + 20, { steps: 6 })
    expect(await dotsShown()).toBe(true)
    await page.mouse.up()
    expect(await dotsShown()).toBe(false)
    const card = await page.locator(`[data-oa-card="${a}"]`).boundingBox()
    if (card === null) throw new Error('no card box')
    await page.mouse.move(card.x + card.width - 4, card.y + card.height / 2)
    await page.mouse.down()
    await page.mouse.move(card.x + card.width + 40, card.y + card.height / 2, { steps: 6 })
    expect(await dotsShown()).toBe(true)
    await page.mouse.up()
    expect(await dotsShown()).toBe(false)
    await page.mouse.move(700, 800)
    await page.keyboard.down('Shift')
    await page.keyboard.down('Meta')
    await page.mouse.down()
    await page.mouse.move(640, 760, { steps: 6 })
    expect(await dotsShown()).toBe(false)
    await page.mouse.up()
    await page.keyboard.up('Meta')
    await page.keyboard.up('Shift')
  })

  it('snaps a moved card to the top of the card beside it and moves it freely once ⌘ is held during the move (spec 4-06)', async () => {
    const { a, b } = await ids()
    const top = (await cardOf(b))?.y
    const guides = () => page.locator('[data-oa-guides] [data-guide]').count()
    const spot = await headSpot(a)
    await page.mouse.move(spot.x, spot.y)
    await page.mouse.down()
    await page.mouse.move(spot.x + 20, spot.y + 5, { steps: 6 })
    expect(await guides()).toBeGreaterThan(0)
    await page.mouse.up()
    expect(await guides()).toBe(0)
    await expect.poll(async () => (await cardOf(a))?.y).toBe(top)
    // A press with ⇧⌘ pans (owner 2026-12-18); ⌘ held once the card is moving still lets it go free of the snap.
    const again = await headSpot(a)
    await page.mouse.move(again.x, again.y)
    await page.mouse.down()
    await page.mouse.move(again.x + 10, again.y + 2, { steps: 4 })
    await page.keyboard.down('Meta')
    await page.mouse.move(again.x + 20, again.y + 5, { steps: 4 })
    expect(await guides()).toBe(0)
    await page.mouse.up()
    await page.keyboard.up('Meta')
    await expect.poll(async () => (await cardOf(a))?.y).toBe((top ?? 0) + 5)
  })

  it('pans with ⇧⌘ and left drag on the empty canvas', async () => {
    const before = await fixture(canvas => canvas.camera())
    await page.mouse.move(700, 800)
    await page.keyboard.down('Shift')
    await page.keyboard.down('Meta')
    await page.mouse.down()
    await page.mouse.move(640, 760, { steps: 6 })
    await page.mouse.up()
    await page.keyboard.up('Meta')
    await page.keyboard.up('Shift')
    const after = await fixture(canvas => canvas.camera())
    const moved = { dx: Math.round((after.x - before.x) * after.zoom), dy: Math.round((after.y - before.y) * after.zoom) }
    expect(moved).toEqual({ dx: 60, dy: 40 })
    expect(await page.locator('[data-oa-canvas]').evaluate(element => element.hasPointerCapture(1))).toBe(false)
  })
})

describe('⇧⌘ + left drag pans the whole canvas (spec 1, owner 2026-12-18)', () => {
  /** How far the camera moved on screen since `before`; it moves against the pointer, as the cards follow it. */
  const pannedSince = async (before: { x: number; y: number }) => {
    const after = await fixture(canvas => canvas.camera())
    return { dx: Math.round((after.x - before.x) * after.zoom), dy: Math.round((after.y - before.y) * after.zoom) }
  }
  const boxOf = async (selector: string) => {
    const box = await page.locator(selector).first().boundingBox()
    if (box === null) throw new Error(`no box for ${selector}`)
    return box
  }
  const isPanning = () => page.locator('[data-oa-canvas]').evaluate(element => element.hasAttribute('data-panning'))

  it('keeps panning from the empty canvas while the pointer slides across a card', async () => {
    const { p } = await ids()
    const card = await boxOf(`[data-oa-card="${p}"]`)
    const before = await fixture(canvas => canvas.camera())
    const placeBefore = await cardOf(p)
    const start = { x: card.x + card.width + 80, y: card.y + card.height / 2 }
    await page.mouse.move(start.x, start.y)
    await page.keyboard.down('Shift')
    await page.keyboard.down('Meta')
    await page.mouse.down()
    await page.mouse.move(card.x + 20, start.y + 10, { steps: 16 })
    expect(await isPanning()).toBe(true)
    await page.mouse.up()
    await page.keyboard.up('Meta')
    await page.keyboard.up('Shift')
    expect(await pannedSince(before)).toEqual({ dx: Math.round(start.x - card.x - 20), dy: -10 })
    expect(await isPanning()).toBe(false)
    expect(await cardOf(p)).toEqual(placeBefore)
  })

  it('pans from a card body that keeps its own presses, without moving the card or selecting text', async () => {
    const { a } = await ids()
    const body = await boxOf(`[data-oa-card="${a}"] [data-fixture-body]`)
    const before = await fixture(canvas => canvas.camera())
    const placeBefore = await cardOf(a)
    await page.mouse.move(body.x + 10, body.y + body.height / 2)
    await page.keyboard.down('Shift')
    await page.keyboard.down('Meta')
    await page.mouse.down()
    await page.mouse.move(body.x + 90, body.y + body.height / 2 + 50, { steps: 10 })
    await page.mouse.up()
    await page.keyboard.up('Meta')
    await page.keyboard.up('Shift')
    expect(await pannedSince(before)).toEqual({ dx: -80, dy: -50 })
    expect(await cardOf(a)).toEqual(placeBefore)
    expect(await page.evaluate(() => document.getSelection()?.toString() ?? '')).toBe('')
    expect(await fixture(canvas => canvas.linkClicks())).toBe(0)
  })

  it('leaves a ⇧⌘ click that does not drag to the card: the link gets it and the card is focused', async () => {
    const { a } = await ids()
    const link = await boxOf(`[data-oa-card="${a}"] [data-fixture-link]`)
    const before = await fixture(canvas => canvas.camera())
    await page.mouse.move(link.x + link.width / 2, link.y + link.height / 2)
    await page.keyboard.down('Shift')
    await page.keyboard.down('Meta')
    await page.mouse.down()
    await page.mouse.up()
    await page.keyboard.up('Meta')
    await page.keyboard.up('Shift')
    expect(await fixture(canvas => canvas.linkClicks())).toBe(1)
    expect(await pannedSince(before)).toEqual({ dx: 0, dy: 0 })
    expect(await focusedCard()).toBe(a)
  })

  it('pans from anywhere on a card with ⇧⌘: the bare header, the title, a pinned card\'s header and a resize edge', async () => {
    const { a, b } = await ids()
    await head(b).hover()
    await page.locator(`[data-oa-card="${b}"] button[aria-label="card.pin"]`).click()
    await expect.poll(async () => (await cardOf(b))?.pinned).toBeDefined()
    const title = await boxOf(`[data-oa-card="${a}"] [data-oa-card-head] [class*="title"]`)
    const edge = await boxOf(`[data-oa-card="${a}"] [data-edge="e"]`)
    const starts = [
      { name: 'bare header', at: await headSpot(a) },
      { name: 'title', at: { x: title.x + 4, y: title.y + title.height / 2 } },
      { name: 'pinned header', at: await headSpot(b) },
      { name: 'resize edge', at: { x: edge.x + edge.width / 2, y: edge.y + edge.height / 2 } },
    ]
    for (const start of starts) {
      const before = await fixture(canvas => canvas.camera())
      const cardsBefore = [await cardOf(a), await cardOf(b)]
      await page.mouse.move(start.at.x, start.at.y)
      await page.keyboard.down('Shift')
      await page.keyboard.down('Meta')
      await page.mouse.down()
      await page.mouse.move(start.at.x - 60, start.at.y - 30, { steps: 6 })
      expect(await isPanning(), start.name).toBe(true)
      expect(await page.locator('[data-oa-canvas]').getAttribute('data-arranging'), start.name).toBeNull()
      await page.mouse.up()
      await page.keyboard.up('Meta')
      await page.keyboard.up('Shift')
      expect(await pannedSince(before), start.name).toEqual({ dx: 60, dy: 30 })
      expect([await cardOf(a), await cardOf(b)], start.name).toEqual(cardsBefore)
    }
  })

  it('stops the moment ⇧ is released, though ⌘ and the button stay down', async () => {
    const before = await fixture(canvas => canvas.camera())
    await page.mouse.move(700, 800)
    await page.keyboard.down('Shift')
    await page.keyboard.down('Meta')
    await page.mouse.down()
    await page.mouse.move(660, 780, { steps: 6 })
    await page.keyboard.up('Shift')
    expect(await isPanning()).toBe(false)
    await page.mouse.move(600, 740, { steps: 6 })
    await page.mouse.up()
    await page.keyboard.up('Meta')
    expect(await pannedSince(before)).toEqual({ dx: 40, dy: 20 })
  })
})

describe('a card pinned to the screen (owner 2026-12-16)', () => {
  const boxOf = async (id: string) => {
    const box = await page.locator(`[data-oa-card="${id}"]`).boundingBox()
    if (box === null) throw new Error(`no box for ${id}`)
    return { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height) }
  }
  const chordPan = async (dx: number, dy: number) => {
    await page.mouse.move(700, 800)
    await page.keyboard.down('Shift')
    await page.keyboard.down('Meta')
    await page.mouse.down()
    await page.mouse.move(700 + dx, 800 + dy, { steps: 6 })
    await page.mouse.up()
    await page.keyboard.up('Meta')
    await page.keyboard.up('Shift')
  }

  it('stays put on the screen while the canvas pans and zooms, moves on the screen, and lands where it is seen', async () => {
    const { a } = await ids()
    await head(a).hover()
    await page.locator(`[data-oa-card="${a}"] button[aria-label="card.pin"]`).click()
    await expect.poll(async () => (await cardOf(a))?.pinned).toBeDefined()
    const pinnedBox = await boxOf(a)
    await chordPan(-120, -60)
    expect(await boxOf(a)).toEqual(pinnedBox)
    await page.mouse.move(900, 600)
    await page.keyboard.down('Shift')
    await page.keyboard.down('Meta')
    await page.mouse.wheel(0, 300)
    await page.keyboard.up('Meta')
    await page.keyboard.up('Shift')
    await expect.poll(() => fixture(canvas => canvas.camera().zoom)).toBeLessThan(1)
    expect(await boxOf(a)).toEqual(pinnedBox)
    const spot = await headSpot(a)
    await page.mouse.move(spot.x, spot.y)
    await page.mouse.down()
    await page.mouse.move(spot.x + 30, spot.y + 20, { steps: 6 })
    await page.mouse.up()
    await expect.poll(async () => (await cardOf(a))?.pinned?.x).toBeCloseTo(pinnedBox.x + 30, PIXEL_DIGITS)
    const moved = await boxOf(a)
    expect(moved).toEqual({ ...pinnedBox, x: pinnedBox.x + 30, y: pinnedBox.y + 20 })
    await page.locator(`[data-oa-card="${a}"] button[aria-label="card.unpin"]`).click()
    await expect.poll(async () => (await cardOf(a))?.pinned).toBeUndefined()
    // It lands where it is seen, or, as here where that covers card B, at the nearest free spot beside it.
    const landed = await boxOf(a)
    const { b } = await ids()
    const other = await boxOf(b)
    const overlapsAcross = landed.x < other.x + other.w && other.x < landed.x + landed.w
    const overlaps = overlapsAcross && landed.y < other.y + other.h && other.y < landed.y + landed.h
    expect(overlaps).toBe(false)
    expect(Math.hypot(landed.x - moved.x, landed.y - moved.y)).toBeLessThanOrEqual(300)
    expect(landed.x).toBeGreaterThanOrEqual(0)
  })

  it('maximizes a pinned card and restores it to its pinned place, no pin offered meanwhile', async () => {
    const { a } = await ids()
    await head(a).hover()
    await page.locator(`[data-oa-card="${a}"] button[aria-label="card.pin"]`).click()
    await expect.poll(async () => (await cardOf(a))?.pinned).toBeDefined()
    const pinnedBox = await boxOf(a)
    await head(a).hover()
    await page.locator(`[data-oa-card="${a}"] button[aria-label="card.maximize"]`).click()
    await page.locator(`[data-oa-card="${a}"][data-maximized]`).waitFor()
    // Pinned stays what the card is; maximized, there is no pin to change it (卡片实现规格 6, 7).
    await bringHeadDown(a)
    expect(await page.locator(`[data-oa-card="${a}"] button[aria-label="card.unpin"]`).count()).toBe(0)
    await page.locator(`[data-oa-card="${a}"] button[aria-label="card.restore"]`).click()
    await expect.poll(() => boxOf(a)).toEqual(pinnedBox)
    expect((await cardOf(a))?.pinned).toBeDefined()
    expect(await page.locator(`[data-oa-card="${a}"] button[aria-label="card.unpin"]`).count()).toBe(1)
  })
})

describe('a card header is as tall as the frozen spec, at its zoom (令牌.css --card-head-h, owner 2026-12-16)', () => {
  /** The header height at 100% (令牌.css --card-head-h). */
  const HEAD_HEIGHT_PX = 38
  /** The test note kind's least size (support/test-note.client.ts minSize; a client file the Host project cannot import). */
  const TEST_NOTE_LEAST = { w: 120, h: 80 }
  const headHeight = (id: string) => head(id).evaluate(element => element.getBoundingClientRect().height)
  const tabHeights = (id: string) => page.locator(`[data-oa-card="${id}"] [role="tab"]`)
    .evaluateAll(elements => elements.map(element => element.getBoundingClientRect().height))
  const zoom = () => fixture(canvas => canvas.camera().zoom)
  const zoomOut = async () => {
    const before = await zoom()
    await page.mouse.move(900, 600)
    await page.keyboard.down('Shift')
    await page.keyboard.down('Meta')
    await page.mouse.wheel(0, 300)
    await page.keyboard.up('Meta')
    await page.keyboard.up('Shift')
    await expect.poll(zoom).toBeLessThan(before)
  }
  const pin = async (id: string) => {
    await head(id).hover()
    await page.locator(`[data-oa-card="${id}"] button[aria-label="card.pin"]`).click()
    await expect.poll(async () => (await cardOf(id))?.pinned).toBeDefined()
  }
  const unpin = async (id: string) => {
    await page.locator(`[data-oa-card="${id}"] button[aria-label="card.unpin"]`).click()
    await expect.poll(async () => (await cardOf(id))?.pinned).toBeUndefined()
  }

  it('keeps the card header height until the maximized window bar replaces it', async () => {
    const { a, c } = await ids()
    const heights: number[] = [await headHeight(a), await headHeight(c)]
    await pin(a)
    heights.push(await headHeight(a))
    await unpin(a)
    heights.push(await headHeight(a))
    await pin(c)
    heights.push(await headHeight(c))
    await head(c).hover()
    await page.locator(`[data-oa-card="${c}"] button[aria-label="card.maximize"]`).click()
    await page.locator(`[data-oa-card="${c}"][data-maximized]`).waitFor()
    expect(await headHeight(c)).toBe(40)
    expect(heights.every(height => height === HEAD_HEIGHT_PX)).toBe(true)
    expect(new Set(await tabHeights(c)).size).toBe(1)
  })

  it('pins and unpins at a zoom other than 100% without the header changing height, and keeps it while the canvas zooms', async () => {
    const { a } = await ids()
    await zoomOut()
    const pinnedAt = await zoom()
    const seen = await headHeight(a)
    expect(seen).toBeCloseTo(HEAD_HEIGHT_PX * pinnedAt, PIXEL_DIGITS)
    const before = await cardOf(a)
    await pin(a)
    expect((await cardOf(a))?.pinned?.scale).toBe(pinnedAt)
    expect(await headHeight(a)).toBeCloseTo(seen, PIXEL_DIGITS)
    // Unpinned at the zoom it was pinned at, it is back in the world at the same size.
    await unpin(a)
    expect(await headHeight(a)).toBeCloseTo(seen, PIXEL_DIGITS)
    const after = await cardOf(a)
    expect(after?.w).toBeCloseTo(before?.w ?? 0, PIXEL_DIGITS)
    expect(after?.h).toBeCloseTo(before?.h ?? 0, PIXEL_DIGITS)
    await pin(a)
    await zoomOut()
    expect(await headHeight(a)).toBeCloseTo(seen, PIXEL_DIGITS)
  })

  it('keeps the zoom a card was pinned at through maximizing and restoring it, at 100% while maximized', async () => {
    const { a } = await ids()
    await zoomOut()
    const seen = await headHeight(a)
    const before = await cardOf(a)
    await pin(a)
    const pinnedBox = await page.locator(`[data-oa-card="${a}"]`).boundingBox()
    await head(a).hover()
    await page.locator(`[data-oa-card="${a}"] button[aria-label="card.maximize"]`).click()
    await page.locator(`[data-oa-card="${a}"][data-maximized]`).waitFor()
    expect(await headHeight(a)).toBeCloseTo(40, PIXEL_DIGITS)
    await bringHeadDown(a)
    await page.locator(`[data-oa-card="${a}"] button[aria-label="card.restore"]`).click()
    await expect.poll(() => page.locator(`[data-oa-card="${a}"][data-maximized]`).count()).toBe(0)
    expect(await headHeight(a)).toBeCloseTo(seen, PIXEL_DIGITS)
    expect(await page.locator(`[data-oa-card="${a}"]`).boundingBox()).toEqual(pinnedBox)
    await unpin(a)
    expect(await headHeight(a)).toBeCloseTo(seen, PIXEL_DIGITS)
    const after = await cardOf(a)
    expect(after?.w).toBeCloseTo(before?.w ?? 0, PIXEL_DIGITS)
    expect(after?.h).toBeCloseTo(before?.h ?? 0, PIXEL_DIGITS)
  })

  it('resizes a pinned card no smaller than its kind allows at the zoom it was pinned at', async () => {
    const { a } = await ids()
    await zoomOut()
    const pinnedAt = await zoom()
    await pin(a)
    const grip = await page.locator(`[data-oa-card="${a}"] [data-edge="se"]`).boundingBox()
    if (grip === null) throw new Error('no resize grip')
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
    await page.mouse.down()
    await page.mouse.move(1, 1, { steps: 6 })
    await page.mouse.up()
    const least = { w: TEST_NOTE_LEAST.w * pinnedAt, h: TEST_NOTE_LEAST.h * pinnedAt }
    await expect.poll(async () => (await cardOf(a))?.pinned?.w).toBeCloseTo(least.w, PIXEL_DIGITS)
    expect((await cardOf(a))?.pinned?.h).toBeCloseTo(least.h, PIXEL_DIGITS)
    const box = await page.locator(`[data-oa-card="${a}"]`).boundingBox()
    expect(box?.width).toBeCloseTo(least.w, PIXEL_DIGITS)
    expect(box?.height).toBeCloseTo(least.h, PIXEL_DIGITS)
  })
})

describe('a moved card scrolls the canvas at the edge of the canvas area (owner 2026-12-16)', () => {
  /** Long enough for several animation frames. */
  const FRAMES_MS = 200
  const camera = () => fixture(canvas => canvas.camera())
  const screenBoxOf = async (id: string) => {
    const box = await page.locator(`[data-oa-card="${id}"]`).boundingBox()
    if (box === null) throw new Error(`no box for ${id}`)
    return box
  }
  /** The camera does not move over a few frames. */
  const expectCameraStill = async () => {
    const before = await camera()
    await page.waitForTimeout(FRAMES_MS)
    expect(await camera()).toEqual(before)
  }
  /** Where the card's style draws it in the world, unrounded. */
  const leftOf = (id: string) => page.locator(`[data-oa-card="${id}"]`).evaluate((element: HTMLElement) => Number.parseFloat(element.style.left))
  const pressHead = async (id: string) => {
    const spot = await headSpot(id)
    await page.mouse.move(spot.x, spot.y)
    await page.mouse.down()
    return spot
  }

  it('scrolls while the pointer rests at an edge, keeps the card under it, stops off the edge and lands on release', async () => {
    const { a } = await ids()
    const before = await camera()
    const grabbed = await screenBoxOf(a)
    // ⌘ held once the card moves frees it from snapping, so it sits exactly under the pointer; ⇧⌘ at the press would pan.
    const spot = await pressHead(a)
    const offset = { x: spot.x - grabbed.x, y: spot.y - grabbed.y }
    await page.mouse.move(spot.x + 10, spot.y, { steps: 2 })
    await page.keyboard.down('Meta')
    await page.mouse.move(spot.x + 300, 450, { steps: 6 })
    await page.mouse.move(4, 450, { steps: 6 })
    await expect.poll(async () => (await camera()).x).toBeLessThan(before.x - 100)
    expect((await camera()).y).toBe(before.y)
    const atEdge = await screenBoxOf(a)
    expect(Math.abs(atEdge.x - (4 - offset.x))).toBeLessThanOrEqual(1)
    expect(Math.abs(atEdge.y - (450 - offset.y))).toBeLessThanOrEqual(1)
    await page.mouse.move(600, 450, { steps: 4 })
    await expectCameraStill()
    expect(Math.abs((await screenBoxOf(a)).x - (600 - offset.x))).toBeLessThanOrEqual(1)
    await page.mouse.up()
    await page.keyboard.up('Meta')
    await expectCameraStill()
    const drawnLeft = await leftOf(a)
    await expect.poll(async () => (await cardOf(a))?.x).toBe(drawnLeft)
    // At 100% the scroll goes by whole pixels, so the camera stays on the pixel grid.
    expect(Number.isInteger((await camera()).x)).toBe(true)
  })

  it('scrolls down at the bottom edge, snapping as it goes', async () => {
    const { a } = await ids()
    const before = await camera()
    const spot = await pressHead(a)
    await page.mouse.move(spot.x + 300, 898, { steps: 8 })
    await expect.poll(async () => (await camera()).y).toBeGreaterThan(before.y + 100)
    await page.mouse.up()
    await expectCameraStill()
    const drawnTop = await page.locator(`[data-oa-card="${a}"]`).evaluate((element: HTMLElement) => Number.parseFloat(element.style.top))
    await expect.poll(async () => (await cardOf(a))?.y).toBe(drawnTop)
  })

  it('stops and puts the card back on Escape; the canvas stays where it scrolled', async () => {
    const { a } = await ids()
    const start = await cardOf(a)
    const before = await camera()
    await pressHead(a)
    await page.mouse.move(1396, 450, { steps: 8 })
    await expect.poll(async () => (await camera()).x).toBeGreaterThan(before.x + 50)
    await page.keyboard.press('Escape')
    await expectCameraStill()
    // It flies back there (K5).
    await expect.poll(async () => (await drawnRectOf(a)).x).toBe(start?.x)
    expect(await page.locator('[data-oa-canvas]').evaluate(element => element.hasAttribute('data-arranging'))).toBe(false)
    expect(await head(a).evaluate(element => element.hasPointerCapture(1))).toBe(false)
    await page.mouse.move(700, 450, { steps: 4 })
    await page.mouse.up()
    await page.waitForTimeout(FRAMES_MS)
    expect((await cardOf(a))?.x).toBe(start?.x)
    expect((await cardOf(a))?.y).toBe(start?.y)
  })

  it('stops when another window closes the card mid-move', async () => {
    const { a } = await ids()
    const before = await camera()
    await pressHead(a)
    await page.mouse.move(4, 450, { steps: 8 })
    await expect.poll(async () => (await camera()).x).toBeLessThan(before.x - 50)
    await fixture((canvas) => { canvas.elsewhere.closeCard(canvas.ids.a) })
    await expect.poll(() => page.locator(`[data-oa-card="${a}"]`).count()).toBe(0)
    await expectCameraStill()
    expect(await page.locator('[data-oa-canvas]').evaluate(element => element.hasAttribute('data-arranging'))).toBe(false)
    await page.mouse.up()
  })

  it('does not scroll for a pinned card, a maximized card or a resize', async () => {
    const { a, b } = await ids()
    const before = await camera()
    await head(a).hover()
    await page.locator(`[data-oa-card="${a}"] button[aria-label="card.pin"]`).click()
    await expect.poll(async () => (await cardOf(a))?.pinned).toBeDefined()
    await pressHead(a)
    await page.mouse.move(4, 450, { steps: 8 })
    await page.waitForTimeout(FRAMES_MS)
    await page.mouse.up()
    expect(await camera()).toEqual(before)
    await head(b).hover()
    await page.locator(`[data-oa-card="${b}"] button[aria-label="card.maximize"]`).click()
    await page.locator(`[data-oa-card="${b}"][data-maximized]`).waitFor()
    await bringHeadDown(b)
    await pressHead(b)
    await page.mouse.move(4, 450, { steps: 8 })
    await page.waitForTimeout(FRAMES_MS)
    await page.mouse.up()
    expect(await camera()).toEqual(before)
    await page.locator(`[data-oa-card="${b}"] button[aria-label="card.restore"]`).click()
    await expect.poll(() => page.locator(`[data-oa-card="${b}"][data-maximized]`).count()).toBe(0)
    const card = await screenBoxOf(b)
    await page.mouse.move(card.x + card.width - 4, card.y + card.height / 2)
    await page.mouse.down()
    await page.mouse.move(1396, card.y + card.height / 2, { steps: 8 })
    await page.waitForTimeout(FRAMES_MS)
    await page.mouse.up()
    expect(await camera()).toEqual(before)
  })
})

describe('a card dropped on another card\'s header merges into it as tabs (spec 4-09)', () => {
  const chip = () => page.locator('[data-oa-merge-chip]')
  const marked = (id: string, mark: 'merge-source' | 'merge-target') => page.locator(`[data-oa-card="${id}"][data-${mark}]`).count()
  /** Press card `from`'s header and rest the pointer on card `onto`'s header. */
  const dragOntoHeader = async (from: string, onto: string) => {
    const spot = await headSpot(from)
    await page.mouse.move(spot.x, spot.y)
    await page.mouse.down()
    const target = await headSpot(onto)
    await page.mouse.move(target.x, target.y, { steps: 8 })
  }
  const showsNoMerge = async () => {
    await page.waitForTimeout(300)
    expect(await chip().count()).toBe(0)
  }

  it('shows the merge after a short rest, and a release adds the tab at the end, shown and focused', async () => {
    const { a, b } = await ids()
    const moved = (await fixture(canvas => canvas.cards())).find(card => card.id === a)?.selected
    await dragOntoHeader(a, b)
    await chip().waitFor()
    // The chip is 196 × 36 on the screen, grabbed 28 from its left and halfway down; a one-tab card has no「+n」(K5).
    const target = await headSpot(b)
    await expect.poll(async () => (await chip().boundingBox())?.width).toBeCloseTo(196, 0)
    const chipBox = await chip().boundingBox()
    expect(chipBox?.height).toBeCloseTo(36, 0)
    expect((chipBox?.x ?? 0) + 28).toBeCloseTo(target.x, 0)
    expect((chipBox?.y ?? 0) + 18).toBeCloseTo(target.y, 0)
    expect(await chip().locator('[data-oa-merge-chip-count]').count()).toBe(0)
    // The place the card left is kept as a dashed ghost while it moves.
    expect(await page.locator('[data-oa-move-ghost]').count()).toBe(1)
    expect(await marked(a, 'merge-source')).toBe(1)
    expect(await marked(b, 'merge-target')).toBe(1)
    expect(await page.locator(`[data-oa-card="${b}"] [data-oa-merge-insert]`).count()).toBe(1)
    expect(await page.locator('[data-oa-guides] [data-guide]').count()).toBe(0)
    await page.mouse.up()
    // The header merged into keeps its tint a moment, fading; the ghost fades too (卡片实现规格 11.2 并入).
    expect(await page.locator(`[data-oa-card="${b}"][data-merge-landing]`).count()).toBe(1)
    await expect.poll(async () => (await cardOf(a)) === undefined).toBe(true)
    await expect.poll(async () => (await cardOf(b))?.tabs).toBe(2)
    await expect.poll(() => page.locator('[data-oa-move-ghost]').count()).toBe(0)
    await expect.poll(() => page.locator(`[data-oa-card="${b}"][data-merge-landing]`).count()).toBe(0)
    expect((await cardOf(b))?.selected).toBe(moved)
    expect(await focusedCard()).toBe(b)
    expect(await page.locator(`[data-oa-card="${b}"] [role="tab"][aria-selected="true"]`).getAttribute('data-tab')).toBe(moved)
    expect(await chip().count()).toBe(0)
    expect(await marked(b, 'merge-target')).toBe(0)
  })

  it('fades nothing with reduced motion: the header merged into loses its tint at once (K5, S3 2.10)', async () => {
    const { a, b } = await ids()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    try {
      await dragOntoHeader(a, b)
      await chip().waitFor()
      await page.mouse.up()
      const landing = page.locator(`[data-oa-card="${b}"][data-merge-landing]`)
      expect(await landing.count()).toBe(1)
      const durations = await landing.evaluate(card => [card, card.querySelector('[data-oa-card-head]')]
        .map(element => (element === null ? '' : getComputedStyle(element).transitionDuration)))
      expect(durations).toEqual(['0s', '0s'])
      await expect.poll(async () => (await cardOf(b))?.tabs).toBe(2)
    } finally {
      await page.emulateMedia({ reducedMotion: 'no-preference' })
    }
  })

  it('leaves the dragged card as it was, focused, when the Host refuses the merge', async () => {
    const { a, b } = await ids()
    const before = await drawnRectOf(a)
    const errors: string[] = []
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
    await dragOntoHeader(a, b)
    await chip().waitFor()
    await fixture((canvas) => { canvas.refuseNextWrite() })
    await page.mouse.up()
    await expect.poll(() => errors.some(error => error.includes('canvas: a card change failed'))).toBe(true)
    expect(await cardOf(a)).toMatchObject({ tabs: 1, components: 1 })
    expect((await cardOf(b))?.tabs).toBe(1)
    expect(await drawnRectOf(a)).toEqual(before)
    expect(await focusedCard()).toBe(a)
    expect(await marked(a, 'merge-source')).toBe(0)
    expect(await marked(b, 'merge-target')).toBe(0)
    expect(await chip().count()).toBe(0)
  })

  it('does not merge when the pointer leaves the header before the release', async () => {
    const { a, b } = await ids()
    await dragOntoHeader(a, b)
    await chip().waitFor()
    await page.mouse.move(700, 650, { steps: 6 })
    await expect.poll(() => chip().count()).toBe(0)
    await page.mouse.up()
    await expect.poll(async () => (await cardOf(a))?.status).toBe('open')
    expect((await cardOf(b))?.tabs).toBe(1)
    expect(await marked(a, 'merge-source')).toBe(0)
  })

  it('cancels the merge and the move on Escape', async () => {
    const { a, b } = await ids()
    const start = await cardOf(a)
    await dragOntoHeader(a, b)
    await chip().waitFor()
    await page.keyboard.press('Escape')
    await expect.poll(() => chip().count()).toBe(0)
    await page.mouse.up()
    await page.waitForTimeout(200)
    expect(await cardOf(a)).toEqual(start)
    expect((await cardOf(b))?.tabs).toBe(1)
    // The ghost goes once the card is back on it.
    await expect.poll(() => page.locator('[data-oa-move-ghost]').count()).toBe(0)
  })

  it('takes the ghost away at once when the card is dropped, and flies a card moved without a merge back on Escape', async () => {
    const { a } = await ids()
    const start = await drawnRectOf(a)
    const spot = await headSpot(a)
    await page.mouse.move(spot.x, spot.y)
    await page.mouse.down()
    await page.mouse.move(spot.x + 120, spot.y + 260, { steps: 8 })
    expect(await page.locator('[data-oa-move-ghost]').count()).toBe(1)
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await expect.poll(() => drawnRectOf(a)).toEqual(start)
    await expect.poll(() => page.locator('[data-oa-move-ghost]').count()).toBe(0)
    await page.mouse.move(spot.x, spot.y)
    await page.mouse.down()
    await page.mouse.move(spot.x + 120, spot.y + 260, { steps: 8 })
    await page.mouse.up()
    expect(await page.locator('[data-oa-move-ghost]').count()).toBe(0)
  })

  it('shows how many more tabs come with the first on the chip of a card with several', async () => {
    const { b, c } = await ids()
    // Pressed on the header's blank, not a tab: the whole card moves.
    const blank = await page.locator(`[data-oa-card="${c}"] [data-oa-head-blank]`).boundingBox()
    if (blank === null) throw new Error('no blank on the header')
    await page.mouse.move(blank.x + blank.width / 2, blank.y + blank.height / 2)
    await page.mouse.down()
    const target = await headSpot(b)
    await page.mouse.move(target.x, target.y, { steps: 8 })
    await chip().waitFor()
    expect(await chip().locator('[data-oa-merge-chip-count]').textContent()).toBe('+1')
    await page.keyboard.press('Escape')
    await page.mouse.up()
  })

  it('takes nothing into its own header, a card still being created or a pinned card, and moves no pinned card', async () => {
    const { a, b, p } = await ids()
    const spot = await headSpot(a)
    await page.mouse.move(spot.x, spot.y)
    await page.mouse.down()
    await page.mouse.move(spot.x + 30, spot.y, { steps: 6 })
    await showsNoMerge()
    await page.mouse.up()
    await dragOntoHeader(a, p)
    await showsNoMerge()
    await page.mouse.up()
    await head(b).hover()
    await page.locator(`[data-oa-card="${b}"] button[aria-label="card.pin"]`).click()
    await expect.poll(async () => (await cardOf(b))?.pinned).toBeDefined()
    await dragOntoHeader(a, b)
    await showsNoMerge()
    await page.mouse.up()
    await dragOntoHeader(b, a)
    await showsNoMerge()
    await page.mouse.up()
    expect((await cardOf(a))?.tabs).toBe(1)
    expect((await cardOf(b))?.tabs).toBe(1)
  })
})

describe('a tab dragged along its strip, off its card or onto another card (卡片设计稿 动画二, owner 2026-12-16)', () => {
  const tabIds = (id: string) => page.locator(`[data-oa-card="${id}"] [role="tab"]`)
    .evaluateAll(tabs => tabs.map(tab => tab.getAttribute('data-tab')))
  const tabCenter = async (id: string, index: number) => {
    const box = await page.locator(`[data-oa-card="${id}"] [role="tab"]`).nth(index).boundingBox()
    if (box === null) throw new Error(`no tab ${String(index)} on ${id}`)
    return { x: box.x + box.width * 0.4, y: box.y + box.height / 2 }
  }
  const cards = () => fixture(canvas => canvas.cards())

  it('moves a tab to another place in its strip', async () => {
    const { c } = await ids()
    const [first, second] = await tabIds(c)
    const firstTab = await page.locator(`[data-oa-card="${c}"] [role="tab"]`).nth(0).boundingBox()
    const strip = await page.locator(`[data-oa-card="${c}"] [role="tablist"]`).boundingBox()
    if (firstTab === null || strip === null) throw new Error('no strip')
    // The strip shows the selected second tab, so only the end of the first one may be in sight: press its visible start
    // and take it past the second.
    const pressX = Math.max(firstTab.x, strip.x) + 6
    const y = firstTab.y + firstTab.height / 2
    await page.mouse.move(pressX, y)
    await page.mouse.down()
    await page.mouse.move(strip.x + strip.width - 4, y, { steps: 8 })
    await expect.poll(() => page.locator(`[data-oa-card="${c}"] [data-oa-tab-insert]`).count()).toBe(1)
    await page.mouse.up()
    await expect.poll(() => tabIds(c)).toEqual([second, first])
    expect((await cards()).length).toBe(4)
    expect(await page.locator('[data-oa-tab-insert]').count()).toBe(0)
  })

  it('takes a tab dragged off its card into a new card as large as it, under the pointer, focused', async () => {
    const { c } = await ids()
    const source = await cardOf(c)
    const from = await tabCenter(c, 1)
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x - 200, from.y + 400, { steps: 10 })
    await page.locator('[data-oa-detached-tab]').waitFor()
    await page.mouse.up()
    await expect.poll(async () => (await cards()).length).toBe(5)
    const fixtureCards: readonly string[] = Object.values(await ids())
    const added = (await cards()).find(card => !fixtureCards.includes(card.id))
    expect(added).toMatchObject({ w: source?.w, h: source?.h, components: 1 })
    expect(await focusedCard()).toBe(added?.id)
    expect((await cardOf(c))?.components).toBe(1)
    expect(await page.locator('[data-oa-detached-tab]').count()).toBe(0)
    // The tab stays under the pointer where it was grabbed.
    const grabbedAt = { x: from.x - (source?.x ?? 0), y: from.y - (source?.y ?? 0) }
    expect(added?.x).toBeCloseTo(from.x - 200 - grabbedAt.x, 0)
    expect(added?.y).toBeCloseTo(from.y + 400 - grabbedAt.y, 0)
  })

  // The card a tab is dragged out as shows a still picture of the tab's content, fading in as it opens (卡片实现规格
  // 11.3 脱出, D12); the content itself mounts once, when the tab is dropped.
  const picture = () => page.locator('[data-oa-detached-tab] [inert]')
  const dragTabOut = async (id: string) => {
    const from = await tabCenter(id, 1)
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x - 200, from.y + 300, { steps: 8 })
    await page.locator('[data-oa-detached-tab]').waitFor()
  }

  it('shows a still picture of the dragged tab\'s content in the card it becomes, fading in as the card opens', async () => {
    const { c } = await ids()
    // What would load or play in a copy keeps only its box (负责人 12-17: iframe、video 先留底色).
    await page.locator(`[data-oa-card="${c}"] [data-fixture-body]`).evaluate((body) => {
      const frame = document.createElement('iframe')
      frame.srcdoc = '<p>live</p>'
      body.append(frame)
    })
    await dragTabOut(c)
    await picture().waitFor({ state: 'attached' })
    expect(await picture().getAttribute('aria-hidden')).toBe('true')
    expect(await picture().locator('[data-fixture-body]').textContent()).toContain('body text to press on')
    // A picture only: none of the canvas's marks, so nothing finds a second card body in it.
    expect(await picture().evaluate(copy => [copy, ...copy.querySelectorAll('*')]
      .flatMap(part => part.getAttributeNames().filter(name => name.startsWith('data-oa-'))))).toEqual([])
    expect(await page.locator('[data-oa-card-body]').count()).toBe((await cards()).filter(card => card.status === 'open').length)
    expect(await picture().locator('iframe').evaluate(frame => [frame.getAttribute('srcdoc'), frame.getAttribute('src')])).toEqual([null, null])
    const fade = await picture().evaluate(copy => copy.getAnimations().map(animation => animation.effect?.getTiming().duration))
    expect(fade).toEqual([180])
    await expect.poll(() => picture().evaluate(copy => copy.getAnimations().length)).toBe(0)
    expect(await picture().evaluate(copy => getComputedStyle(copy).opacity)).toBe('1')
    // The picture is laid out at the body's size, cut by the card as it opens.
    const sourceBody = await page.locator(`[data-oa-card="${c}"] [data-oa-card-body]`).boundingBox()
    const shown = await picture().boundingBox()
    expect(shown?.width).toBeCloseTo(sourceBody?.width ?? 0, 0)
    expect(shown?.height).toBeCloseTo(sourceBody?.height ?? 0, 0)
    await page.keyboard.press('Escape')
    await page.mouse.up()
    expect(await page.locator('[data-oa-detached-tab]').count()).toBe(0)
  })

  it('shows the picture at once with reduced motion', async () => {
    const { c } = await ids()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    try {
      await dragTabOut(c)
      await picture().waitFor({ state: 'attached' })
      expect(await picture().evaluate(copy => [copy.getAnimations().length, getComputedStyle(copy).opacity])).toEqual([0, '1'])
      await page.keyboard.press('Escape')
      await page.mouse.up()
    } finally {
      await page.emulateMedia({ reducedMotion: 'no-preference' })
    }
  })

  it('puts a tab dragged onto another card\'s header into that card, shown and focused', async () => {
    const { b, c } = await ids()
    const [, second] = await tabIds(c)
    const from = await tabCenter(c, 1)
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x, from.y + 120, { steps: 6 })
    const spot = await headSpot(b)
    await page.mouse.move(spot.x, spot.y, { steps: 8 })
    await page.locator('[data-oa-merge-chip]').waitFor()
    // The card the tab comes from stays; only a whole card moved gives way to the chip.
    expect(await page.locator(`[data-oa-card="${c}"][data-merge-source]`).count()).toBe(0)
    await page.mouse.up()
    await expect.poll(async () => (await cardOf(b))?.components).toBe(2)
    expect((await cardOf(b))?.selected).toBe(second)
    expect(await focusedCard()).toBe(b)
    expect((await cardOf(c))?.components).toBe(1)
    expect((await cards()).length).toBe(4)
  })

  it('does not take a tab out of a pinned card', async () => {
    const { c } = await ids()
    await head(c).hover()
    await page.locator(`[data-oa-card="${c}"] button[aria-label="card.pin"]`).click()
    await expect.poll(async () => (await cardOf(c))?.pinned).toBeDefined()
    const from = await tabCenter(c, 1)
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x - 200, from.y + 300, { steps: 8 })
    expect(await page.locator('[data-oa-detached-tab]').count()).toBe(0)
    await page.mouse.up()
    expect((await cards()).length).toBe(4)
    expect((await cardOf(c))?.components).toBe(2)
  })

  it('puts everything back on Escape', async () => {
    const { c } = await ids()
    const before = await tabIds(c)
    const from = await tabCenter(c, 1)
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x - 200, from.y + 300, { steps: 8 })
    await page.locator('[data-oa-detached-tab]').waitFor()
    // Its place in the strip closes while it is out (动画二 脱出).
    const dragged = page.locator(`[data-oa-card="${c}"] [role="tab"]`).nth(1)
    await expect.poll(async () => (await dragged.boundingBox())?.width ?? 0).toBeLessThan(2)
    await page.keyboard.press('Escape')
    await page.mouse.up()
    expect(await page.locator('[data-oa-detached-tab]').count()).toBe(0)
    expect(await tabIds(c)).toEqual(before)
    expect((await cards()).length).toBe(4)
    // …and opens again once it is back.
    await expect.poll(async () => (await dragged.boundingBox())?.width ?? 0).toBeGreaterThan(60)
  })
})

describe('⇧⌘ + wheel over a card only zooms the canvas (owner 2026-12-16, 12-18)', () => {
  const scrollerOf = (id: string) => page.locator(`[data-oa-card="${id}"] [data-fixture-scroller]`)
  const scrollTopOf = (id: string) => scrollerOf(id).evaluate(element => element.scrollTop)

  it('leaves content that scrolls itself alone under ⇧⌘ + wheel and pinch, and scrolls it under a plain wheel', async () => {
    const { a } = await ids()
    const box = await scrollerOf(a).boundingBox()
    if (box === null) throw new Error('no scroller')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    const before = await fixture(canvas => canvas.camera())
    await page.keyboard.down('Shift')
    await page.keyboard.down('Meta')
    await page.mouse.wheel(0, 200)
    await page.keyboard.up('Meta')
    await page.keyboard.up('Shift')
    await expect.poll(() => fixture(canvas => canvas.camera().zoom)).toBeLessThan(before.zoom)
    expect(await scrollTopOf(a)).toBe(0)
    const zoomed = await fixture(canvas => canvas.camera())
    // A trackpad pinch arrives as a wheel with ctrlKey.
    await page.keyboard.down('Control')
    await page.mouse.wheel(0, -100)
    await page.keyboard.up('Control')
    await expect.poll(() => fixture(canvas => canvas.camera().zoom)).toBeGreaterThan(zoomed.zoom)
    expect(await scrollTopOf(a)).toBe(0)
    const pinched = await fixture(canvas => canvas.camera())
    await page.mouse.wheel(0, 120)
    await expect.poll(() => scrollTopOf(a)).toBeGreaterThan(0)
    expect(await fixture(canvas => canvas.camera())).toEqual(pinched)
  })
})

describe('another window changes the card while this one drags it (N3)', () => {
  it('keeps the width another window set while this window moved the card by its header', async () => {
    const { a } = await ids()
    const before = await cardOf(a)
    if (before === undefined) throw new Error('no card')
    const spot = await headSpot(a)
    await page.mouse.move(spot.x, spot.y)
    await page.mouse.down()
    await page.mouse.move(spot.x + 60, spot.y + 30, { steps: 6 })
    await fixture((canvas) => { canvas.elsewhere.move(canvas.ids.a, { w: 470 }) })
    expect((await cardOf(a))?.w).toBe(470)
    await page.mouse.move(spot.x + 120, spot.y + 60, { steps: 6 })
    // What the user sees while still dragging: the new width, at the place the pointer took the card.
    expect(await drawnRectOf(a)).toEqual({ x: before.x + 120, y: before.y + 60, w: 470, h: before.h })
    await page.mouse.up()
    await expect.poll(async () => (await cardOf(a))?.x).toBe(before.x + 120)
    expect(await cardOf(a)).toMatchObject({ y: before.y + 60, w: 470, h: before.h })
    expect(await drawnRectOf(a)).toEqual({ x: before.x + 120, y: before.y + 60, w: 470, h: before.h })
  })

  it('keeps the place another window set while this window resized the card from its right edge', async () => {
    const { a } = await ids()
    const before = await cardOf(a)
    const edge = await page.locator(`[data-oa-card="${a}"] [data-edge="e"]`).boundingBox()
    if (before === undefined || edge === null) throw new Error('no card edge')
    const start = { x: edge.x + edge.width / 2, y: edge.y + edge.height / 2 }
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(start.x + 40, start.y, { steps: 6 })
    await fixture((canvas) => { canvas.elsewhere.move(canvas.ids.a, { x: 60, y: 300 }) })
    await page.mouse.move(start.x + 80, start.y, { steps: 6 })
    // While still resizing, the card stays where the other window put it and grows by the pointer.
    expect(await drawnRectOf(a)).toEqual({ x: 60, y: 300, w: before.w + 80, h: before.h })
    await page.mouse.up()
    await expect.poll(async () => (await cardOf(a))?.w).toBe(before.w + 80)
    expect(await cardOf(a)).toMatchObject({ x: 60, y: 300, h: before.h })
    expect(await drawnRectOf(a)).toEqual({ x: 60, y: 300, w: before.w + 80, h: before.h })
  })
})

describe('another window closes the card before this one hears of it (N1)', () => {
  it('keeps both tabs when this window closes the tab it does not show', async () => {
    const { c } = await ids()
    await fixture((canvas) => {
      canvas.holdEchoes()
      canvas.elsewhere.closeCard(canvas.ids.c)
    })
    const tabs = page.locator(`[data-oa-card="${c}"] [role="tab"]`)
    expect(await tabs.count()).toBe(2)
    await tabs.nth(0).locator('button[aria-label="tab.close"]').click()
    await fixture((canvas) => { canvas.releaseEchoes() })
    await expect.poll(async () => (await cardOf(c))?.status).toBe('closed')
    expect((await cardOf(c))?.components).toBe(2)
    expect(await page.locator(`[data-oa-card="${c}"]`).count()).toBe(0)
  })
})

describe('a resized card snaps the sides it moves to the cards in sight (spec 4-07, owner 2026-12-16)', () => {
  /** Drag an edge of a card by a distance, holding the press for checks before the release. */
  const pressEdge = async (id: string, edge: string) => {
    const handle = await page.locator(`[data-oa-card="${id}"] [data-edge="${edge}"]`).boundingBox()
    if (handle === null) throw new Error(`no ${edge} edge on ${id}`)
    return { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 }
  }

  it('brings a dragged top edge level with the next card\'s top, draws the line and shows the size meanwhile', async () => {
    const { a, b } = await ids()
    const other = await cardOf(b)
    // Card A starts 103 pixels lower than B; its top edge is dragged up to 3 pixels below B's top.
    await fixture((canvas) => { canvas.elsewhere.move(canvas.ids.a, { y: 143 }) })
    await expect.poll(async () => (await cardOf(a))?.y).toBe(143)
    const before = await cardOf(a)
    const top = await pressEdge(a, 'n')
    await page.mouse.move(top.x, top.y)
    await page.mouse.down()
    await page.mouse.move(top.x, top.y - 100, { steps: 8 })
    await expect.poll(() => page.locator('[data-oa-guides] [data-guide]').count()).toBeGreaterThan(0)
    await expect.poll(() => page.locator(`[data-oa-card="${a}"] [data-oa-size-badge]`).textContent())
      .toBe(`${String(before?.w)} × ${String((before?.h ?? 0) + 143 - (other?.y ?? 0))}`)
    await page.mouse.up()
    await expect.poll(async () => (await cardOf(a))?.y).toBe(other?.y)
    expect((await cardOf(a))?.h).toBe((before?.h ?? 0) + 143 - (other?.y ?? 0))
    expect(await page.locator('[data-oa-guides] [data-guide]').count()).toBe(0)
    expect(await page.locator('[data-oa-size-badge]').count()).toBe(0)
  })

  it('resizes freely once ⌘ is held during the resize', async () => {
    const { a } = await ids()
    await fixture((canvas) => { canvas.elsewhere.move(canvas.ids.a, { y: 143 }) })
    await expect.poll(async () => (await cardOf(a))?.y).toBe(143)
    const top = await pressEdge(a, 'n')
    await page.mouse.move(top.x, top.y)
    await page.mouse.down()
    await page.mouse.move(top.x, top.y - 10, { steps: 2 })
    await page.keyboard.down('Meta')
    await page.mouse.move(top.x, top.y - 100, { steps: 6 })
    await page.mouse.up()
    await page.keyboard.up('Meta')
    await expect.poll(async () => (await cardOf(a))?.y).toBe(43)
  })
})

describe('resize handles sit inside the card (frozen spec 整窗画布.html .rz)', () => {
  /** Press at a point of card A's frame, drag by (dx, dy) and release. */
  async function dragFrom(point: { x: number; y: number }, dx: number, dy: number): Promise<void> {
    await page.mouse.move(point.x, point.y)
    await page.mouse.down()
    await page.mouse.move(point.x + dx, point.y + dy, { steps: 6 })
    await page.mouse.up()
  }

  async function frameOf(id: string) {
    const box = await page.locator(`[data-oa-card="${id}"]`).boundingBox()
    if (box === null) throw new Error(`no card ${id}`)
    return box
  }

  it('shows the bottom-right grip only while the card is pointed at', async () => {
    const { a } = await ids()
    const grip = page.locator(`[data-oa-card="${a}"] [data-edge="se"]`)
    const opacity = () => grip.evaluate(element => getComputedStyle(element, '::after').opacity)
    await page.mouse.move(5, 880)
    await expect.poll(opacity).toBe('0')
    const box = await frameOf(a)
    await page.mouse.move(box.x + box.width - 30, box.y + box.height - 30)
    await expect.poll(opacity).toBe('1')
  })

  it('resizes from 4px inside the right edge, where only half a straddling handle used to reach', async () => {
    const { a } = await ids()
    const before = await cardOf(a)
    const box = await frameOf(a)
    await dragFrom({ x: box.x + box.width - 4.5, y: box.y + box.height / 2 }, 50, 0)
    await expect.poll(async () => (await cardOf(a))?.w).toBe((before?.w ?? 0) + 50)
  })

  it('resizes from 11px inside the bottom-right corner, where only 8px of a straddling corner used to reach', async () => {
    const { a } = await ids()
    const before = await cardOf(a)
    const box = await frameOf(a)
    await dragFrom({ x: box.x + box.width - 11, y: box.y + box.height - 11 }, 30, 20)
    await expect.poll(async () => (await cardOf(a))?.w).toBe((before?.w ?? 0) + 30)
    expect(await cardOf(a)).toMatchObject({ x: before?.x, y: before?.y, h: (before?.h ?? 0) + 20 })
  })
})
