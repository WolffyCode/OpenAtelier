/** Adapted from packages/oa/canvas/tests/card-status.e2e.ts, 0323. */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { openCanvas } from '../browser.ts'

async function measure(t: TestContext, width: number, height: number) {
  const { page, errors } = await openCanvas()
  t.after(() => page.close())
  await page.setViewportSize({ width: width + 240, height: height + 220 })
  await page.evaluate(({ width, height }) => {
    const card = window.scene.saved.cards.find(card => card.id === 'B')!
    window.scene.sync({ cards: [{ ...card, x: 60, y: 40, w: width, h: height }] })
  }, { width, height })
  const card = page.locator('[data-oa-card="B"]')
  const box = await card.boundingBox()
  assert.equal(box?.width, width)
  assert.equal(box?.height, height)
  assert.equal(await card.locator('[data-oa-status-flow]').count(), 0)

  type Layer = { width: number; height: number }
  async function layers() {
    const session = await page.context().newCDPSession(page)
    let kept: Layer[] = []
    session.on('LayerTree.layerTreeDidChange', (event) => {
      if (event.layers) kept = event.layers.filter(layer => layer.drawsContent)
        .map(({ width, height }) => ({ width, height }))
    })
    try {
      await session.send('LayerTree.enable')
      await page.waitForTimeout(300)
    } finally {
      await session.detach()
    }
    assert.ok(kept.length, 'Chromium did not report its drawing layers')
    return kept
  }

  const dark = await layers()
  await card.locator('[data-oa-head-blank]').click()
  await page.waitForFunction(() => document.querySelector('[data-oa-card="B"] [data-oa-status-flow]')
    ?.getAnimations({ subtree: true }).some(animation => animation.playState === 'running'))
  const lit = await layers()
  const full = (items: Layer[]) => items.filter(layer => layer.width >= width * 0.9 && layer.height >= height * 0.9).length
  const area = (items: Layer[]) => items.reduce((sum, layer) => sum + layer.width * layer.height, 0)
  const report = JSON.stringify({ dark, lit })
  assert.ok(full(dark) > 0, report)
  assert.equal(full(lit), full(dark), report)
  assert.deepEqual(errors, [])
  return area(lit) - area(dark)
}

test('lighting a card adds no card-sized compositor layer, even after doubling both dimensions (0323)', async (t) => {
  const regular = await measure(t, 1200, 700)
  const large = await measure(t, 2400, 1400)
  // Chromium reports four fixed-size canvases even on a small card. Measure the area that grows with the card.
  const growth = 2400 * 1400 - 1200 * 700
  assert.ok(large - regular < growth * 0.25, JSON.stringify({ regular, large }))
})
