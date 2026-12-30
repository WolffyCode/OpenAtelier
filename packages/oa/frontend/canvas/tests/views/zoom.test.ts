import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { openCanvas } from '../browser.ts'

async function open(t: TestContext) {
  const { page } = await openCanvas()
  t.after(() => page.close())
  return {
    /** Set these zooms one after another within one frame. */
    zoom: (...zooms: number[]) => page.evaluate((zooms) => {
      for (const zoom of zooms) window.scene.sync({ camera: { ...window.scene.saved.camera, zoom } })
    }, zooms),
    select: (id: string) => page.evaluate((id) => {
      window.scene.sync({ cards: window.scene.saved.cards.map(card => card.id === 'A' ? { ...card, selected: id } : card) })
    }, id),
    maximize: (isMaximized: boolean) => page.evaluate((isMaximized) => {
      window.scene.maximize('B', isMaximized)
      return window.scene.shows.splice(0)
    }, isMaximized),
    /** What the tabs were told since the last call, once the frames that tell it have passed. */
    told: () => page.evaluate(async () => {
      for (let frame = 0; frame < 3; frame++) await new Promise(requestAnimationFrame)
      return window.scene.shows.splice(0)
    }),
  }
}

test('a tab learns the zoom before it is shown, then each change at most once a frame', async (t) => {
  const canvas = await open(t)
  assert.deepEqual(await canvas.told(), ['a1 1', 'a1 show', 'b1 1', 'b1 show'])
  await canvas.zoom(0.75)
  assert.deepEqual(await canvas.told(), ['a1 0.75', 'b1 0.75'])
  await canvas.zoom(0.8, 0.9, 1.1)
  assert.deepEqual(await canvas.told(), ['a1 1.1', 'b1 1.1'])
  await canvas.zoom(1.1)
  assert.deepEqual(await canvas.told(), [])
})

test('a hidden tab learns no zoom until it is shown again', async (t) => {
  const canvas = await open(t)
  await canvas.select('a2')
  await canvas.told()
  await canvas.zoom(0.75)
  assert.deepEqual((await canvas.told()).sort(), ['a2 0.75', 'b1 0.75'])
  await canvas.select('a1')
  assert.deepEqual(await canvas.told(), ['a1 0.75', 'a1 show', 'a2 hide'])
})

test('a maximized card is told the size it is drawn at', async (t) => {
  const canvas = await open(t)
  await canvas.zoom(0.75)
  await canvas.told()
  assert.ok((await canvas.maximize(true)).includes('b1 1'))
  await canvas.told()
  await canvas.zoom(0.6)
  assert.deepEqual(await canvas.told(), [])
  assert.ok((await canvas.maximize(false)).includes('b1 0.6'))
})
