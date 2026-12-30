import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { testPage } from '@openatelier/frontend-browser-test'
import type * as Fixture from './thread-details.browser.ts'

declare global {
  interface Window {
    details: typeof Fixture
    currentRow: ReturnType<typeof Fixture.show>
    clipboardText: string
  }
}
const open = testPage('https://details.test/', { entry: 'tests/views/thread-details.browser.ts', globalName: 'details' })

async function setup(t: TestContext) {
  const { page, errors } = await open()
  t.after(async () => { await page.close(); assert.deepEqual(errors, []) })
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText: async (text: string) => { window.clipboardText = text },
    } })
  })
  return page
}

test('空思考只给标题，点击才建正文，出字保留选区、展开和按钮状态，复制取最新全文', async (t) => {
  const page = await setup(t)
  await page.evaluate(() => { window.currentRow = window.details.show({ type: 'reasoning', text: '' }, 260) })
  const toggle = page.locator('.detail-toggle')
  assert.equal(await toggle.textContent(), '思考')
  assert.ok(await toggle.isDisabled())
  const thought = '正在检查\n<iframe src="x"></iframe>'
  await page.evaluate(text => window.currentRow.update({ type: 'reasoning', text }), thought)
  assert.equal(await toggle.textContent(), '思考 · 正在检查')
  assert.equal(await page.locator('.detail-body').count(), 0)
  await toggle.click()
  const copy = page.locator('.detail-copy')
  await copy.click()
  assert.equal(await page.evaluate(() => window.clipboardText), thought)
  const full = thought + '\n核对完毕。'
  assert.equal(await page.evaluate((text) => {
    const row = window.currentRow
    const content = row.node.querySelector('.detail-thought')!.firstChild!
    const selection = getSelection()!
    selection.setBaseAndExtent(content, 2, content, 4)
    row.update({ type: 'reasoning', text })
    return selection.toString()
  }, full), '检查')
  assert.equal(await copy.getAttribute('title'), '已复制')
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
  assert.equal(await page.locator('iframe').count(), 0)
  await copy.click()
  assert.equal(await page.evaluate(() => window.clipboardText), full)
  await toggle.click()
  assert.equal(await page.locator('.detail-body').isVisible(), false)
})

test('命令保持同一节点，展开输出后续写保留选区、滚动、换行设置与复制状态', async (t) => {
  const page = await setup(t)
  const output = Array.from({ length: 500 }, (_, i) => '执行第' + i + '步').join('\n')
  await page.evaluate((text) => { window.currentRow = window.details.show(window.details.command(text), 260) }, output)
  const toggle = page.locator('.detail-toggle')
  assert.match(await toggle.textContent() ?? '', /执行中.*pnpm test/)
  assert.equal(await page.locator('.code-box').count(), 0)
  await toggle.click()
  const box = page.locator('.code-box').nth(1)
  assert.equal(await box.locator('.code-lines > div').count(), 16)
  assert.equal(await page.locator('.detail-field').textContent(), '执行目录/example')
  await box.getByRole('button', { name: '展开其余 484 行' }).click()
  await box.getByRole('button', { name: '自动换行' }).click()
  await box.locator('.copy').click()
  assert.equal(await page.evaluate(() => window.clipboardText), output)
  const updated = output + '\n完成'
  const state = await page.evaluate((text) => {
    const view = window.currentRow
    const panel = view.node.querySelectorAll('.code-scroll')[1]!
    panel.scrollTop = 600
    const top = panel.scrollTop
    const line = panel.querySelectorAll('.code-lines > div')[34]!.firstChild!
    const selection = getSelection()!
    selection.setBaseAndExtent(line, 0, line, 3)
    view.update({ ...window.details.command(text, 0), status: 'completed', error: null })
    return { open: view.node.isConnected && panel.isConnected && top > 0 && top === panel.scrollTop, selected: selection.toString() }
  }, updated)
  assert.deepEqual(state, { open: true, selected: '执行第' })
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
  assert.match(await toggle.textContent() ?? '', /已运行命令/)
  assert.equal(await box.locator('.copy').getAttribute('title'), '已复制')
  assert.equal(await box.locator('.detail-wrap').getAttribute('aria-pressed'), 'true')
  assert.equal(await box.locator('.code-lines > div').count(), 501)
  assert.equal(await page.locator('.detail-field').last().textContent(), '退出码0')
  await box.locator('.copy').click()
  assert.equal(await page.evaluate(() => window.clipboardText), updated)
})

test('空输出、无输出字段、空退出码和失败原话分别保留', async (t) => {
  const page = await setup(t)
  await page.evaluate(() => { window.currentRow = window.details.show(window.details.command()) })
  await page.locator('.detail-toggle').click()
  assert.equal(await page.locator('.code-box').count(), 1)
  assert.equal(await page.getByText('退出码').count(), 0)
  await page.evaluate(() => window.currentRow.update({
    ...window.details.command('', null), status: 'failed', error: { message: '原始错误', code: 21 },
  }))
  assert.equal(await page.getByText('没有输出').count(), 1)
  assert.equal(await page.getByText('未提供').count(), 1)
  assert.equal(await page.getByText('运行命令 · 失败').count(), 1)
  await page.locator('.code-box .copy').last().click()
  assert.deepEqual(JSON.parse(await page.evaluate(() => window.clipboardText)), { message: '原始错误', code: 21 })
  await page.evaluate(() => window.currentRow.update({
    ...window.details.command('日志', 2), status: 'failed', error: 'test failed',
  }))
  assert.equal(await page.locator('.detail-field').last().textContent(), '退出码2')
  assert.equal(await page.getByText('test failed').count(), 1)
})

test('几 MB 的单行命令结果在点击前不取值，点击后只截显示，复制全文', async (t) => {
  const page = await setup(t)
  const reads = await page.evaluate(() => {
    const item = window.details.command()
    const output = '<img src=x onerror=alert(1)>'.repeat(120000)
    let reads = 0
    Object.defineProperty(item.detail, 'output', { get() { reads++; return output } })
    window.currentRow = window.details.show(item)
    return reads
  })
  assert.equal(reads, 0)
  await page.locator('.detail-toggle').click()
  const output = page.locator('.code-box').last()
  assert.equal((await output.locator('.code-lines > div').textContent())!.length, 2001)
  assert.equal(await output.locator('img').count(), 0)
  await output.locator('.copy').click()
  assert.ok(await page.evaluate(() => window.clipboardText === '<img src=x onerror=alert(1)>'.repeat(120000)))
})

test('消息只复制本条源码，代码去尾部所有换行，出字不碰前面的选区、复制和自动换行', async (t) => {
  const page = await setup(t)
  const source = '选中这里\n\n~~~css\n  .box  \n\n\n~~~\n\n尾段'
  await page.evaluate((text) => { window.currentRow = window.details.show({ type: 'assistant_message', text }) }, source)
  await page.locator('.block .copy').click()
  assert.equal(await page.evaluate(() => window.clipboardText), '  .box  ')
  assert.equal(await page.locator('.selector,.value,.property').count(), 0)
  await page.locator('.detail-wrap').click()
  const next = source + '继续\n\n- 项目\n- **重点**\n\n> 引用\n\n<img src=x onerror=alert(1)>'
  const result = await page.evaluate((text) => {
    const view = window.currentRow
    const root = view.node
    const p = root.querySelector('p')!
    const block = root.querySelector('.block')
    getSelection()!.setBaseAndExtent(p.firstChild!, 2, p.firstChild!, 4)
    view.update({ type: 'assistant_message', text })
    return [getSelection()!.toString(), root.isConnected, block === root.querySelector('.block')]
  }, next)
  assert.deepEqual(result, ['这里', true, true])
  assert.equal(await page.locator('.detail-wrap').getAttribute('aria-pressed'), 'true')
  assert.equal(await page.locator('.block .copy').getAttribute('title'), '已复制')
  assert.equal(await page.locator('li strong').textContent(), '重点')
  assert.equal(await page.locator('blockquote').textContent(), '引用')
  assert.equal(await page.locator('img').count(), 0)
  await page.locator('.actions .copy').click()
  assert.equal(await page.evaluate(() => window.clipboardText), next)
})

test('空代码块不改剪贴板，拒绝复制显示失败，代码块从未闭合到闭合保留按钮', async (t) => {
  const page = await setup(t)
  await page.evaluate(() => {
    window.currentRow = window.details.show({ type: 'assistant_message', text: '~~~js\n' })
    navigator.clipboard.writeText = async () => { throw new Error('denied') }
  })
  assert.ok(await page.locator('.block .copy').isDisabled())
  await page.evaluate(() => window.currentRow.update({ type: 'assistant_message', text: '~~~js\nconst x = 1' }))
  await page.locator('.block .copy').click()
  await page.evaluate(() => window.currentRow.update({ type: 'assistant_message', text: '~~~js\nconst x = 1\n~~~' }))
  assert.equal(await page.locator('.block .copy').textContent(), '复制失败')
})
