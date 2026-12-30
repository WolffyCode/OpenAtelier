import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openCanvas } from '../browser.ts'

test('sync and resizing use the supplied range without publishing local geometry or moving the camera', async (t) => {
  const { page, errors } = await openCanvas()
  t.after(() => page.close())
  const base = { left: 20, top: 30, right: 1440, bottom: 860 }
  const before = await page.evaluate((base) => {
    const { scene } = window
    scene.sync({ mode: 'fixed', extent: { mode: 'fixed', base } })
    return scene.saved
  }, base)
  assert.deepEqual(before.extent?.base, base)
  const card = page.locator('[data-oa-card="A"]')
  const large = await card.boundingBox()
  await page.setViewportSize({ width: 720, height: 500 })
  await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
  assert.notDeepEqual(await card.boundingBox(), large)
  assert.deepEqual(await page.evaluate(() => window.scene.saved), before)
  assert.equal(await page.evaluate(() => window.scene.writes), 0)
  assert.deepEqual(errors, [])
})
