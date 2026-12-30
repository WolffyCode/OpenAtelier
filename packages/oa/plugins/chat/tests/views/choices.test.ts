import assert from 'node:assert/strict'
import test from 'node:test'
import { testPage } from '@openatelier/frontend-browser-test'
import type * as Choices from './choices.browser.ts'

declare global {
  interface Window {
    controlsDemo: typeof Choices
    controls: Awaited<ReturnType<typeof Choices.mount>>
  }
}
const open = testPage('https://choices.test/', { entry: 'tests/views/choices.browser.ts', globalName: 'controlsDemo' })
async function mounted(width = 440) {
  const { page, errors } = await open()
  page.setDefaultTimeout(3000)
  await page.evaluate(async (width) => { window.controls = await window.controlsDemo.mount(width) }, width)
  return { page, async close() {
    await page.evaluate(() => window.controls.dispose())
    await page.close()
    assert.deepEqual(errors, [])
  } }
}

for (const width of [260, 440, 820]) {
  test('browse without writing, search by alias and commit model and thinking at width ' + width, async (t) => {
    const { page, close } = await mounted(width)
    t.after(close)
    await page.locator('.segment').click()
    assert.equal(await page.locator('.choice-column').count(), 4)
    const menu = page.locator('.models')
    assert.equal(await menu.evaluate(node => node.scrollWidth > node.clientWidth), width !== 820)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Escape')
    assert.equal(await menu.isVisible(), false)
    assert.deepEqual(await page.evaluate(() => window.controls.edits()), [])
    await page.locator('.segment').click()
    const search = page.getByPlaceholder('搜模型')
    await search.fill('alias-7')
    await search.press('Enter')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    const state = await page.evaluate(() => window.controls.state())
    assert.equal(state.selection?.model, 'model-7')
    assert.equal(state.selection?.thinkingOptionId, 'high')
    assert.equal(await menu.isVisible(), true)
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('.segment').evaluate(node => node.matches(':focus')), true)
  })
}

test('managed directories and latest query win; a suggestion alone does not save a choice', async (t) => {
  const { page, close } = await mounted()
  t.after(close)
  await page.locator('.location').click()
  const input = page.getByPlaceholder('搜索目录')
  await input.fill('old')
  await page.waitForFunction(() => window.controls.queries().includes('old'))
  await input.fill('current')
  await page.getByText('current', { exact: true }).waitFor()
  await page.evaluate(() => window.controls.resolve())
  assert.equal(await page.getByText('old', { exact: true }).count(), 0)
  assert.deepEqual(await page.evaluate(() => window.controls.edits()), [])
  await page.getByText('current', { exact: true }).click()
  assert.deepEqual(await page.evaluate(() => window.controls.edits()), [{ directory: '/project/current' }])
  await page.locator('.location').click()
  await page.getByText('只聊天 · 不放项目', { exact: true }).click()
  assert.deepEqual(await page.evaluate(() => window.controls.state().source), { kind: 'managed_directory' })
})

test('in a low card a chat without a project can be picked without scrolling, beside a thin scrollbar', async (t) => {
  const { page, close } = await mounted()
  t.after(close)
  await page.evaluate(() => { document.querySelector('div')!.style.height = '230px' })
  await page.locator('.location').click()
  await page.getByPlaceholder('搜索目录').fill('many')
  await page.getByText('many-19', { exact: true }).waitFor()
  const menu = page.locator('.folders')
  const read = () => menu.evaluate((node) => {
    const button = [...node.querySelectorAll('button')].at(-1)!
    const { left, top, width, height } = button.getBoundingClientRect()
    const reached = (node.getRootNode() as ShadowRoot).elementFromPoint(left + width / 2, top + height / 2)
    return { text: button.textContent, isReached: button.contains(reached), scrolls: node.scrollHeight > node.clientHeight,
      scrollbar: getComputedStyle(node, '::-webkit-scrollbar').width }
  })
  assert.deepEqual(await read(), { text: '只聊天 · 不放项目', isReached: true, scrolls: true, scrollbar: '6px' })
  await menu.evaluate((node) => { node.scrollTop = node.scrollHeight })
  assert.equal((await read()).isReached, true)
  await page.getByText('只聊天 · 不放项目', { exact: true }).click()
  assert.deepEqual(await page.evaluate(() => window.controls.state().source), { kind: 'managed_directory' })
})

test('Claude plan is first, empty model catalog omits model, disabled accounts stay hidden', async (t) => {
  const { page, close } = await mounted()
  t.after(close)
  await page.locator('.segment').click()
  assert.equal(await page.getByText('已停用').count(), 0)
  await page.getByRole('button', { name: 'Claude', exact: true }).click()
  await page.getByText('CLI 默认的', { exact: true }).click()
  await page.keyboard.press('Escape')
  await page.locator('.mode').click()
  assert.equal(await page.locator('.permissions button').first().getAttribute('aria-label'), '计划模式')
  await page.getByRole('button', { name: '计划模式', exact: true }).click()
  assert.deepEqual(await page.evaluate(() => window.controls.state().selection), { provider: 'claude', modeId: 'plan' })
})

test('unknown plan state presents the cause and no switch, while false presents an unchecked switch', async (t) => {
  const { page, close } = await mounted()
  t.after(close)
  const menu = page.getByRole('button', { name: '附件', exact: true })
  await page.evaluate(() => window.controls.plan(true))
  await menu.click()
  await page.getByText('没读出来').waitFor()
  assert.equal(await page.getByRole('switch').count(), 0)
  assert.match(await page.locator('.plan-choice').innerText(), /读取设置超时/)
  await menu.click()
  await page.evaluate(() => window.controls.plan(false))
  await menu.click()
  const toggle = page.getByRole('switch')
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  await toggle.click()
  assert.equal(await toggle.getAttribute('aria-checked'), 'true')
})

test('same family accounts share one CLI, show the reason for an unsafe account and submit the exact provider id', async (t) => {
  const { page, close } = await mounted(820)
  t.after(close)
  await page.locator('.segment').click()
  assert.equal(await page.locator('.choice-column').first().locator('button').count(), 2)
  const blocked = page.getByRole('button', { name: '不可用账号' })
  assert.equal(await blocked.isDisabled(), true)
  assert.match(await blocked.innerText(), /这家的选项里带着密钥，请挪到环境变量/)
  assert.equal(await page.getByText('已停用').count(), 0)
  await page.getByRole('button', { name: '自定义账号' }).click()
  assert.equal(await page.evaluate(() => window.controls.state().selection?.provider), 'codex')
  await page.getByText('CLI 默认的', { exact: true }).click()
  assert.deepEqual(await page.evaluate(() => window.controls.state().selection), { provider: 'another' })
})

test('切换计划模式时加号菜单保持打开，键盘焦点留在开关', async (t) => {
  const { page, close } = await mounted()
  t.after(close)
  const menu = page.getByRole('button', { name: '附件', exact: true })
  await menu.click()
  const toggle = page.getByRole('switch')
  await toggle.click()
  assert.equal(await menu.getAttribute('aria-expanded'), 'true')
  assert.equal(await toggle.evaluate(el => el.matches(':focus')), true)
  assert.equal(await toggle.getAttribute('aria-checked'), 'true')
  await page.keyboard.press('Space')
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  await page.keyboard.press('Escape')
  assert.equal(await menu.getAttribute('aria-expanded'), 'false')
  assert.equal(await menu.evaluate(el => el.matches(':focus')), true)
})
