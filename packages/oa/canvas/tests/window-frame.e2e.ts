/**
 * The Mac window frame (开发员丙, G5, S15): only the top row moves the window — its empty stretches, the window buttons'
 * corner and the gaps between buttons — never its buttons, the side and bottom bars or the canvas below it; what opens
 * over the top row takes its own presses; a full-screen window has no drag at all. The page is marked the way the
 * desktop preload marks it (`data-platform`, `data-fullscreen`), and each point is decided by DSH's own rule for the
 * regions Electron collects: the last box in document order that holds the point says whether it drags.
 */
import type { Locator, Page } from 'playwright'
import { expect, it } from 'vitest'
import { isDraggableAt, type RegionRect } from '@deepseek-ai/dsh-client-web/src/window-drag/regions.ts'
import { newChat, openCanvas, placeBarButtons, sessionsButton } from './support/composition-window.ts'

/**
 * The window drag regions as Electron collects them: every laid-out box whose app-region is drag or no-drag, in
 * document order.
 * @param page - the page.
 * @returns the regions.
 */
async function windowRegions(page: Page): Promise<RegionRect[]> {
  return page.evaluate(() => {
    const regions: RegionRect[] = []
    for (const element of document.querySelectorAll('*')) {
      const style = getComputedStyle(element)
      const region = style.getPropertyValue('-webkit-app-region')
      if (style.visibility === 'hidden' || style.display === 'none') continue
      const rect = element.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) continue
      if (region === 'drag' || region === 'no-drag') regions.push({ x: rect.x, y: rect.y, width: rect.width, height: rect.height, draggable: region === 'drag' })
    }
    return regions
  })
}

/**
 * The middle of an element on the screen, in whole pixels as the tests' other measures are: a row laid out again can
 * move a box by a fraction of a pixel (150.40625 → 150.5 going full screen) without anything moving to the eye.
 */
async function middleOf(element: Locator): Promise<[number, number]> {
  const box = await element.boundingBox()
  if (box === null) throw new Error('not drawn')
  return [Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2)]
}

/** One of the top row's buttons, by its name. */
const topButton = (page: Page, name: string | RegExp) => page.locator('[data-oa-bar="top"]').getByRole('button', { name, exact: typeof name === 'string' })

/** Open the canvas as the Mac desktop shows it, a conversation card on it. */
async function openOnMac() {
  const opened = await openCanvas()
  await newChat(opened.page)
  await opened.page.evaluate(() => { document.documentElement.dataset.platform = 'darwin' })
  return opened
}

/** An empty stretch of the top row, right of the canvas button. */
const TOP_ROW_GAP: [number, number] = [1200, 20]
/** The corner the system draws the window buttons in, left of the canvas button. */
const WINDOW_BUTTONS_CORNER: [number, number] = [40, 20]
/** The canvas just under the top row. */
const UNDER_TOP_ROW: [number, number] = [1000, 60]

it('moves the window from the top row\'s empty stretches and its window-button corner, not from its buttons or below it (S15 一)', async () => {
  const { page } = await openOnMac()
  const regions = await windowRegions(page)
  const drags = (point: [number, number]) => isDraggableAt(regions, ...point)
  expect(drags(TOP_ROW_GAP)).toBe(true)
  expect(drags(WINDOW_BUTTONS_CORNER)).toBe(true)
  // The band is the top row's 40 and no more.
  expect(drags([1000, 39])).toBe(true)
  expect(drags([1000, 40])).toBe(false)
  expect(drags(UNDER_TOP_ROW)).toBe(false)
  // The default top row holds the canvas button alone (S11 1.1).
  expect(drags(await middleOf(topButton(page, /^Canvas:/u)))).toBe(false)
})

it('keeps the window buttons\' corner and every freed stretch for dragging with the bars hidden (⇧⌘\\, S15 图 04)', async () => {
  const { page } = await openOnMac()
  await placeBarButtons(page, [['Search', 'top.start']])
  const searchSpot = await middleOf(topButton(page, /^Search/u))
  const canvasButton = await middleOf(topButton(page, /^Canvas:/u))
  await page.mouse.move(800, 500)
  await page.keyboard.press('Shift+Meta+Backslash')
  await page.locator('[data-oa-bar="top"][data-oa-hidden]').waitFor({ state: 'attached' })
  const regions = await windowRegions(page)
  expect(isDraggableAt(regions, ...searchSpot)).toBe(true)
  expect(isDraggableAt(regions, ...canvasButton)).toBe(false)
})

it('takes a press on the top row while a question is open as the question\'s, not a window drag (S15 一)', async () => {
  const { page } = await openOnMac()
  await page.evaluate(() => {
    window.__OA_PROBE__.ask({
      title: 'Delete “Canvas 2”?', body: 'Its cards go too.', confirmLabel: 'Delete', danger: true,
      anchor: { x: 1200, y: 60, width: 120, height: 28 }, align: 'end',
    })
  })
  await page.getByRole('alertdialog').waitFor()
  const regions = await windowRegions(page)
  expect(isDraggableAt(regions, ...TOP_ROW_GAP)).toBe(false)
  expect(isDraggableAt(regions, ...await middleOf(page.getByRole('alertdialog')))).toBe(false)
})

it('lets what opens from the top row take its presses: the Sessions panel subtracts its box (S15 一)', async () => {
  const { page } = await openOnMac()
  await (await sessionsButton(page)).click()
  const panel = page.locator('[data-shell-overlay] > *').first()
  await panel.waitFor()
  expect(await panel.evaluate(element => getComputedStyle(element).getPropertyValue('-webkit-app-region'))).toBe('no-drag')
})

it('has no window drag at all in full screen: the window does not move and a double click does nothing (S15 五)', async () => {
  const { page } = await openOnMac()
  await placeBarButtons(page, [['Zoom', 'top.end']])
  const before = await middleOf(topButton(page, /^Zoom/u))
  await page.evaluate(() => { document.documentElement.dataset.fullscreen = 'true' })
  const regions = await windowRegions(page)
  expect(regions.some(region => region.draggable)).toBe(false)
  expect(isDraggableAt(regions, ...TOP_ROW_GAP)).toBe(false)
  // The row's right part stays where it was: going full screen moves only the left part over.
  expect(await middleOf(topButton(page, /^Zoom/u))).toEqual(before)
})

it('puts the canvas capsule at the left in full screen and after the window buttons in a window (S15 五)', async () => {
  const { page } = await openOnMac()
  // A button at each end of the top row, the ones the default puts elsewhere (S11 1.1).
  await placeBarButtons(page, [['Sessions', 'top.start'], ['Zoom', 'top.end']])
  const button = page.locator('[data-oa-canvas-name]')
  const look = () => button.evaluate((element) => {
    const [square, name] = element.querySelectorAll(':scope > span')
    if (square === undefined || name === undefined) throw new Error('no square or name')
    return {
      button: Math.round(element.getBoundingClientRect().left),
      square: Math.round(square.getBoundingClientRect().left),
      name: [getComputedStyle(name).fontSize, getComputedStyle(name).fontWeight],
    }
  })
  const sessions = () => middleOf(topButton(page, 'Sessions'))
  const zoom = () => middleOf(topButton(page, /^Zoom/u))
  const inWindow = { button: 84, square: 88, name: ['13px', '600'] }
  expect(await look()).toEqual(inWindow)
  const sessionsInWindow = await sessions()
  const zoomInWindow = await zoom()
  // The row's left part slides over in 160ms on the shared ease (S15 五).
  expect(await page.locator('[data-oa-bar="top"]').evaluate(row => [getComputedStyle(row).transitionProperty, getComputedStyle(row).transitionDuration]))
    .toEqual(['left', '0.16s'])

  await page.evaluate(() => { document.documentElement.dataset.fullscreen = 'true' })
  // Measured once the row's slide is over: in its last frame a button still stands a pixel short.
  const rowSettled = () => page.locator('[data-oa-bar="top"]').evaluate(row => row.getAnimations().length === 0)
  await expect.poll(rowSettled).toBe(true)
  await expect.poll(look).toEqual({ ...inWindow, button: 12, square: 16 })
  // The buttons after it come along; the right part stays.
  const [sessionsX, sessionsY] = sessionsInWindow
  expect(await sessions()).toEqual([sessionsX - 72, sessionsY])
  expect(await zoom()).toEqual(zoomInWindow)
  // The canvas menu grows from the button where it now stands.
  await button.click()
  const menu = page.locator('[data-oa-canvas-menu]')
  await menu.waitFor()
  expect((await menu.boundingBox())?.x).toBe(12)
  await page.keyboard.press('Escape')
  await expect.poll(() => menu.count()).toBe(0)

  await page.evaluate(() => { delete document.documentElement.dataset.fullscreen })
  await expect.poll(rowSettled).toBe(true)
  await expect.poll(look).toEqual(inWindow)
})

it('drags a maximized window bar only in its blank areas and never in system full screen', async () => {
  const { page } = await openOnMac()
  const head = page.locator('[data-oa-card-head]')
  await head.getByRole('button', { name: 'Add another tab', exact: true }).click()
  await head.getByRole('tablist').waitFor()
  await page.keyboard.press('Meta+Shift+Enter')
  const card = page.locator('[data-maximized]')
  await card.waitFor()
  const band = card.locator('[data-window-drag]')
  const region = (item: Locator) => item.evaluate(el => getComputedStyle(el).getPropertyValue('-webkit-app-region'))
  expect(await region(band)).toBe('drag')
  expect(await band.boundingBox()).toMatchObject({ x: 0, y: 0, height: 40 })
  const blank = await middleOf(head.locator('[data-oa-head-blank]'))
  const regions = await windowRegions(page)
  expect(isDraggableAt(regions, ...blank)).toBe(true)
  expect(isDraggableAt(regions, blank[0], 39)).toBe(true)
  expect(isDraggableAt(regions, blank[0], 40)).toBe(false)
  const controls = head.locator('[role=tab], button:visible')
  expect(await controls.count()).toBeGreaterThanOrEqual(6)
  for (const item of await controls.all()) {
    expect(await region(item)).toBe('no-drag')
    expect(isDraggableAt(regions, ...await middleOf(item))).toBe(false)
  }
  await page.evaluate(() => { document.documentElement.dataset.fullscreen = 'true' })
  expect(await band.isVisible()).toBe(false)
  expect((await windowRegions(page)).some(box => box.draggable)).toBe(false)
  await page.evaluate(() => { delete document.documentElement.dataset.fullscreen })
  await head.getByRole('tab').last().getByRole('button', { name: 'Close tab' }).click()
  await card.locator('[data-oa-title-tab]').waitFor({ state: 'attached' })
  await page.mouse.move(320, 2)
  await expect.poll(async () => (await head.boundingBox())?.y).toBe(0)
  const title = head.locator('[data-oa-title-tab]')
  const single = await windowRegions(page)
  expect(await region(title)).toBe('no-drag')
  expect(isDraggableAt(single, ...await middleOf(title))).toBe(false)
  expect(isDraggableAt(single, ...await middleOf(head.locator('[data-oa-head-blank]')))).toBe(true)
  expect(isDraggableAt(single, ...await middleOf(head.locator('[data-oa-link-button]')))).toBe(false)
})

it('marks no window drag outside the Mac desktop: in a browser the band takes no press', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const regions = await windowRegions(page)
  expect(regions.some(region => region.draggable)).toBe(false)
  expect(await page.locator('[data-window-drag]').evaluate(element => getComputedStyle(element).pointerEvents)).toBe('none')
})
