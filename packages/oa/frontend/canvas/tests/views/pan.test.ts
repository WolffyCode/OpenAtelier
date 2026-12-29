import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { openCanvas } from '../browser.ts'

const HELD = ['Shift', 'Meta'] as const
const EMPTY_PLACE = { x: 1100, y: 100 }

async function open(t: TestContext) {
  const canvas = await openCanvas()
  t.after(() => canvas.page.close())
  const { page } = canvas
  /** Pan by dragging with both keys held, and keep holding. */
  async function pan(x: number, y: number) {
    for (const key of HELD) await page.keyboard.down(key)
    await canvas.drag(EMPTY_PLACE, { x: EMPTY_PLACE.x + x, y: EMPTY_PLACE.y + y })
  }
  async function letGo() {
    await page.mouse.up()
    for (const key of HELD) await page.keyboard.up(key)
  }
  return { ...canvas, pan, letGo, camera: async () => (await canvas.saved()).camera }
}

test('a zoom during a pan is kept, and the pan goes on from it', async (t) => {
  const canvas = await open(t)
  await canvas.pan(-60, -40)
  await canvas.page.mouse.wheel(0, 200)
  await canvas.page.waitForFunction(() => window.scene.saved.camera.zoom !== 1)
  const zoomed = await canvas.camera()
  const card = await canvas.box('[data-oa-card="A"]')
  await canvas.page.mouse.move(EMPTY_PLACE.x - 90, EMPTY_PLACE.y - 60, { steps: 3 })
  const moved = await canvas.box('[data-oa-card="A"]')
  assert.ok(Math.abs(moved.x - card.x + 30) < 1 && Math.abs(moved.y - card.y + 20) < 1)
  await canvas.letGo()
  assert.equal((await canvas.camera()).zoom, zoomed.zoom)
  assert.deepEqual(await canvas.box('[data-oa-card="A"]'), moved)
})

test('an arrow key during a pan is kept', async (t) => {
  const canvas = await open(t)
  await canvas.pan(-60, 0)
  const before = await canvas.box('[data-oa-card="A"]')
  await canvas.page.evaluate(() => { window.scene.controller.command('panRight') })
  const after = await canvas.box('[data-oa-card="A"]')
  assert.equal(after.x, before.x - 120)
  await canvas.letGo()
  assert.deepEqual(await canvas.box('[data-oa-card="A"]'), after)
})

test('a press lets a flight arrive, and a drag stops it where it is', async (t) => {
  const canvas = await open(t)
  const { page } = canvas
  await page.evaluate(() => { window.scene.controller.zoomTo(0.5) })
  await page.mouse.click(EMPTY_PLACE.x, EMPTY_PLACE.y)
  await page.waitForFunction(() => window.scene.saved.camera.zoom === 0.5)
  await page.evaluate(() => { window.scene.controller.zoomTo(2) })
  await page.mouse.move(EMPTY_PLACE.x, EMPTY_PLACE.y)
  await page.mouse.down()
  await page.mouse.move(EMPTY_PLACE.x + 20, EMPTY_PLACE.y + 20, { steps: 2 })
  await page.mouse.up()
  const { zoom } = await canvas.camera()
  await page.waitForTimeout(400)
  assert.ok(zoom > 0.5 && zoom < 2, String(zoom))
  assert.equal((await canvas.camera()).zoom, zoom)
})

for (const what of ['pan', 'card'] as const) {
  test(`a drag of the ${what} pressed during a flight goes on from where the flight arrived`, async (t) => {
    const canvas = await open(t)
    const { page } = canvas
    if (what === 'pan') for (const key of HELD) await page.keyboard.down(key)
    const from = what === 'pan' ? EMPTY_PLACE : await canvas.headAt('B')
    await page.mouse.move(from.x, from.y)
    await page.evaluate(() => { window.scene.controller.zoomTo(0.5) })
    await page.waitForFunction(() => document.querySelector<HTMLElement>('.card')!.style.transform !== 'translate(80px, 80px) scale(1)')
    await page.mouse.down()
    await page.waitForFunction(() => window.scene.saved.camera.zoom === 0.5)
    const arrived = await canvas.box('[data-oa-card="B"]')
    await page.mouse.move(from.x - 30, from.y - 40, { steps: 3 })
    const dragged = await canvas.box('[data-oa-card="B"]')
    assert.deepEqual([dragged.width, dragged.height], [arrived.width, arrived.height])
    // A dragged card may snap to its neighbour.
    const slack = what === 'pan' ? 1 : 9
    const isUnderPointer = Math.abs(dragged.x - arrived.x + 30) <= slack && Math.abs(dragged.y - arrived.y + 40) <= slack
    assert.ok(isUnderPointer, JSON.stringify([arrived, dragged]))
    await canvas.letGo()
    assert.equal((await canvas.camera()).zoom, 0.5)
    assert.deepEqual(await canvas.box('[data-oa-card="B"]'), dragged)
  })
}

test('a card held while the canvas zooms or moves stays in the hand, and stays there on release', async (t) => {
  const canvas = await open(t)
  const { page } = canvas
  const from = await canvas.headAt('B')
  await canvas.drag(from, { x: from.x + 40, y: from.y + 170 })
  const at = { x: from.x + 40, y: from.y + 170 }
  const held = await canvas.box('[data-oa-card="B"]')
  /** Where the hand holds the card, as a share of its size. */
  const grip = (box: typeof held) => [(at.x - box.x) / box.width, (at.y - box.y) / box.height]
  const isHeld = (box: typeof held) => grip(box).every((share, side) => Math.abs(share - grip(held)[side]!) < 0.03)

  for (const key of HELD) await page.keyboard.down(key)
  await page.mouse.wheel(0, 200)
  await page.waitForFunction(() => window.scene.saved.camera.zoom !== 1)
  const zoomed = await canvas.box('[data-oa-card="B"]')
  assert.ok(zoomed.width < held.width && isHeld(zoomed), JSON.stringify([held, zoomed]))
  for (const key of HELD) await page.keyboard.up(key)

  await page.evaluate(() => { window.scene.controller.command('panRight') })
  await page.waitForTimeout(500)
  const panned = await canvas.box('[data-oa-card="B"]')
  assert.ok(isHeld(panned), JSON.stringify([held, panned]))
  await page.mouse.up()
  assert.deepEqual(await canvas.box('[data-oa-card="B"]'), panned)
})

for (const { name, isPinned } of [{ name: 'a card', isPinned: false }, { name: 'a pinned card', isPinned: true }]) {
  test(`a tab held in the strip of ${name} while the canvas zooms and moves is torn off at the point held`, async (t) => {
    const canvas = await open(t)
    const { page } = canvas
    if (isPinned) await page.evaluate(() => { window.scene.controller.reveal('A'); window.scene.controller.command('pin') })
    const from = await canvas.tabAt('a2')
    const tab = await canvas.box('[data-tab="a2"]')
    const grip = from.x - tab.x
    await canvas.drag(from, { x: from.x - 12, y: from.y + 2 })
    const card = await canvas.box('[data-oa-card="A"]')

    for (const key of HELD) await page.keyboard.down(key)
    await page.mouse.wheel(0, 200)
    await page.waitForFunction(() => window.scene.saved.camera.zoom !== 1)
    for (const key of HELD) await page.keyboard.up(key)
    await page.evaluate(() => { window.scene.controller.command('panRight') })
    await page.waitForTimeout(500)
    const { zoom } = await canvas.camera()
    // Its card is part of the canvas, so it goes with the others. A pinned one stays.
    const followed = await canvas.box('[data-oa-card="A"]')
    assert.ok(Math.abs(followed.width - card.width * (isPinned ? 1 : zoom)) < 1, JSON.stringify([card, followed]))

    const to = { x: from.x + 330, y: from.y + 333 }
    await page.mouse.move(to.x, to.y, { steps: 3 })
    await canvas.animation('a2', 'finish')
    const held = await canvas.box('[data-tab="a2"]')
    // The card may snap to another one.
    assert.ok(Math.abs((to.x - held.x) / zoom - grip) < 9, JSON.stringify({ grip, held, to, zoom }))
  })
}
