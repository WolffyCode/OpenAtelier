import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { BarEdge } from '../../src/bar-layout.ts'
import { openShell } from '../browser.ts'

const CANVAS = 'oa:canvas.list'
const SETTINGS = 'oa:app.settings'
const BELL = 'oa:app.notifications'
const ZOOM = 'oa:canvas.zoom'
/** Longer than the buttons take to move aside. */
const SHIFT_MS = 260
/** Over each bar, in its first half. */
const OVER: Record<BarEdge, [number, number]> = { top: [400, 20], left: [20, 200], right: [1262, 60], bottom: [400, 782] }

const at = (id: string) => `[data-bar] [data-id="${id}"]`

async function open(t: TestContext) {
  const { page, errors } = await openShell()
  t.after(() => page.close())
  async function middle(selector: string): Promise<[number, number]> {
    const { x, y, width, height } = (await page.locator(selector).boundingBox())!
    return [x + width / 2, y + height / 2]
  }
  async function lift(id: string, to: [number, number]) {
    await page.mouse.move(...await middle(at(id)))
    await page.mouse.down()
    await page.mouse.move(...to, { steps: 6 })
    await page.waitForTimeout(SHIFT_MS)
  }
  return {
    page, errors, middle, lift,
    async carry(id: string, to: [number, number]) {
      await lift(id, to)
      await page.mouse.up()
    },
    /** The buttons drawn on one bar, in order. */
    drawn: (edge: BarEdge) => page.locator(`[data-bar="${edge}"] [data-id]`).evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.id)),
    box: async (selector: string) => (await page.locator(selector).boundingBox())!,
    slots: () => page.locator('.oa-bar-slot').count(),
  }
}

test('a carried button shows its place among the others, and lands there', async (t) => {
  const { page, errors, lift, drawn, box, middle } = await open(t)
  const bell = await middle(at(BELL))
  const settings = await box(at(SETTINGS))
  await lift(ZOOM, [bell[0], bell[1] - 4])
  assert.deepEqual(await page.locator('[data-bar="right"] .oa-bar-start > *').evaluateAll(nodes =>
    nodes.map(node => (node as HTMLElement).dataset.id ?? node.className)), [SETTINGS, 'oa-bar-slot', BELL])
  const slot = await box('.oa-bar-slot')
  assert.equal(slot.x, settings.x)
  const lifted = await box('.oa-bar-lifted')
  assert.ok(lifted.x + lifted.width <= slot.x, 'the button in the hand leaves its place in sight')
  assert.ok((await middle(at(BELL)))[1] > bell[1] + 20, 'the bell has moved aside')
  await page.mouse.up()
  assert.deepEqual(await drawn('right'), [SETTINGS, ZOOM, BELL])
  assert.deepEqual(await box(at(ZOOM)), slot)
  assert.equal(await page.locator('.oa-bar-slot, .oa-bar-lifted, .oa-bar-dropFrame').count(), 0)
  assert.deepEqual(errors, [])
})

test('an edge without buttons names itself, and lights up under the pointer', async (t) => {
  const { page, lift, drawn } = await open(t)
  await lift(BELL, [600, 400])
  assert.deepEqual(await page.locator('.oa-bar-dropFrame').allTextContents(), ['放到左栏'])
  assert.equal(await page.locator('.oa-bar-dropFrame[data-on]').count(), 0)
  await page.mouse.move(...OVER.left, { steps: 4 })
  assert.equal(await page.locator('.oa-bar-dropFrame[data-on] .oa-bar-slot').count(), 1)
  await page.mouse.up()
  assert.deepEqual(await drawn('left'), [BELL])
})

test('letting go away from the bars, and Escape, leave everything where it was', async (t) => {
  const { page, carry, lift, drawn, slots } = await open(t)
  await carry(BELL, [600, 400])
  assert.deepEqual(await drawn('right'), [SETTINGS, BELL])
  await lift(BELL, OVER.left)
  await page.keyboard.press('Escape')
  assert.equal(await slots(), 0)
  await page.mouse.up()
  assert.deepEqual(await drawn('right'), [SETTINGS, BELL])
  assert.deepEqual(await drawn('left'), [])
})

test('a carried button does not open, and opens at the next press', async (t) => {
  const { page, lift, middle } = await open(t)
  const home = await middle(at(BELL))
  await lift(BELL, [600, 400])
  await page.mouse.move(...home, { steps: 4 })
  await page.mouse.up()
  assert.equal(await page.locator('[data-oa-notice-center]').count(), 0)
  await page.locator(at(BELL)).click()
  assert.equal(await page.locator('[data-oa-notice-center]').count(), 1)
})

test('a change to the canvas waits until the button is let go', async (t) => {
  const { page, lift, slots, drawn } = await open(t)
  await lift(BELL, OVER.left)
  await page.evaluate(() => { window.dispatchEvent(new Event('resize')) })
  assert.equal(await slots(), 1)
  await page.mouse.up()
  assert.deepEqual(await drawn('left'), [BELL])
})

test('the canvas button is a drop-down across and an icon down the sides, and its list opens towards the canvas', async (t) => {
  const { page, errors, carry, box } = await open(t)
  const LIST = '[data-oa-modal="oa:canvas.list"]'
  for (const edge of ['top', 'left', 'bottom', 'right'] as const) {
    if (edge !== 'top') await carry(CANVAS, OVER[edge])
    const isSide = edge === 'left' || edge === 'right'
    assert.equal(await page.locator(`[data-bar="${edge}"] [data-id="${CANVAS}"]`).count(), 1, edge)
    assert.equal(await page.locator(`${at(CANVAS)} .oa-cv-name`).count(), isSide ? 0 : 1, edge)
    await page.locator(at(CANVAS)).click()
    const button = await box(at(CANVAS))
    const list = await box(LIST)
    if (edge === 'top') assert.ok(list.y >= button.y + button.height, edge)
    if (edge === 'bottom') assert.ok(list.y + list.height <= button.y, edge)
    if (edge === 'left') assert.ok(list.x >= button.x + button.width, edge)
    if (edge === 'right') assert.ok(list.x + list.width <= button.x, edge)
    await page.locator(at(CANVAS)).click()
    assert.equal(await page.locator(LIST).count(), 0, edge)
  }
  assert.deepEqual(errors, [])
})

test('the canvas button can be taken off, and its key then opens the list in the corner', async (t) => {
  const { page, box } = await open(t)
  await page.locator(at(CANVAS)).click({ button: 'right' })
  await page.getByText('从栏里拿掉').click()
  assert.equal(await page.locator(at(CANVAS)).count(), 0)
  await page.keyboard.press('Meta+Shift+KeyJ')
  const { x, y } = await box('[data-oa-modal="oa:canvas.list"]')
  assert.deepEqual([x, y], [8, 44])
})

test('canvases are put in order by dragging the whole row, which has no handle', async (t) => {
  const { page } = await open(t)
  const names = () => page.locator('.oa-cv-rowTitle').allTextContents()
  for (const name of ['乙', '丙']) {
    await page.locator(at(CANVAS)).click()
    await page.getByText('新建画布…').click()
    await page.keyboard.type(name)
    await page.keyboard.press('Enter')
  }
  await page.locator(at(CANVAS)).click()
  const [first] = await names()
  const rows = page.locator('.oa-cv-row')
  assert.deepEqual(await rows.first().locator(':scope > *').evaluateAll(nodes => nodes.map(node => node.className)), ['oa-swatch', 'oa-cv-rowText', 'oa-cv-rowEnd'])
  await rows.nth(2).locator('.oa-cv-rowText').dragTo(rows.nth(0))
  assert.deepEqual(await names(), ['丙', first, '乙'])
})

test('the minimap follows a pan only while its button is on a bar', async (t) => {
  const { page } = await open(t)
  const MINIMAP = 'oa:canvas.minimap'
  async function pan() {
    await page.mouse.move(600, 400)
    await page.keyboard.down('Meta')
    await page.keyboard.down('Shift')
    await page.mouse.down()
    await page.mouse.move(660, 430, { steps: 4 })
    const shown = await page.locator('[data-oa-minimap]').count()
    await page.mouse.up()
    await page.keyboard.up('Shift')
    await page.keyboard.up('Meta')
    return shown
  }
  assert.equal(await pan(), 0)
  await page.locator(at(SETTINGS)).click({ button: 'right' })
  await page.getByText('画布设计…').click()
  await page.locator(`.oa-editor-tile[data-button="${MINIMAP}"]`).click()
  await page.locator('.oa-editor-edge[data-bar="bottom"] [data-segment="end"] .oa-editor-target').click()
  await page.keyboard.press('Escape')
  await page.locator(at(MINIMAP)).waitFor()
  assert.equal(await pan(), 1)
})
