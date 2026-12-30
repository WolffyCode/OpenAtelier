import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { testPage } from '@openatelier/frontend-browser-test'

const load = testPage('https://primitives.test/', { entry: 'tests/primitives-page.tsx' })
async function open(t: TestContext) {
  const { page, errors } = await load()
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors, [])
  })
  const menu = page.locator('[data-oa-menu]')
  const tooltip = page.locator('[role=tooltip]')
  return {
    page, menu, tooltip,
    button: (name: string) => page.getByRole('button', { name, exact: true }),
    focused: () => page.evaluate(() => document.activeElement!.ariaLabel ?? document.activeElement!.firstChild?.textContent),
    picked: () => page.evaluate(() => window.primitives.picked.splice(0)),
    async press(...keys: string[]) { for (const key of keys) await page.keyboard.press(key) },
    /** What is shown once React has drawn what it knows by now, without any time passing for the page. */
    async shown() {
      await page.evaluate(() => new Promise((resolve) => {
        const { port1, port2 } = new MessageChannel()
        port1.onmessage = resolve
        port2.postMessage(0)
      }))
      return tooltip.allTextContents()
    },
  }
}

test('the keyboard walks every row, a disabled one says why and does nothing, and the ends meet', async (t) => {
  const { menu, button, focused, picked, press } = await open(t)
  await button('自己走进去').click()
  assert.equal(await focused(), '自己走进去')
  const seen: unknown[] = []
  for (const key of ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'Home', 'End']) {
    await press(key)
    seen.push(await focused())
  }
  assert.deepEqual(seen, ['新版', '旧版', '首版', '新版', '首版', '新版', '首版'])
  await press('ArrowUp')
  const disabled = menu.getByRole('menuitemradio', { name: '旧版' })
  assert.deepEqual([await disabled.getAttribute('aria-disabled'), await disabled.innerText()], ['true', '旧版\n太旧了'])
  await press('Enter')
  assert.equal(await menu.count(), 1)
  assert.deepEqual(await picked(), ['around'])
  await press('Tab')
  assert.deepEqual([await menu.count(), await focused(), await picked()], [0, '自己走进去', []])
})

test('Enter and Tab take a row, Escape and Shift+Tab take none, and the focus returns to the button each time', async (t) => {
  const { menu, button, focused, picked, press } = await open(t)
  for (const [key, taken] of [['Enter', ['new']], ['Tab', ['new']], ['Escape', []], ['Shift+Tab', []]] as const) {
    await button('直接进去').click()
    assert.equal(await focused(), '新版')
    await press(key)
    assert.deepEqual([await menu.count(), await focused(), await picked()], [0, '直接进去', ['around', ...taken]], key)
  }
})

test('a pointer takes a row without pressing what is around the button, and a press elsewhere only closes', async (t) => {
  const { page, menu, button, focused, picked } = await open(t)
  await button('直接进去').click()
  await menu.getByRole('menuitemradio', { name: '首版' }).click()
  assert.deepEqual([await menu.count(), await focused(), await picked()], [0, '直接进去', ['around', 'first']])
  await button('直接进去').click()
  await page.getByLabel('别处').click()
  assert.deepEqual([await menu.count(), await focused(), await picked()], [0, '别处', ['around']])
  await button('直接进去').click()
  await page.evaluate(() => { window.primitives.setInert(true) })
  await menu.waitFor({ state: 'detached' })
})

test('the menu of a right click opens at the pointer and gives the focus back', async (t) => {
  const { page, menu, button, focused, picked, press } = await open(t)
  await button('右键').focus()
  const target = (await button('右键').boundingBox())!
  for (const [key, taken] of [['Escape', []], ['Enter', ['restore']]] as const) {
    await page.mouse.click(target.x + 10, target.y + 10, { button: 'right' })
    await menu.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)))
    const at = (await menu.boundingBox())!
    assert.deepEqual([at.x, at.y], [target.x + 10, target.y + 14])
    await press(key)
    assert.deepEqual([await menu.count(), await focused(), await picked()], [0, '右键', taken])
  }
})

test('a menu without room below opens above its button and stays in the window', async (t) => {
  const { page, menu, button } = await open(t)
  await button('底下').click()
  const [at, anchor] = [(await menu.boundingBox())!, (await button('底下').boundingBox())!]
  assert.equal(at.y + at.height, anchor.y - 4)
  assert.equal(at.x + at.width, page.viewportSize()!.width - 12)
})

test('a tooltip waits for the pointer to rest, follows it to the next one at once, and leaves with a press', async (t) => {
  const { page, button, tooltip, shown } = await open(t)
  await page.clock.install({ time: 0 })
  await page.clock.pauseAt(1000)
  await button('中间').hover()
  await page.clock.runFor(450)
  assert.deepEqual(await shown(), [])
  await page.clock.runFor(60)
  assert.deepEqual(await shown(), ['设置⌘,'])
  assert.equal(await tooltip.getAttribute('aria-label'), '设置 ⌘ ,')
  await button('挨着').hover()
  assert.deepEqual(await shown(), ['旁边'])
  await page.mouse.down()
  assert.deepEqual(await shown(), [])
  await page.mouse.up()
  await page.clock.runFor(1000)
  assert.deepEqual(await shown(), [])
})

test('a tooltip shows at once for the keyboard and moves on with it', async (t) => {
  const { button, press, shown } = await open(t)
  await button('右键').focus()
  await press('Tab')
  assert.deepEqual(await shown(), ['设置⌘,'])
  await press('Tab')
  assert.deepEqual(await shown(), ['旁边'])
  await press('Tab')
  assert.deepEqual(await shown(), [])
})

test('a tooltip keeps to its side where it fits and takes the opposite one where it does not', async (t) => {
  const { button, tooltip, page } = await open(t)
  async function boxes(name: string) {
    await button(name).hover()
    await tooltip.waitFor()
    const pair = [(await tooltip.boundingBox())!, (await button(name).boundingBox())!] as const
    await page.mouse.move(640, 5)
    await tooltip.waitFor({ state: 'detached' })
    return pair
  }
  const [beside, middle] = await boxes('中间')
  assert.equal(beside.x, middle.x + middle.width + 6)
  const [left, edge] = await boxes('右边')
  assert.equal(left.x + left.width, edge.x - 6)
  const [above, bottom] = await boxes('下面')
  assert.equal(above.y + above.height, bottom.y - 6)
})
