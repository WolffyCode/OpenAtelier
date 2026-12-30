import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { BAR_EDGES, DEFAULT_BAR_LAYOUT, EMPTY_ROW, type BarEdge } from '../../src/bar-layout.ts'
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

test('four empty bars leave the corners to just one dashed frame, including during a preview', async (t) => {
  const { page, middle, box } = await open(t)
  // Apply an empty arrangement between the press and the lift so even the source bar has no buttons.
  await page.mouse.move(...await middle(at(BELL)))
  await page.mouse.down()
  await page.evaluate((empty) => {
    window.shell.bars({ top: empty, bottom: empty, left: empty, right: empty })
    window.dispatchEvent(new Event('resize'))
  }, EMPTY_ROW)
  for (const [x, y] of [[600, 400], [16, 75], [16, 710], [1260, 710], [400, 782], [1000, 20]] as const) {
    await page.mouse.move(x, y)
    assert.equal(await page.locator('.oa-bar-dropFrame > span').count(), 4)
    const frames = await Promise.all(BAR_EDGES.map(edge => box(`[data-oa-drop-frame="${edge}"] > span`)))
    for (const [i, a] of frames.entries()) {
      for (const b of frames.slice(i + 1)) {
        assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y,
          `overlapping frames at ${x},${y}: ${JSON.stringify({ a, b })}`)
      }
    }
  }
  await page.keyboard.press('Escape')
  await page.mouse.up()
})

test('the dashed frame encloses the entire slot at both ends of every empty bar', async (t) => {
  const { page, carry, lift, box } = await open(t)
  async function check(edge: BarEdge, end: [number, number]) {
    const frame = `.oa-bar-dropFrame[data-oa-drop-frame="${edge}"][data-on]`
    for (const point of [OVER[edge], end]) {
      await page.mouse.move(...point)
      const outer = await box(frame + ' > span')
      const slot = await box(frame + ' .oa-bar-slot')
      assert.ok(outer.x < slot.x && outer.y < slot.y &&
        outer.x + outer.width > slot.x + slot.width && outer.y + outer.height > slot.y + slot.height,
      `${edge} at ${point}: ${JSON.stringify({ outer, slot })}`)
    }
  }
  await lift(CANVAS, OVER.left)
  await check('left', [20, 700])
  await page.mouse.up()
  for (const id of [SETTINGS, BELL, ZOOM]) await carry(id, OVER.left)
  await lift(CANVAS, OVER.right)
  await check('right', [1262, 700])
  await check('top', [1000, 20])
  await check('bottom', [1000, 782])
  await page.mouse.up()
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

test('resize does not rebuild a populated bar during its drag', async (t) => {
  const { page, lift, slots, drawn } = await open(t)
  await lift(BELL, OVER.bottom)
  await page.evaluate(() => { window.dispatchEvent(new Event('resize')) })
  assert.equal(await slots(), 1)
  await page.mouse.up()
  assert.deepEqual(await drawn('bottom'), [BELL, ZOOM])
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
  await page.locator(`[data-oa-bar-editor] section [data-button="${MINIMAP}"]`).click()
  await page.locator('[data-oa-bar-editor] [data-bar="bottom"] [data-segment="end"] [data-target]').click()
  await page.keyboard.press('Escape')
  await page.locator(at(MINIMAP)).waitFor()
  assert.equal(await pan(), 1)
})

test('switching canvas cancels the drag before release and changes neither arrangement', async (t) => {
  const { page, lift, slots, drawn } = await open(t)
  await page.locator(at(CANVAS)).click({ button: 'right' })
  await page.getByText('从栏里拿掉').click()
  await page.keyboard.press('Meta+Shift+KeyE')
  const before = await page.evaluate(() => window.shell.layout.boards)
  await lift(CANVAS, OVER.bottom)
  await page.keyboard.press('Meta+Shift+KeyJ')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  assert.equal(await slots(), 0)
  assert.equal(await page.locator('.oa-bar-lifted').count(), 0)
  await page.mouse.move(...OVER.left)
  await page.mouse.up()
  assert.deepEqual(await drawn('top'), [])
  assert.deepEqual(await page.evaluate(() => window.shell.layout.boards), before)
})

test('the visible neighbours locate the drop in the complete order, including folded buttons', async (t) => {
  const { page, carry, lift, drawn, box } = await open(t)
  await carry(SETTINGS, [90, 20])
  await carry(BELL, [120, 20])
  await carry(ZOOM, [151, 20])
  assert.deepEqual(await drawn('top'), [SETTINGS, BELL, ZOOM, CANVAS])
  await page.setViewportSize({ width: 265, height: 800 })
  await page.locator('.oa-bar-overflow').waitFor()
  assert.deepEqual(await drawn('top'), [ZOOM, CANVAS])
  for (const x of [116, 90]) {
    await lift(CANVAS, [x, 20])
    const slot = await box('.oa-bar-slot')
    await page.mouse.up()
    assert.deepEqual(await box(at(CANVAS)), slot)
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.locator(at(SETTINGS)).waitFor()
  assert.deepEqual(await drawn('top'), [SETTINGS, BELL, CANVAS, ZOOM])
})

test('the side slot reserves exactly the bottom bar that will remain after release', async (t) => {
  const { page, lift, box } = await open(t)
  for (const [id, x] of [[BELL, 15], [ZOOM, 1265]] as const) {
    await lift(id, [x, 710])
    const slot = await box('.oa-bar-slot')
    await page.mouse.up()
    assert.deepEqual(await box(at(id)), slot)
  }
})

test('Escape cancels the drag but the release over its source still cannot click it', async (t) => {
  const { page, lift, middle } = await open(t)
  const [x, y] = await middle(at(CANVAS))
  await lift(CANVAS, [x + 10, y])
  await page.keyboard.press('Escape')
  await page.waitForTimeout(100)
  await page.mouse.up()
  assert.equal(await page.locator('.oa-cv-menu').count(), 0)
  await page.locator(at(CANVAS)).click()
  assert.equal(await page.locator('.oa-cv-menu').count(), 1)
})

test('the open canvas list follows its button when the window shrinks', async (t) => {
  const { page, carry, box } = await open(t)
  await carry(CANVAS, [1050, 780])
  await page.locator(at(CANVAS)).click()
  const list = await page.locator('.oa-cv-menu').elementHandle()
  await page.setViewportSize({ width: 840, height: 550 })
  await page.waitForFunction(() => document.querySelector('[data-bar="bottom"]')!.getBoundingClientRect().bottom === 550)
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())))
  const button = await box(at(CANVAS))
  const menu = (await list.boundingBox())!
  assert.equal(menu.x + menu.width, button.x + button.width)
  assert.equal(menu.y + menu.height, button.y - 6)
})

test('the empty top bar shows its own drop frame clear of the window controls', async (t) => {
  const { page, carry, lift, box } = await open(t)
  await carry(CANVAS, OVER.left)
  await lift(BELL, [600, 400])
  const frame = '.oa-bar-dropFrame[data-oa-drop-frame="top"]'
  assert.deepEqual(await page.locator(frame).allTextContents(), ['放到顶栏'])
  assert.ok((await box(frame)).x >= 84)
  await page.mouse.move(...OVER.top)
  const slot = await box(frame + '[data-on] .oa-bar-slot')
  await page.mouse.up()
  assert.deepEqual(await box(at(BELL)), slot)
})

test('switching away immediately removes the previous canvas minimap', async (t) => {
  const { page } = await open(t)
  await page.keyboard.press('Meta+Shift+KeyE')
  await page.locator(at(SETTINGS)).click({ button: 'right' })
  await page.getByText('画布设计…').click()
  await page.locator('[data-oa-bar-editor] section [data-button="oa:canvas.minimap"]').click()
  await page.locator('[data-oa-bar-editor] [data-bar="left"] [data-segment="start"] [data-target]').click()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Meta+Shift+ArrowRight')
  const minimap = page.locator('[data-oa-minimap]')
  await minimap.waitFor()
  await page.keyboard.press('Meta+Shift+KeyJ')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  assert.equal(await minimap.count(), 0)
})

test('at corners the nearer edge wins, ties keep the edge and the lifted icon stays inside', async (t) => {
  const { page, lift, box } = await open(t)
  await lift(BELL, OVER.top)
  for (const [x, y, edge] of [
    [1, 1, 'top'], [1, 25, 'left'], [20, 19, 'left'], [25, 1, 'top'], [1279, 1, 'top'],
    [1279, 34, 'right'], [1260, 781, 'right'], [1250, 799, 'bottom'], [1, 799, 'bottom'], [1, 766, 'left'],
  ] as const) {
    await page.mouse.move(x, y)
    const held = await box('.oa-bar-lifted')
    assert.ok(held.x >= 0 && held.x + held.width <= 1280 && held.y >= 0 && held.y + held.height <= 800)
    assert.equal(await page.locator('.oa-bar-lifted').getAttribute('data-over'), edge)
  }
  await page.mouse.up()
})

for (const source of ['bar', 'editor']) {
  test(`the ${source} targets the next visible button without displacing disabled plugins`, async (t) => {
    const { page, lift, box, drawn } = await open(t)
    const hidden = 'oa:user.notes.disabled'
    const between = 'oa:user.notes.other'
    const right = { start: [hidden, SETTINGS, between, BELL], end: [] }
    await page.evaluate((bars) => {
      window.shell.bars(bars)
      window.dispatchEvent(new Event('resize'))
    }, { ...DEFAULT_BAR_LAYOUT, right })
    assert.deepEqual(await drawn('right'), [SETTINGS, BELL])
    if (source === 'bar') {
      const bell = await box(at(BELL))
      await lift(ZOOM, [bell.x + 10, bell.y + 4])
      const slot = await box('.oa-bar-slot')
      assert.equal(slot.y, bell.y)
      await page.mouse.up()
      assert.deepEqual(await box(at(ZOOM)), slot)
    } else {
      await page.locator(at(SETTINGS)).click({ button: 'right' })
      await page.getByText('画布设计…').click()
      await page.locator(`[data-oa-bar-editor] section [data-button="${ZOOM}"]`).click()
      await page.locator(`[data-oa-bar-editor] [data-segment] [data-button="${BELL}"]`).click({ position: { x: 8, y: 3 } })
      await page.keyboard.press('Escape')
    }
    assert.deepEqual(await drawn('right'), [SETTINGS, ZOOM, BELL])
    assert.deepEqual(await page.evaluate(() => window.shell.layout.boards[0]!.bars!.right.start),
      [hidden, SETTINGS, between, ZOOM, BELL])
  })
}

test('the open canvas settings change the arrangement of that moment, not the one they were opened with', async (t) => {
  const { page } = await open(t)
  const layout = () => page.evaluate(() => window.shell.layout)
  const arrive = (edge: BarEdge) => page.evaluate(bars => window.shell.bars(bars),
    { ...DEFAULT_BAR_LAYOUT, right: EMPTY_ROW, [edge]: { start: [SETTINGS, BELL], end: [] } })
  await arrive('right')
  await page.locator(at(SETTINGS)).click({ button: 'right' })
  await page.getByText('画布设计…').click()
  // Another window moves these two while the settings are open here.
  await arrive('left')
  await page.locator(`[data-oa-bar-editor] section [data-button="${ZOOM}"]`).click()
  await page.locator('[data-oa-bar-editor] [data-bar="bottom"] [data-segment="end"] [data-target]').click()
  const { left, right, bottom } = (await layout()).boards[0]!.bars!
  assert.deepEqual([left.start, right.start, bottom.end], [[SETTINGS, BELL], [], [ZOOM]])
  await arrive('right')
  await page.getByText('设成默认').click()
  assert.deepEqual((await layout()).defaultBars!.right.start, [SETTINGS, BELL])
})

test('dragging outside each window edge clears the slot; only returning inside can place a button', async (t) => {
  const { page, slots, lift } = await open(t)
  const original = await page.evaluate(() => window.shell.layout.boards)
  for (const [edge, x, y] of [
    ['top', 400, -1], ['right', 1280, 160], ['bottom', 400, 800], ['left', -1, 160],
  ] as const) {
    await lift(BELL, OVER[edge])
    assert.equal(await slots(), 1, edge)
    await page.mouse.move(x, y)
    assert.equal(await slots(), 0, edge)
    assert.equal(await page.locator('.oa-bar-dropFrame[data-on]').count(), 0, edge)
    await page.mouse.move(...OVER[edge])
    assert.equal(await slots(), 1, edge)
    await page.mouse.move(x, y)
    await page.mouse.up()
    assert.deepEqual(await page.evaluate(() => window.shell.layout.boards), original, edge)
  }
})

for (const folded of [true, false]) {
  test(`a short window previews the drop on ${folded ? 'More' : 'the button that stays visible'}`, async (t) => {
    const { page, carry, lift, box } = await open(t)
    if (folded) {
      await carry(SETTINGS, OVER.top)
      await carry(ZOOM, OVER.right)
    }
    await page.setViewportSize({ width: 1280, height: 176 })
    // Resize rebuilds the bars before the next paint. Measure the new button, not the outgoing one.
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())))
    await lift(folded ? SETTINGS : ZOOM, OVER.right)
    const slot = await box('.oa-bar-slot')
    await page.mouse.up()
    assert.deepEqual(await box(folded ? '.oa-bar-overflow' : at(ZOOM)), slot)
    if (folded) {
      await page.locator('.oa-bar-overflow').click()
      assert.ok(await page.getByText('设置', { exact: true }).isVisible())
    }
  })
}
