import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { openCanvas } from '../browser.ts'

async function open(t: TestContext) {
  const canvas = await openCanvas()
  t.after(() => canvas.page.close())
  const { page } = canvas
  return {
    ...canvas,
    /** Report a status as a component does, and wait for it to be drawn. */
    report: (tab: string, status: string) => page.evaluate(async ([tab, status]) => {
      window.scene.controller.status(new Set([tab]), tab, status)
      for (let frame = 0; frame < 3; frame++) await new Promise(requestAnimationFrame)
    }, [tab, status] as const),
    colorOf: (selector: string) => page.locator(selector).evaluate(node => getComputedStyle(node).backgroundColor),
  }
}

test('a tab that asks for a look shows the dot of an approval and no words, wherever it is', async (t) => {
  const canvas = await open(t)
  const { page, report } = canvas
  // The only tab of a card writes its status out.
  await report('b1', '等你批准')
  const words = () => page.locator('[data-tab="b1"]').innerText()
  const color = await canvas.colorOf('[data-tab="b1"] .statusDot')
  assert.match(await words(), /等你批准/)
  await report('b1', '要你看')
  assert.equal(await words(), 'b1')
  assert.equal(await page.locator('[data-tab="b1"] .tabMark').getAttribute('aria-label'), '要你看')
  assert.equal(await canvas.colorOf('[data-tab="b1"] .statusDot'), color)
  assert.equal(await page.locator('[data-oa-card="B"]').getAttribute('data-oa-status'), null)

  await page.evaluate(() => {
    window.scene.sync({ cards: window.scene.saved.cards.map(card => card.id === 'B' ? { ...card, x: 6000 } : card) })
  })
  const dot = page.locator('.edge-dot')
  assert.equal(await dot.getAttribute('data-level'), 'action')
  assert.equal(await dot.getAttribute('title'), 'b1')
})

test('a tab that asks for a look leaves the outline of its card to the other tabs', async (t) => {
  const { page, report } = await open(t)
  await report('a1', '执行中')
  await report('a2', '要你看')
  assert.equal(await page.locator('[data-oa-card="A"]').getAttribute('data-oa-status'), 'running')
  assert.equal(await page.locator('[data-tab="a2"] .tabMark').getAttribute('data-oa-tab-mark'), 'calling')
})
