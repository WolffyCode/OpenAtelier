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
