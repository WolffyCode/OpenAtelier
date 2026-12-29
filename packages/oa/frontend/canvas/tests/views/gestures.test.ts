import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { CanvasRecord } from '../../src/index.ts'
import { openCanvas, type Point } from '../browser.ts'

/** How long a card must be held over a header before it shrinks to its chip. */
const DWELL_MS = 120
const EMPTY_PLACE = { x: 900, y: 740 }
const CHIP = '.stage > .mergeChip'
const MINIMAP = '[data-oa-minimap]'

async function open(t: TestContext, options?: Parameters<typeof openCanvas>[0]) {
  const canvas = await openCanvas(options)
  t.after(() => canvas.page.close())
  return canvas
}
type Canvas = Awaited<ReturnType<typeof open>>

const shift = (from: Point, x: number, y: number) => ({ x: from.x + x, y: from.y + y })
const places = ({ cards }: CanvasRecord) => cards.map(({ id, x, y, w, h, tabs }) => ({ id, x, y, w, h, tabs: tabs.map(tab => tab.id) }))

/** Put a caret and a scroll position in a tab that already holds text. */
async function fill({ page }: Canvas, tab: string) {
  await page.evaluate((id) => {
    const box = document.querySelector(`[data-sample="${id}"]`)!
    box.querySelector('textarea')!.setSelectionRange(3, 3)
    box.querySelector('.list')!.scrollTop = 777
  }, tab)
}
const filled = { text: '打了一半的字', caret: 3, scroll: 777 }
const read = ({ page }: Canvas, tab: string) => page.evaluate((id) => {
  const box = document.querySelector(`[data-sample="${id}"]`)!
  const text = box.querySelector('textarea')!
  return { text: text.value, caret: text.selectionStart, scroll: box.querySelector('.list')!.scrollTop }
}, tab)

test('the minimap stays away while a card is dragged, and shows for its command', async (t) => {
  const canvas = await open(t)
  const from = await canvas.headAt('B')
  await canvas.drag(from, shift(from, 60, 40))
  assert.equal(await canvas.count(MINIMAP), 0)
  await canvas.page.mouse.up()
  await canvas.page.evaluate(() => { window.scene.controller.command('minimap') })
  assert.equal(await canvas.count(MINIMAP), 1)
})

test('the minimap follows a dragged card where the shell asks for it', async (t) => {
  const canvas = await open(t, { isMinimapFollowing: true })
  const from = await canvas.headAt('B')
  await canvas.drag(from, shift(from, 60, 40))
  assert.equal(await canvas.count(MINIMAP), 1)
})

test('a tab dragged out is a card under the pointer before the release, and is saved only then', async (t) => {
  const canvas = await open(t)
  await fill(canvas, 'a1')
  const before = places(await canvas.saved())
  const from = await canvas.tabAt('a1')
  const tab = await canvas.box('[data-tab="a1"]')
  // No other card is near enough there for the dragged one to snap to it.
  await canvas.drag(from, shift(from, 300, 333))
  await canvas.animation('a1', 'finish')

  assert.equal(await canvas.count('.card'), 3)
  assert.equal(await canvas.count(CHIP), 0)
  // Alone in its card, the tab is drawn as a title and may be narrower.
  const { x, y, height } = await canvas.box('[data-tab="a1"]')
  assert.deepEqual({ x, y, height }, { x: tab.x + 300, y: tab.y + 333, height: tab.height })
  assert.deepEqual(places(await canvas.saved()), before)
  assert.deepEqual(await read(canvas, 'a1'), filled)

  const drawn = await canvas.box(canvas.cardOf('a1'))
  assert.deepEqual([drawn.width, drawn.height], [480, 360])
  await canvas.page.mouse.up()
  assert.deepEqual(await canvas.box(canvas.cardOf('a1')), drawn)
  const saved = places(await canvas.saved())
  assert.deepEqual(saved.map(card => card.tabs), [['a2'], ['b1'], ['a1']])
  // The canvas starts 40 below the top of the window.
  assert.deepEqual([saved[2]!.x, saved[2]!.y, saved[2]!.w, saved[2]!.h], [drawn.x, drawn.y - 40, 480, 360])
  assert.deepEqual(await read(canvas, 'a1'), filled)
  assert.deepEqual(canvas.errors, [])
})

test('the card a tab opens into lays its content out once', async (t) => {
  const canvas = await open(t)
  await canvas.page.waitForFunction(() => window.scene.layouts.a1 === 1)
  const from = await canvas.tabAt('a1')
  await canvas.drag(from, shift(from, 60, 200))
  await canvas.page.waitForTimeout(260)
  assert.equal(await canvas.page.evaluate(() => window.scene.layouts.a1), 1)
})

test('Escape puts a dragged tab back with everything in it', async (t) => {
  const canvas = await open(t)
  await fill(canvas, 'a1')
  const before = places(await canvas.saved())
  const card = await canvas.box('[data-oa-card="A"]')
  const tab = await canvas.box('[data-tab="a1"]')
  const from = await canvas.tabAt('a1')
  await canvas.drag(from, shift(from, 60, 200))
  await canvas.page.keyboard.press('Escape')
  await canvas.page.mouse.up()
  await canvas.page.waitForTimeout(260)
  assert.equal(await canvas.count('.card'), 2)
  assert.deepEqual(places(await canvas.saved()), before)
  assert.deepEqual(await canvas.box('[data-oa-card="A"]'), card)
  assert.deepEqual(await canvas.box('[data-tab="a1"]'), tab)
  assert.deepEqual(await read(canvas, 'a1'), filled)
})

test('the copy that flies home on Escape loads nothing again', async (t) => {
  const canvas = await open(t)
  const loads: string[] = []
  await canvas.page.route('https://embedded.test/*', (route) => {
    loads.push(new URL(route.request().url()).pathname)
    return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
  })
  await canvas.page.evaluate(async () => {
    const box = document.querySelector('[data-sample="a1"]')!
    // The answers are no sound, video or object. Only the requests count, and each element ends with one event.
    await Promise.all(['iframe', 'embed', 'object', 'audio', 'video'].map((name) => {
      const loading = document.createElement(name)
      const ended = new Promise((resolve) => { for (const event of ['load', 'error']) loading.addEventListener(event, resolve) })
      loading.setAttribute(name === 'object' ? 'data' : 'src', 'https://embedded.test/' + name)
      loading.setAttribute('autoplay', '')
      box.append(loading)
      return ended
    }))
  })
  const before = loads.splice(0)
  assert.deepEqual([...new Set(before)].sort(), ['/audio', '/embed', '/iframe', '/object', '/video'])
  const from = await canvas.tabAt('a1')
  await canvas.drag(from, shift(from, 60, 200))
  await canvas.page.keyboard.press('Escape')
  await canvas.page.mouse.up()
  const copies = '.oa-surface > .card'
  assert.equal(await canvas.count(copies), 1)
  assert.equal(await canvas.count(`${copies} :is(iframe, embed, object, audio, video)`), 0)
  // The copy flies for 220 milliseconds.
  await canvas.page.waitForTimeout(400)
  // Chromium itself reloads an embed or object that moves to another card.
  assert.deepEqual(loads.filter(path => path !== '/embed' && path !== '/object'), [])
})

test('closing a tab while it is dragged closes that tab only, and saves nothing of the drag', async (t) => {
  const canvas = await open(t)
  const before = places(await canvas.saved())
  const from = await canvas.tabAt('a1')
  await canvas.drag(from, shift(from, 300, 333))
  await canvas.page.evaluate(() => { window.scene.controller.command('closeTab') })
  assert.deepEqual(places(await canvas.saved()), [{ ...before[0]!, tabs: ['a2'] }, before[1]])
  await canvas.page.keyboard.press('Escape')
  await canvas.page.mouse.up()
  assert.deepEqual(places(await canvas.saved()), [{ ...before[0]!, tabs: ['a2'] }, before[1]])
  assert.equal(await canvas.count('.card'), 2)
  assert.deepEqual(canvas.errors, [])
})

test('another change saved during a drag leaves the dragged tab in its card until the release', async (t) => {
  const canvas = await open(t)
  const from = await canvas.tabAt('a2')
  await canvas.drag(from, shift(from, 300, 333))
  await canvas.page.evaluate(() => { window.scene.controller.command('newTab') })
  assert.equal((await canvas.saved()).cards.length, 2)
  await canvas.page.keyboard.press('Escape')
  await canvas.page.mouse.up()
  const saved = places(await canvas.saved())
  assert.equal(saved.length, 2)
  assert.deepEqual(saved[0]!.tabs.filter(id => id === 'a1' || id === 'a2'), ['a1', 'a2'])
})

test('a dragged tab stays under the pointer when another change redraws the canvas', async (t) => {
  const canvas = await open(t)
  const from = await canvas.tabAt('a2')
  await canvas.drag(from, shift(from, 0, 100), shift(from, 90, 200))
  await canvas.animation('a2', 'finish')
  const drawn = await canvas.box(canvas.cardOf('a2'))
  await canvas.page.evaluate(() => { window.scene.sync({ name: '改了名' }) })
  assert.deepEqual(await canvas.box(canvas.cardOf('a2')), drawn)
  await canvas.page.mouse.up()
  const saved = await canvas.saved()
  assert.equal(saved.name, '改了名')
  assert.equal(saved.cards.length, 3)
})

test('a card shrinks to its chip only after it is held over another header, starting from its own place', async (t) => {
  const canvas = await open(t, { hasManualClock: true })
  const over = await canvas.headAt('A')
  await canvas.drag(await canvas.headAt('B'), over)
  await canvas.page.clock.runFor(DWELL_MS - 1)
  assert.equal(await canvas.count(CHIP), 0)
  assert.equal(await canvas.count('[data-merge-target]'), 0)

  const card = await canvas.box('[data-oa-card="B"]')
  await canvas.page.evaluate(() => {
    const animate = Element.prototype.animate
    Element.prototype.animate = function (...input) {
      const animation = animate.apply(this, input)
      if (this.matches('.mergeChip')) animation.pause()
      return animation
    }
  })
  await canvas.page.clock.runFor(1)
  assert.equal(await canvas.count('[data-oa-card="A"][data-merge-target]'), 1)
  assert.deepEqual(await canvas.box(CHIP), card)
  await canvas.page.evaluate(() => { for (const item of document.querySelector('.stage > .mergeChip')!.getAnimations()) item.finish() })
  assert.deepEqual(await canvas.box(CHIP), { x: over.x - 28, y: over.y - 18, width: 196, height: 36 })
})

test('a tab dragged straight into the header beside its own waits as long as a card does', async (t) => {
  const canvas = await open(t, { hasManualClock: true })
  await canvas.page.evaluate(() => {
    window.scene.sync({ cards: window.scene.saved.cards.map(card => card.id === 'B' ? { ...card, x: 560, y: 80 } : card) })
  })
  const over = await canvas.headAt('B')
  await canvas.page.mouse.move((await canvas.tabAt('a2')).x, over.y)
  await canvas.page.mouse.down()
  await canvas.page.mouse.move(over.x, over.y, { steps: 2 })
  assert.equal(await canvas.count('.card'), 3)
  await canvas.page.clock.runFor(DWELL_MS - 1)
  assert.equal(await canvas.count(CHIP), 0)
  await canvas.page.clock.runFor(1)
  assert.equal(await canvas.count(CHIP), 1)
  await canvas.page.mouse.up()
  assert.deepEqual(places(await canvas.saved()).map(card => card.tabs), [['a1'], ['b1', 'a2']])
})

test('a card that only passes a header does not shrink', async (t) => {
  const canvas = await open(t, { hasManualClock: true })
  await canvas.drag(await canvas.headAt('B'), await canvas.headAt('A'))
  await canvas.page.clock.runFor(DWELL_MS - 1)
  await canvas.page.mouse.move(EMPTY_PLACE.x, EMPTY_PLACE.y)
  await canvas.page.clock.runFor(DWELL_MS)
  assert.equal(await canvas.count(CHIP), 0)
  await canvas.page.mouse.up()
  assert.equal((await canvas.saved()).cards.length, 2)
})

test('a card let go before the hold only moves, and after it merges with its content', async (t) => {
  const canvas = await open(t, { hasManualClock: true })
  await fill(canvas, 'b1')
  await canvas.drag(await canvas.headAt('B'), await canvas.headAt('A'))
  await canvas.page.mouse.up()
  assert.equal((await canvas.saved()).cards.length, 2)
  await canvas.drag(await canvas.headAt('B'), EMPTY_PLACE, await canvas.headAt('A'))
  await canvas.page.clock.runFor(DWELL_MS)
  await canvas.page.mouse.up()
  assert.deepEqual(places(await canvas.saved()).map(card => card.tabs), [['a1', 'a2', 'b1']])
  assert.deepEqual(await read(canvas, 'b1'), filled)
})

test('a chip becomes its card again when it leaves the header', async (t) => {
  const canvas = await open(t, { hasManualClock: true })
  await canvas.drag(await canvas.headAt('B'), await canvas.headAt('A'))
  await canvas.page.clock.runFor(DWELL_MS)
  assert.equal(await canvas.count(CHIP), 1)
  await canvas.page.mouse.move(EMPTY_PLACE.x, EMPTY_PLACE.y)
  assert.equal(await canvas.count(CHIP), 0)
  assert.equal(await canvas.count('[data-merge-target],[data-merge-source]'), 0)
})

test('a moved card starts and ends its drag once, and a click does neither', async (t) => {
  const canvas = await open(t)
  const from = await canvas.headAt('B')
  await canvas.drag(from, shift(from, 2, 0))
  await canvas.page.mouse.up()
  assert.deepEqual(await canvas.notices(), [])
  await canvas.drag(from, shift(from, 60, 0), shift(from, 90, 20))
  assert.deepEqual(await canvas.notices(), ['start b1 420'])
  await canvas.page.mouse.up()
  assert.deepEqual(await canvas.notices(), ['end b1 420'])
})

async function tearOff(canvas: Canvas) {
  const from = await canvas.tabAt('a1')
  await canvas.drag(from, shift(from, 60, 200))
  assert.deepEqual(await canvas.notices(), ['start a1 480'])
}

test('the drag of a tab ends at the release once its card has opened', async (t) => {
  const canvas = await open(t)
  await tearOff(canvas)
  await canvas.animation('a1', 'finish')
  assert.deepEqual(await canvas.notices(), [])
  await canvas.page.mouse.up()
  assert.deepEqual(await canvas.notices(), ['end a1 480'])
})

for (const action of ['finish', 'cancel'] as const) {
  test(`the drag of a tab let go while its card opens ends once, on ${action}, at the final size`, async (t) => {
    const canvas = await open(t)
    // Every opening waits at its first frame, however slow this computer is.
    await canvas.page.evaluate(() => {
      const animate = Element.prototype.animate
      Element.prototype.animate = function (...input) {
        const animation = animate.apply(this, input)
        if (this.matches('.card')) animation.playbackRate = 0.001
        return animation
      }
    })
    await tearOff(canvas)
    await canvas.page.mouse.up()
    assert.deepEqual(await canvas.notices(), [])
    assert.equal(await canvas.animation('a1', action), 1)
    assert.deepEqual(await canvas.notices(), ['end a1 480'])
  })
}

test('a drag ends once on Escape, on a lost window and on a merge', async (t) => {
  const canvas = await open(t)
  await tearOff(canvas)
  await canvas.page.keyboard.press('Escape')
  await canvas.page.mouse.up()
  assert.deepEqual(await canvas.notices(), ['end a1 480'])

  await tearOff(canvas)
  await canvas.page.evaluate(() => { window.dispatchEvent(new Event('blur')) })
  await canvas.page.mouse.up()
  assert.deepEqual(await canvas.notices(), ['end a1 480'])

  await tearOff(canvas)
  const over = await canvas.headAt('B')
  await canvas.page.mouse.move(over.x, over.y, { steps: 4 })
  await canvas.page.locator(CHIP).waitFor()
  await canvas.page.mouse.up()
  assert.deepEqual(await canvas.notices(), ['end a1 420'])
  assert.deepEqual(canvas.errors, [])
})
