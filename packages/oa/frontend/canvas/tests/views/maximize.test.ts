import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { openCanvas } from '../browser.ts'

const A = '[data-oa-card="A"]'
const B = '[data-oa-card="B"]'
const WHOLE_WINDOW = { x: 0, y: 0, width: 1280, height: 800 }

async function open(t: TestContext) {
  const canvas = await openCanvas()
  t.after(() => canvas.page.close())
  const maximize = (isMaximized: boolean) => canvas.page.evaluate((isMaximized) => { window.scene.maximize('B', isMaximized) }, isMaximized)
  return { ...canvas, maximize }
}

/** Whatever an animation set on the cards and must take back. */
const leftovers = '[data-resizing],[data-covered],.card[style*="translate:"],.card[style*="overflow"],.body[style*="width"]'

test('a card grows from its place and goes back to it, over cards that do not move', async (t) => {
  const canvas = await open(t)
  const [other, card] = [await canvas.box(A), await canvas.box(B)]
  await canvas.maximize(true)
  assert.equal(await canvas.animation('b1', 'pause'), 1)
  assert.deepEqual(await canvas.box(B), card)
  assert.equal(await canvas.page.locator(B).evaluate(node => getComputedStyle(node).overflowClipMargin), '0px')
  assert.deepEqual(await canvas.box(A), other)
  assert.equal(await canvas.count('[data-covered]'), 0)
  await canvas.animation('b1', 'finish')
  assert.deepEqual(await canvas.box(B), WHOLE_WINDOW)
  assert.equal(await canvas.count(A + '[data-covered]'), 1)

  await canvas.maximize(false)
  assert.equal(await canvas.animation('b1', 'pause'), 1)
  assert.deepEqual(await canvas.box(B), WHOLE_WINDOW)
  assert.deepEqual(await canvas.box(A), other)
  assert.equal(await canvas.count('[data-covered]'), 0)
  await canvas.animation('b1', 'finish')
  assert.deepEqual(await canvas.box(B), card)
  assert.deepEqual(await canvas.box(A), other)
  assert.equal(await canvas.count(leftovers), 0)
  assert.deepEqual(canvas.errors, [])
})

test('the other cards are not laid out again, and the maximized one only once each way', async (t) => {
  const canvas = await open(t)
  await canvas.page.waitForFunction(() => window.scene.layouts.a1 === 1 && window.scene.layouts.b1 === 1)
  await canvas.page.evaluate(() => {
    document.querySelector('[data-sample="a1"] .list')!.scrollTop = 777
    const removed: Node[] = []
    const observer = new MutationObserver((records) => { for (const record of records) removed.push(...record.removedNodes) })
    observer.observe(document.querySelector('.world')!, { childList: true })
    Object.assign(window, { removed })
  })
  const layouts = () => canvas.page.evaluate(() => ({ ...window.scene.layouts }))
  await canvas.maximize(true)
  await canvas.page.waitForTimeout(320)
  assert.deepEqual(await layouts(), { a1: 1, b1: 2 })
  await canvas.maximize(false)
  await canvas.page.waitForTimeout(320)
  assert.deepEqual(await layouts(), { a1: 1, b1: 3 })
  assert.equal(await canvas.page.evaluate(() => (Reflect.get(window, 'removed') as Node[]).length), 0)
  assert.equal(await canvas.page.evaluate(() => document.querySelector('[data-sample="a1"] .list')!.scrollTop), 777)
})

test('a card turned round half way goes on from where it is and leaves nothing behind', async (t) => {
  const canvas = await open(t)
  const [other, card] = [await canvas.box(A), await canvas.box(B)]
  await canvas.maximize(true)
  await canvas.page.evaluate((selector) => {
    for (const item of document.querySelector(selector)!.getAnimations()) {
      item.pause()
      item.currentTime = 80
    }
  }, B)
  const half = await canvas.box(B)
  assert.ok(half.width > card.width && half.width < WHOLE_WINDOW.width)
  await canvas.maximize(false)
  assert.equal(await canvas.animation('b1', 'pause'), 1)
  const turned = await canvas.box(B)
  for (const side of ['x', 'y', 'width', 'height'] as const) assert.ok(Math.abs(turned[side] - half[side]) < 1, side)
  // The first animation's cancel event has arrived by now. It must not let go of the content held for the second.
  assert.equal(await canvas.count(B + '[data-resizing]'), 1)
  await canvas.animation('b1', 'finish')
  assert.deepEqual(await canvas.box(B), card)
  assert.deepEqual(await canvas.box(A), other)
  assert.equal(await canvas.count(leftovers), 0)
})

test('with a tab title focused, the window\'s keys reach the window and plain keys move between the tabs', async (t) => {
  const { page, saved } = await open(t)
  const card = async () => (await saved()).cards.find(item => item.id === 'A')!
  await page.locator('[data-tab="a1"]').focus()
  await page.keyboard.press('ArrowRight')
  assert.equal((await card()).selected, 'a2')
  await page.keyboard.press('ArrowLeft')
  assert.equal((await card()).selected, 'a1')
  for (const isMaximized of [true, false]) {
    await page.locator('[data-tab="a1"]').focus()
    await page.keyboard.press('Shift+Meta+Enter')
    assert.equal((await card()).maximized, isMaximized)
  }
  await page.locator('[data-tab="a1"]').focus()
  for (const modifier of ['Meta', 'Shift', 'Control', 'Alt']) await page.keyboard.press(modifier + '+ArrowRight')
  assert.equal((await card()).selected, 'a1')
})
