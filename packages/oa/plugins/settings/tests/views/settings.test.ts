import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { testPage } from '@openatelier/frontend-browser-test'

const load = testPage('https://settings.test/')
type Page = Awaited<ReturnType<typeof load>>['page']

/** @param failures - What the page reports for an investigation while the user sees only the way out. */
async function open(t: TestContext, prepare?: (page: Page) => Promise<void>, failures: string[] = []) {
  const { page, errors } = await load()
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors.map(error => error.message), failures)
  })
  await prepare?.(page)
  await page.evaluate(async () => { window.settings.connect(); await window.settings.open() })
  const row = (name: string) => page.getByRole('treeitem', { name, exact: true })
  return {
    page, row, rescue: page.locator('[data-oa-rescue]'), content: page.locator('[data-oa-settings-page]'),
    rows: () => page.getByRole('treeitem').evaluateAll(nodes => nodes.map(node => node.ariaLabel)),
    log: () => page.evaluate(() => window.settings.state.log.splice(0)),
    title: () => page.locator('header:has(~ [data-oa-settings-page])').innerText(),
    selected: () => page.locator('[role=treeitem][aria-selected=true]').getAttribute('aria-label'),
    async quits() {
      const button = page.getByRole('button', { name: '退出…' })
      const before = await page.evaluate(() => window.settings.state.quits)
      await button.click()
      await page.waitForFunction(count => window.settings.state.quits === count + 1, before)
    },
  }
}

test('the first page opens, pages below one page share its view, and leaving takes it down', async (t) => {
  const { page, row, rows, log, title, selected, content } = await open(t)
  assert.deepEqual(await rows(), ['系统', '素页', '画廊', '第一间', '第二间', '关于'])
  assert.deepEqual([await selected(), await title(), await content.innerText()], ['素页', '素页', '一张白纸'])
  assert.deepEqual(await log(), ['mark'])
  await row('画廊').click()
  assert.deepEqual([await selected(), (await title()).split('\n')], ['第一间', ['系统', '画廊']])
  await row('第二间').click()
  assert.deepEqual(await log(), ['paper away', 'mount oa:gallery.page.first', 'show oa:gallery.page.second'])
  await page.evaluate(() => { window.settings.state.page!.show('oa:gallery.page.first') })
  assert.equal(await selected(), '第一间')
  assert.equal(await page.locator('[data-oa-settings-row] [data-bad]').innerText(), '3')
  await row('关于').click()
  assert.deepEqual(await log(), ['show oa:gallery.page.first', 'unmount'])
  await page.evaluate(() => { window.settings.close() })
  await page.locator('.oa-settings-layer[data-leaving]').waitFor()
  await page.locator('.oa-settings-layer').waitFor({ state: 'detached' })
  assert.deepEqual(await log(), ['unmark'])
  await page.evaluate(() => window.settings.open('oa:gallery.page.second'))
  assert.equal(await selected(), '第二间')
})

test('closing waits for the panel alone, however long something turns on a page, and nothing of it stays', async (t) => {
  const { page, log } = await open(t)
  await page.getByText('一张白纸').waitFor()
  await log()
  for (let round = 0; round < 3; round++) {
    await page.evaluate(() => { window.settings.close() })
    await page.locator('.oa-settings-layer').waitFor({ state: 'detached' })
    await page.waitForFunction(() => window.settings.state.log.length === 2)
    assert.deepEqual((await log()).sort(), ['paper away', 'unmark'])
    await page.evaluate(() => window.settings.open())
    await page.getByText('一张白纸').waitFor()
    assert.deepEqual(await log(), ['mark'])
    assert.equal(await page.getByRole('dialog', { name: '设置' }).count(), 1)
  }
})

test('a search finds a page by its name, a page below it or another word, and a row found that way lights up', async (t) => {
  const { page, rows, selected } = await open(t)
  const find = async (words: string) => {
    await page.getByRole('searchbox').fill(words)
    return rows()
  }
  assert.deepEqual(await find('退出'), ['系统', '关于'])
  assert.deepEqual(await find('开源'), ['系统', '关于', '用到的开源软件'])
  assert.deepEqual(await find('白纸'), ['系统', '素页'])
  assert.deepEqual(await find('第二'), ['系统', '画廊', '第二间'])
  assert.deepEqual(await find('画廊'), ['系统', '画廊'])
  assert.deepEqual(await find('没有'), [])
  await page.getByText('没找到“没有”').waitFor()
  await page.getByRole('button', { name: '清掉' }).click()
  assert.equal((await rows()).length, 6)
  await find('画')
  assert.deepEqual(await page.locator('[data-oa-settings-row] mark').allInnerTexts(), ['画'])
  await find('开源')
  await page.getByRole('searchbox').press('Enter')
  assert.equal(await page.locator('header:has(~ [data-oa-settings-page])').innerText(), '系统\n关于\n用到的开源软件')
  assert.deepEqual([await selected(), (await rows()).includes('用到的开源软件')], ['关于', false])
  await page.getByText('DeepSeek Harness', { exact: true }).waitFor()
  await page.getByRole('button', { name: '关于', exact: true }).click()
  await page.getByText('退出 OpenAtelier').waitFor()
  await find('白纸')
  await page.getByRole('treeitem', { name: '素页' }).click()
  await page.locator('[data-found]').getByText('一张白纸').waitFor()
})

test('a page of the user leaves with its plugin, and only the page that follows it is left', async (t) => {
  const { page, row, rows, content, selected } = await open(t)
  await page.evaluate(() => { window.settings.install('notes') })
  assert.deepEqual((await rows()).slice(-2), ['组件', '便签'])
  await row('便签').click()
  await content.getByText('便签的设置').waitFor()
  await page.evaluate(() => { window.settings.set('oa:user.notes', 'disabled') })
  await content.getByText('OpenAtelier', { exact: true }).waitFor()
  assert.equal(await content.locator('[data-oa-repair]').count(), 0)
  assert.deepEqual([await selected(), await rows()], ['关于', ['系统', '素页', '画廊', '第一间', '第二间', '关于']])
})

test('a page that cannot be drawn says so, leaves the others alone and can be tried again', async (t) => {
  const { page, row, content } = await open(t, page => page.evaluate(() => { window.settings.state.undrawable.add('oa:plain.page') }),
    ['oa:plain.page cannot be drawn', 'oa:plain.page cannot be drawn'])
  await content.getByText('这一页没打开').waitFor()
  await row('画廊').click()
  await content.getByText('oa:gallery.page.first').waitFor()
  await row('素页').click()
  await content.getByText('这一页没打开').waitFor()
  await page.evaluate(() => { window.settings.state.undrawable.clear() })
  await content.getByRole('button', { name: '再试一次' }).click()
  await content.getByText('一张白纸').waitFor()
})

test('a page whose code did not arrive offers to load everything anew, and says so when that cannot be done', async (t) => {
  const { page, content } = await open(t, page => page.evaluate(() => {
    Object.assign(window.settings.state, { isMissing: true, canReload: false })
  }))
  await content.getByText('这一页没打开').waitFor()
  const refresh = content.getByRole('button', { name: '刷新网页' })
  await refresh.click()
  await page.getByText('没有刷新：后台没连上，或有改动还没存上').waitFor()
  await page.evaluate(() => { window.settings.state.canReload = true })
  await refresh.click()
  await page.waitForFunction(() => window.settings.state.reloads === 1)
  await page.evaluate(() => { window.settings.state.isMissing = false })
  await content.getByRole('button', { name: '再试一次' }).click()
  await content.getByText('一张白纸').waitFor()
})

test('what is folded stays folded the next time, until its page is opened', async (t) => {
  const { page, row, rows } = await open(t)
  const all = await rows()
  await row('画廊').locator('svg').first().click()
  await row('系统').click()
  assert.deepEqual(await rows(), ['系统'])
  await page.evaluate(() => { window.settings.close() })
  await page.locator('.oa-settings-layer').waitFor({ state: 'detached' })
  await page.evaluate(() => window.settings.open('oa:plain.page'))
  assert.deepEqual(await rows(), ['系统', '素页', '画廊', '关于'])
  assert.deepEqual(await page.evaluate(() => window.settings.state.folded), ['oa:gallery.page'])
  await row('画廊').click()
  assert.deepEqual(await rows(), all)
  assert.deepEqual(await page.evaluate(() => window.settings.state.folded), [])
})

test('an official plugin that did not start is named on its own page and starts from there, even without the backend', async (t) => {
  const { page, row, rows, content, log } = await open(t,
    page => page.evaluate(() => { window.settings.state.broken.add('oa:gallery') }), ['oa:gallery cannot start'])
  const mark = page.locator('[data-oa-settings-row] [data-bad]')
  assert.deepEqual([(await rows()).length, await mark.count(), await log()], [6, 0, []])
  await page.evaluate(() => { window.settings.disconnect() })
  await row('画廊').click()
  await content.getByText('「画廊」没起来').waitFor()
  await page.evaluate(() => { window.settings.state.broken.clear() })
  await content.getByRole('button', { name: '再试一次' }).click()
  await content.getByText('oa:gallery.page.first').waitFor()
  assert.equal(await mark.innerText(), '3')
  assert.deepEqual((await log()).sort(), ['mark', 'mount oa:gallery.page.first', 'paper away'])
})

test('a plugin of the user that the backend stopped keeps its page and is started again from there', async (t) => {
  const { page, row, content, selected } = await open(t)
  await page.evaluate(() => { window.settings.install('notes') })
  await row('便签').click()
  await content.getByText('便签的设置').waitFor()
  await page.evaluate(() => { window.settings.set('oa:user.notes', 'stopped') })
  await content.getByText('「便签」没起来').waitFor()
  await content.getByRole('button', { name: '再试一次' }).click()
  await content.getByText('便签的设置').waitFor()
  assert.equal(await selected(), '便签')
})

test('without its panel the settings still quit and start every official plugin again', async (t) => {
  const failures = ['oa:settings cannot start', 'oa:gallery cannot start']
  const { page, rescue, rows, quits } = await open(t, page => page.evaluate(() => {
    for (const id of ['oa:settings', 'oa:gallery']) window.settings.state.broken.add(id)
  }), failures)
  await rescue.getByText('「设置」没起来').waitFor()
  await rescue.getByText('「画廊」没起来').waitFor()
  await quits()
  await page.evaluate(() => { window.settings.state.broken.clear() })
  await rescue.locator('[data-oa-repair="oa:gallery"] button').click()
  await rescue.getByText('「画廊」没起来').waitFor({ state: 'detached' })
  await rescue.locator('[data-oa-repair="oa:settings"] button').click()
  await rescue.waitFor({ state: 'detached' })
  assert.equal((await rows()).length, 6)
})

for (const [when, prepare, message, said] of [
  ['start', () => { window.settings.state.broken.add('oa:settings') }, 'oa:settings cannot start', '「设置」没起来'],
  ['be drawn', () => { window.settings.state.undrawable.add('oa:settings.view') }, 'oa:settings.view cannot be drawn', '「设置」没打开'],
] as const) {
  test(`a panel that cannot ${when} leaves a way to quit and to try it again`, async (t) => {
    const { page, rescue, rows, quits } = await open(t, page => page.evaluate(prepare), [message, message])
    await rescue.getByText(said).waitFor()
    await quits()
    await rescue.getByRole('button', { name: '再试一次' }).click()
    await rescue.getByText(said).waitFor()
    await page.evaluate(() => { window.settings.state.broken.clear(); window.settings.state.undrawable.clear() })
    await rescue.getByRole('button', { name: '再试一次' }).click()
    await rescue.waitFor({ state: 'detached' })
    assert.equal((await rows()).length, 6)
  })
}

test('a panel of the user keeps the way back to the official one and the way to quit', async (t) => {
  const { page, rows, quits } = await open(t)
  const strip = page.locator('.oa-settings-owner')
  assert.equal(await strip.isVisible(), false)
  await page.evaluate(() => { window.settings.install('panel') })
  await page.getByText('我画的设置').waitFor()
  await strip.getByText('这是「我的设置」提供的设置').waitFor()
  await quits()
  await strip.getByRole('button', { name: '改用官方设置' }).click()
  await strip.waitFor({ state: 'hidden' })
  assert.equal((await rows()).length, 6)
})

test('with the official panel failed, the strip starts it again and chooses it', async (t) => {
  const { page, rows } = await open(t, page => page.evaluate(() => { window.settings.state.broken.add('oa:settings') }),
    ['oa:settings cannot start'])
  await page.evaluate(() => { window.settings.install('panel'); window.settings.state.broken.clear() })
  const strip = page.locator('.oa-settings-owner')
  await strip.getByRole('button', { name: '改用官方设置' }).click()
  await strip.waitFor({ state: 'hidden' })
  assert.equal((await rows()).length, 6)
})

test('a management channel that did not survive says what to do, and quitting still works', async (t) => {
  const { page, row, content, quits } = await open(t, page => page.evaluate(() => { window.settings.state.isManaged = false }))
  const reopen = '后台重启过，要管理插件，请重新打开 OpenAtelier'
  await page.evaluate(() => { window.settings.install('notes'); window.settings.set('oa:user.notes', 'failed') })
  await row('便签').click()
  await content.getByText(reopen).waitFor()
  assert.equal(await content.getByRole('button', { name: '再试一次' }).isDisabled(), true)
  await page.evaluate(() => { window.settings.install('panel') })
  const strip = page.locator('.oa-settings-owner')
  await strip.getByText(reopen).waitFor()
  assert.equal(await strip.getByRole('button', { name: '改用官方设置' }).isDisabled(), true)
  await quits()
})
