import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testPage } from '@openatelier/frontend-browser-test'
import type * as Fixture from './connection.browser.ts'

const openPage = testPage('https://chat.test/', { entry: 'tests/views/connection.browser.ts', globalName: 'fixture' })
declare global {
  interface Window {
    fixture: typeof Fixture
    card: Awaited<ReturnType<typeof Fixture.open>>
    pair: Awaited<ReturnType<typeof Fixture.twoCards>>
  }
}

test('普通断线仍提示重连，可以手动重连并保留草稿', async (t) => {
  const { page, errors } = await openPage()
  t.after(() => page.close())
  await page.evaluate(async () => { window.card = await window.fixture.open() })
  const notice = page.locator('.notice span')
  assert.equal(await notice.textContent(), '重新连接中 · 连接断了')
  assert.equal(await page.locator('textarea.input').inputValue(), '还没发出的草稿')
  await page.getByRole('button', { name: '重新连接' }).click()
  assert.equal(await page.evaluate(() => window.card.retries()), 1)
  assert.deepEqual(errors, [])
})

test('普通断线转为登录过期时移除重新连接按钮，提示重新打开并保留草稿', async (t) => {
  const { page, errors } = await openPage()
  t.after(() => page.close())
  await page.evaluate(async () => { window.card = await window.fixture.open() })
  const retry = page.getByRole('button', { name: '重新连接', exact: true })
  assert.equal(await retry.count(), 1)
  await page.evaluate(() => window.card.expire())
  assert.equal(await page.locator('.notice span').textContent(), '登录已过期，请重新打开 OpenAtelier。')
  assert.equal(await retry.count(), 0)
  assert.equal(await page.locator('textarea.input').inputValue(), '还没发出的草稿')
  assert.deepEqual(errors, [])
})

test('同一对话两张卡，发送时换界面和断流，收到回执后切回只发一次', async (t) => {
  const { page, errors } = await openPage()
  t.after(() => page.close())
  await page.evaluate(async () => { window.pair = await window.fixture.twoCards() })
  const inputs = page.locator('textarea.input')
  await inputs.first().fill('同一句')
  assert.equal(await inputs.last().inputValue(), '同一句')
  await inputs.first().press('Enter')
  await page.evaluate(() => { window.pair.replace(); window.pair.drop() })
  const output = page.locator('body > div > output')
  assert.equal(await output.textContent(), '同一句')
  assert.equal(await page.locator('.notice span').count(), 0)
  assert.equal(await page.locator('.outgoing .bubble').innerText(), '同一句')
  await page.evaluate(() => window.pair.deliver())
  await page.waitForFunction(() => document.querySelector('output')?.textContent === 'one')
  await page.waitForFunction(() => window.pair.counts().watches === 2)
  await page.evaluate(async () => { window.pair.restore(); await window.pair.resume() })
  await page.getByText('两张卡都收到了', { exact: true }).nth(1).waitFor()
  assert.deepEqual(await inputs.evaluateAll(nodes => nodes.map(node => (node as HTMLTextAreaElement).value)), ['', ''])
  const { sends, creates, watches } = await page.evaluate(() => window.pair.counts())
  assert.equal(sends.length, 1)
  assert.equal(sends[0]![1], '同一句')
  assert.equal(creates, 0)
  assert.equal(watches, 2)
  assert.deepEqual(errors, [])
})

test('打字时显示的那家用不了，就写明是哪家、为什么，不换别家', async (t) => {
  const { page, errors } = await openPage()
  t.after(() => page.close())
  await page.evaluate(() => window.fixture.brokenProvider())
  await page.locator('textarea.input').fill('写了')
  assert.equal(await page.locator('.notice span').textContent(), '甲家 · 找不到命令')
  await page.getByRole('button', { name: '重新核对' }).waitFor()
  assert.deepEqual(errors, [])
})
