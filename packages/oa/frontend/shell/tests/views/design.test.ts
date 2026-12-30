import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { openShell } from '../browser.ts'

async function open(t: TestContext) {
  const { page, errors } = await openShell()
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors, [])
  })
  await page.locator('[data-bar] [data-id="oa:app.settings"]').click({ button: 'right' })
  await page.getByText('画布设计…').click()
  await page.locator('[data-oa-bar-editor]').waitFor()
  const canvas = () => page.evaluate(() => window.shell.layout.boards[0]!)
  return {
    page, canvas,
    async pickMode(name: string) {
      await page.getByRole('button', { name: /^画布模式/ }).click()
      await page.getByRole('menuitemradio', { name }).click()
    },
    editor: page.locator('[data-oa-bar-editor]'),
    question: page.getByRole('alertdialog'),
  }
}

test('a mode picked with the pointer applies, and the settings stay open', async (t) => {
  const { page, canvas, pickMode } = await open(t)
  await pickMode('向右扩展')
  await page.getByRole('button', { name: '画布模式: 向右扩展' }).waitFor()
  await page.getByText('只往右长，上下到窗口为止').waitFor()
  assert.equal((await canvas()).canvas.mode, 'right')
  await pickMode('无限画布')
  await page.getByText('往哪都能长，能缩放').waitFor()
})

test('cards that would move are shown before they do, and Escape leaves everything as it was', async (t) => {
  const { page, canvas, pickMode, question } = await open(t)
  await page.evaluate(() => { window.shell.card({ x: -900, y: 40, w: 420, h: 300 }) })
  await pickMode('固定一屏')
  await question.getByRole('img', { name: '现在' }).waitFor()
  await question.getByText('1 张卡').waitFor()
  await page.keyboard.press('Escape')
  await question.waitFor({ state: 'detached' })
  const { canvas: before } = await canvas()
  assert.deepEqual([before.mode, before.cards[0]!.x], ['free', -900])
  await pickMode('固定一屏')
  await question.getByRole('button', { name: '换成固定一屏' }).click()
  await page.getByRole('button', { name: '画布模式: 固定一屏' }).waitFor()
  const { canvas: after } = await canvas()
  assert.ok(after.mode === 'fixed' && after.cards[0]!.x >= 0)
})

test('a question covers the picture of the bars', async (t) => {
  const { page, pickMode, question, editor } = await open(t)
  await page.setViewportSize({ width: 1100, height: 720 })
  await page.evaluate(() => { window.shell.card({ x: -900, y: 40, w: 420, h: 300 }) })
  await pickMode('固定一屏')
  await question.waitFor()
  const label = (await editor.locator('[data-bar="top"]').getByText('画布 1').boundingBox())!
  const box = (await question.boundingBox())!
  const [x, y] = [label.x + label.width / 2, label.y + label.height / 2]
  assert.ok(x > box.x && x < box.x + box.width && y > box.y && y < box.y + box.height, 'The question is not over the label')
  assert.equal(await question.evaluate((node, [x, y]) => node.contains(document.elementFromPoint(x, y)), [x, y] as const), true)
})

test('an icon is dragged onto a bar and off again, and Escape puts a lifted one back', async (t) => {
  const { page, canvas, editor } = await open(t)
  const middle = async (selector: string) => {
    const { x, y, width, height } = (await editor.locator(selector).boundingBox())!
    return [x + width / 2, y + height / 2] as const
  }
  const search = 'section [data-button="oa:app.search"]'
  const place = '[data-edge="left"][data-segment="start"]'
  async function lift(from: string, to: string) {
    await page.mouse.move(...await middle(from))
    await page.mouse.down()
    await page.mouse.move(...await middle(to), { steps: 5 })
  }
  await lift(search, place)
  assert.equal(await editor.locator(place).getAttribute('data-hot'), '')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  assert.equal((await canvas()).bars, undefined)
  await lift(search, place)
  await page.mouse.up()
  await editor.getByRole('button', { name: '搜索，已放在左栏靠上' }).waitFor()
  assert.deepEqual((await canvas()).bars!.left.start, ['oa:app.search'])
  await lift(place + ' [data-button="oa:app.search"]', search)
  await page.mouse.up()
  await editor.getByRole('button', { name: '搜索', exact: true }).waitFor()
  assert.equal((await canvas()).bars, undefined)
})

test('without plugins of the user the list leads to the market', async (t) => {
  const { page, editor } = await open(t)
  await editor.getByText('还没装用户插件').waitFor()
  await editor.getByRole('button', { name: '去插件市场' }).click()
  assert.equal(await page.evaluate(() => window.shell.shown), 'oa:manager.plugins.market')
})
