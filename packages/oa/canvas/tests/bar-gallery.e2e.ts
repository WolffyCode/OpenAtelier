/** Exercise the chooser in a real dark window with the isolated host. @module */
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import type { Locator } from 'playwright'
import { expect, it } from 'vitest'
import { openCanvas, openAnotherWindow } from './support/composition-window.ts'
import { FIXED_ACCENT } from './support/theme-probe.ts'

const OUTPUT = process.env.OA_BAR_SHOTS?.trim()
const VIEWPORT = { width: 1440, height: 900 }

async function editorTabs(preview: Locator) {
  return preview.locator('[data-preview-file]').evaluate((file) => {
    const head = file.parentElement
    if (!head) throw new Error('No sample card header')
    const box = head.getBoundingClientRect()
    const at = (selector: string) => {
      const item = head.querySelector(selector)
      if (!item) throw new Error('Missing preview element ' + selector)
      const rect = item.getBoundingClientRect()
      const style = getComputedStyle(item)
      return { x: rect.x - box.x, y: rect.y - box.y, width: rect.width, color: style.color, visibility: style.visibility }
    }
    const divider = getComputedStyle(file, '::after')
    const selected = file.previousElementSibling
    const terminal = file.nextElementSibling
    const add = terminal?.nextElementSibling
    const sync = document.querySelector('[data-preview] [data-oa-icon="sync-cards"]')?.parentElement
    if (!selected || !terminal || !add || !sync) throw new Error('Incomplete preview header')
    return {
      x: box.x, y: box.y, width: box.width,
      file: at('[data-preview-file] [data-oa-icon="g-code"]'),
      close: at('[data-preview-file] [data-oa-icon="general/close"]'),
      divider: { width: divider.width, height: divider.height },
      terminal: at('[data-preview-terminal] > span:last-of-type'),
      gap: add.getBoundingClientRect().left - terminal.getBoundingClientRect().right,
      shownTab: [getComputedStyle(selected).backgroundColor, getComputedStyle(selected).boxShadow],
      tabTop: selected.getBoundingClientRect().top - box.top,
      tabHeight: selected.getBoundingClientRect().height,
      headLine: getComputedStyle(head, '::after').backgroundColor,
      sync: getComputedStyle(sync).boxShadow,
      link: at('[data-oa-icon="link-chain"]'),
      running: getComputedStyle(terminal.querySelector('i') ?? terminal).backgroundImage,
      add: at('[data-oa-icon="general/add"]'),
    }
  })
}

it('previews a chat button and places it on the left bar at the indicated insertion line', async () => {
  const first = await openCanvas()
  const page = await openAnotherWindow(first.page, VIEWPORT, { locale: 'zh-CN', deviceScaleFactor: 2 })
  const shoot = async (name: string) => {
    if (OUTPUT) await page.screenshot({ path: join(OUTPUT, name + '.png'), animations: 'disabled' })
  }
  await page.mouse.click(350, 20, { button: 'right' })
  await page.getByRole('menuitem', { name: /边栏图标设置|Bar icon settings/u }).click()
  await page.getByRole('menu').waitFor({ state: 'detached' })
  const dialog = page.locator('[data-shortcut-modal="bar-chooser"]')
  const preview = dialog.locator('[data-preview]')
  const tray = dialog.locator('[data-tray]')
  const chat = tray.locator('[data-button="kind:openatelier.chat"]')
  const left = preview.locator('[data-zone="left"]')
  await tray.locator('[data-button="search"]').hover()
  await page.waitForTimeout(700)
  await shoot('1')
  expect(await tray.locator('[data-group="system"] [data-button]').evaluateAll(items =>
    items.map(item => item.getAttribute('data-button')))).toEqual(['sessions', 'search', 'minimap'])
  const source = await chat.boundingBox()
  const zone = await left.boundingBox()
  if (!source || !zone) throw new Error('Missing chat or drop target')
  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2)
  await page.mouse.down()
  await page.mouse.move(zone.x + zone.width / 2, zone.y + 76, { steps: 12 })
  await left.locator('[data-line]').waitFor()
  await shoot('1b')
  const draggingTabs = await editorTabs(preview)
  const line = await left.locator('[data-line]').boundingBox()
  expect(line).toMatchObject({ width: 14, height: 2 })
  await page.mouse.up()
  const placed = left.locator('[data-button="kind:openatelier.chat"]')
  await placed.waitFor()
  await page.mouse.move(200, 700)
  await shoot('1c')
  const placedTabs = await editorTabs(preview)
  if (OUTPUT) writeFileSync(join(OUTPUT, 'tabs.json'), JSON.stringify({ '1b': draggingTabs, '1c': placedTabs }))
  const previewWidth = (await preview.boundingBox())?.width
  if (!previewWidth) throw new Error('Missing preview')
  const previewScale = previewWidth / VIEWPORT.width
  for (const tabs of [draggingTabs, placedTabs]) {
    expect(tabs.close.visibility).toBe('hidden')
    expect(tabs.close.width).toBeCloseTo(14 * previewScale, 1)
    expect(Number.parseFloat(tabs.divider.width)).toBeCloseTo(1, 1)
    expect(Number.parseFloat(tabs.divider.height)).toBeCloseTo(14, 1)
    // The same tabs as a focused card's: a blue block in the middle of the header, a line at the header's foot.
    expect(tabs.shownTab).toEqual(FIXED_ACCENT.shownTab)
    expect(tabs.tabTop).toBeCloseTo(5 * previewScale, 1)
    expect(tabs.tabHeight).toBeCloseTo(28 * previewScale, 1)
    expect(tabs.headLine).toBe('rgb(52, 58, 69)')
    expect(tabs.gap).toBeCloseTo(6 * previewScale, 1)
    expect(tabs.sync).toContain('inset')
    expect(tabs.file.color).toBe('rgb(152, 195, 121)')
    expect(tabs.add.color).toBe('rgb(142, 147, 157)')
    expect(tabs.link.color).toBe(tabs.add.color)
    expect(tabs.running).toContain('conic-gradient')
    // Compare from the reserved close slot so the Latin filenames' font metrics cancel out.
    const closeToLabel = 14 + 10 + 2 + 11 + 16 + 7
    const labelEndToPlus = 7 + 10 + 10 + 6 + (26 - 16) / 2
    expect(tabs.terminal.x - tabs.close.x).toBeCloseTo(closeToLabel * previewScale, 1)
    expect(tabs.add.x - tabs.terminal.x - tabs.terminal.width).toBeCloseTo(labelEndToPlus * previewScale, 1)
  }
  const metrics = await page.evaluate(() => {
    return ['[data-oa-canvas-name]', '[data-preview] [data-button="kind:openatelier.chat"]',
      '[data-preview] [data-button="kind:openatelier.chat"] svg', '[data-shortcut-modal="bar-chooser"] button',
      '[data-tray] [data-button="search"]', '[data-preview]', '[data-zone="left"]'].map((selector) => {
      const element = document.querySelector(selector)
      if (!element) throw new Error(selector)
      const { width, height, x, y } = element.getBoundingClientRect()
      const { color, fontFamily, fontSize } = getComputedStyle(element)
      return { selector, width, height, x, y, color, fontFamily, fontSize }
    })
  })
  const shellFont = await page.locator('[data-oa-bar="top"]').evaluate(row => getComputedStyle(row.parentElement ?? row).fontFamily)
  for (const measured of metrics) expect(measured.fontFamily, measured.selector).toBe(shellFont)
  if (OUTPUT) writeFileSync(join(OUTPUT, 'metrics.json'), JSON.stringify({ metrics, line }))
  expect(await chat.count()).toBe(0)
  expect(await dialog.boundingBox()).toMatchObject({ width: 816, y: 58 })
  expect(await preview.boundingBox()).toMatchObject({ width: 784, height: 490 })
  const narrowWindow = { width: 516, height: 384 }
  await page.setViewportSize(narrowWindow)
  const narrowPreview = await preview.boundingBox()
  const narrowButton = await placed.boundingBox()
  const footer = await dialog.getByRole('button', { name: '好了' }).boundingBox()
  if (!narrowPreview || !narrowButton || !footer) throw new Error('Missing compact preview controls')
  expect(narrowButton.width).toBeCloseTo(28 * 1.4 * narrowPreview.width / VIEWPORT.width, 1)
  expect(footer.y + footer.height).toBeLessThan(narrowWindow.height)
  await shoot('narrow')
  await tray.locator('[data-button="search"]').scrollIntoViewIfNeeded()
  await shoot('narrow-scrolled')
  expect(await dialog.getByRole('button', { name: '好了' }).boundingBox()).toEqual(footer)
  await page.setViewportSize(VIEWPORT)
  await placed.dragTo(tray)
  await chat.waitFor()
  await chat.click()
  await left.locator('[data-target]').click()
  await placed.waitFor()
  await placed.click()
  await page.keyboard.press('Escape')
  expect(await dialog.count()).toBe(1)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  await page.locator('[data-oa-bar="left"] [data-oa-bar-unit="kind:openatelier.chat"] button').hover()
  await page.waitForTimeout(700)
  await shoot('online')
  await page.mouse.click(350, 20, { button: 'right' })
  await page.getByRole('menuitem', { name: /边栏图标设置|Bar icon settings/u }).click()
  await tray.locator('[data-button="minimap"]').dragTo(preview.locator('[data-zone="bottom"]'), { targetPosition: { x: 620, y: 6 } })
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  const mapButton = page.locator('[data-oa-bar-unit="minimap"] button')
  await mapButton.hover()
  await page.waitForTimeout(700)
  await shoot('minimap-hover')
  await page.mouse.move(300, 300)
  await page.waitForTimeout(400)
  await shoot('off')
  await mapButton.click()
  await page.mouse.move(300, 300)
  await page.locator('[data-oa-minimap]').waitFor()
  await shoot('pinned')
})

it('compresses gaps before scrolling a full preview segment, then auto-scrolls to the last gap', async () => {
  const { page } = await openCanvas()
  await page.setViewportSize(VIEWPORT)
  const count = 16
  await page.evaluate((total) => { window.__OA_PROBE__.registerBarFixtures(total) }, count)
  await page.mouse.click(350, 20, { button: 'right' })
  await page.getByRole('menuitem', { name: 'Bar icon settings…' }).click()
  await page.getByRole('menu').waitFor({ state: 'detached' })
  const dialog = page.locator('[data-shortcut-modal="bar-chooser"]')
  const segment = dialog.locator('[data-zone="top"][data-segment="start"]')
  const run = segment.locator('[data-run]')
  const gap = () => run.evaluate((row) => {
    const boxes = [...row.querySelectorAll('[data-button]')].map(node => node.getBoundingClientRect())
    return Math.min(...boxes.slice(1).map((box, i) => box.left - (boxes[i]?.right ?? box.left)))
  })
  const tray = dialog.locator('[data-tray]')
  const target = segment.locator('[data-target]')
  const fixture = (i: number) => tray.locator(`[data-button="fixture.bar.${String(i)}"]`)
  for (let index = 0; index < count - 1; index += 1) {
    await fixture(index).press('Enter')
    await target.press('Enter')
    if (index === 1) expect(await gap()).toBeGreaterThan(0)
  }
  expect(await gap()).toBe(0)
  const overflow = await run.evaluate(row => row.scrollWidth - row.clientWidth)
  expect(overflow).toBeGreaterThan(0)
  if (OUTPUT) await page.screenshot({ path: join(OUTPUT, 'crowded.png'), animations: 'disabled' })
  const box = await run.boundingBox()
  if (!box) throw new Error('Missing top segment')
  await fixture(count - 1).hover()
  await page.mouse.down()
  await page.mouse.move(box.x + box.width - 4, box.y + box.height / 2, { steps: 10 })
  await expect.poll(() => run.evaluate(row => row.scrollLeft)).toBeGreaterThanOrEqual(overflow - 1)
  if (OUTPUT) await page.screenshot({ path: join(OUTPUT, 'crowded-end.png'), animations: 'disabled' })
  await page.mouse.up()
  expect(await run.locator('[data-button]').last().getAttribute('data-button')).toBe('fixture.bar.15')
  expect(await run.locator('[data-button]').count()).toBe(count)
})
