import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { testPage } from '@openatelier/frontend-browser-test'
import type * as Fixture from './question.browser.ts'

/** Written out here, so that a changed protection fails. */
const settling = 500
const open = testPage('https://pointer.test/', { entry: 'tests/views/question.browser.ts', globalName: 'fixture' })
type Window = { fixture: typeof Fixture; queue: Awaited<ReturnType<typeof Fixture.queue>>; drawn: typeof requestAnimationFrame }

/** Timers wait for `pass`, so a busy machine cannot use up the protection. Frames are real, because layout waits for them. */
async function start(t: TestContext, count = 3, width = 820, height = 756) {
  const { page, errors } = await open(async (page) => {
    await page.addInitScript(() => { Object.assign(window, { drawn: requestAnimationFrame.bind(window) }) })
    await page.clock.install({ time: 0 })
    await page.clock.pauseAt(1000)
    await page.addInitScript(() => { window.requestAnimationFrame = (window as unknown as Window).drawn })
  })
  t.after(async () => { await page.close(); assert.deepEqual(errors, []) })
  page.setDefaultTimeout(2500)
  await page.evaluate(async ([n, width, height]) => {
    const w = window as unknown as Window
    w.queue = await w.fixture.queue(...Array.from({ length: n }, () => 'tool' as const))
    await w.queue.size(width, height)
  }, [count, width, height] as const)
  const cards = page.locator('.approval')
  const allow = (index: number) => cards.nth(index).locator('.allow')
  const pass = (ms: number) => page.clock.runFor(ms)
  /** Cards can still move in the frame after a change. */
  const settled = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await pass(settling)
  async function aim(index: number) {
    await settled()
    const box = await allow(index).boundingBox()
    assert.ok(box)
    return [box.x + box.width / 2, box.y + box.height / 2] as const
  }
  return {
    page, cards, allow, aim, pass,
    answered: () => page.evaluate(() => (window as unknown as Window).queue.answered()),
    remove: (id: string) => page.evaluate(id => (window as unknown as Window).queue.remove(id), id),
    arrive: () => page.evaluate(() => (window as unknown as Window).queue.ask('write')),
  }
}

test('默认小卡新来一张，点原处和新按钮都不能批到刚出现的请求', async (t) => {
  const { page, cards, aim, pass, arrive, answered } = await start(t, 1, 440, 322)
  const target = await aim(0)
  await page.mouse.move(...target)
  await arrive()
  assert.match(await cards.first().innerText(), /写入分类表/)
  await page.mouse.click(...target)
  const added = await aim(0)
  await page.mouse.click(...added)
  await pass(settling - 1)
  await page.mouse.click(...added)
  assert.deepEqual(await answered(), [])
  await pass(1)
  await page.mouse.click(...added)
  assert.deepEqual(await answered(), ['late'])
})

test('放大后别窗拒绝第三张，第二张原处不能批到第一张', async (t) => {
  const { page, aim, pass, remove, answered } = await start(t)
  const target = await aim(1)
  await remove('2')
  assert.deepEqual(await aim(0), target)
  await page.mouse.click(...target)
  await pass(settling - 1)
  await page.mouse.click(...target)
  assert.deepEqual(await answered(), [])
  await pass(1)
  await page.mouse.click(...target)
  assert.deepEqual(await answered(), ['0'])
})

test('自己先答第三张，立刻点第二张原处不能误批第一张', async (t) => {
  const { page, aim, pass, allow, answered } = await start(t)
  const target = await aim(1)
  await allow(2).click()
  assert.deepEqual(await aim(0), target)
  await page.mouse.click(...target)
  await pass(settling - 1)
  await page.mouse.click(...target)
  assert.deepEqual(await answered(), ['2'])
  await pass(1)
  await page.mouse.click(...target)
  assert.deepEqual(await answered(), ['2', '0'])
})

test('第三张回执晚到，保护从挪动算，原处再点不能误批第二张', async (t) => {
  const { page, aim, pass, answered } = await start(t)
  const target = await aim(2)
  await page.evaluate(() => (window as unknown as Window).queue.hold('2'))
  await page.mouse.click(...target)
  await pass(settling + 200)
  await page.evaluate(() => (window as unknown as Window).queue.finish('2'))
  assert.deepEqual(await aim(1), target)
  await page.mouse.click(...target)
  await pass(settling - 1)
  await page.mouse.click(...target)
  assert.deepEqual(await answered(), ['2'])
  await pass(1)
  await page.mouse.click(...target)
  assert.deepEqual(await answered(), ['2', '1'])
})

test('从上面加卡，下面原位的卡马上能点，新来的卡能用键盘答', async (t) => {
  const { page, aim, allow, arrive, answered } = await start(t, 2)
  const target = await aim(1)
  await arrive()
  assert.deepEqual(await aim(2), target)
  await page.mouse.click(...target)
  assert.deepEqual(await answered(), ['1'])
  await allow(0).focus()
  await page.keyboard.press('Enter')
  assert.deepEqual(await answered(), ['1', 'late'])
})

test('界面重建以后，几张请求的次序跟陆续到达时一样，新的在上', async (t) => {
  const { page, cards, arrive } = await start(t, 1)
  await arrive()
  const names = () => cards.locator('.approval-name').allInnerTexts()
  const arrived = await names()
  assert.equal(arrived.length, 2)
  await page.evaluate(async () => {
    document.body.replaceChildren()
    const w = window as unknown as Window
    w.queue = await w.fixture.queue('write', 'tool')
    await w.queue.size(820, 756)
  })
  assert.deepEqual(await names(), arrived)
  assert.notEqual(arrived[0], arrived[1])
})

test('小卡露出半张时，按钮在自身的标题下方，滚动后仍能答', async (t) => {
  const { cards, allow, answered } = await start(t, 3, 260, 142)
  const header = await cards.nth(1).locator('.strip').boundingBox()
  const button = await allow(1).boundingBox()
  assert.ok(header && button && button.y >= header.y + header.height)
  await allow(1).click()
  assert.deepEqual(await answered(), ['1'])
})
