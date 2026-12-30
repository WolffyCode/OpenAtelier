import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { saved } from './actions.ts'
import { board, cards, pair, until, type Page } from './pair.ts'

test('别处关掉的对话不因后退和刷新回来，点链接才打开', async t => {
  const { a, b, dataRoot } = await pair(t)
  const { hostId } = JSON.parse(readFileSync(dataRoot + '/oa-root.json', 'utf8'))
  const agent = 'oa:agent=8c288dbd-e615-4d17-9efe-2e9ce7e438cb'
  const link = new URL('/?oa:host=' + encodeURIComponent(hostId) + '&' + agent, a.url()).href
  const count = (page: Page, value: number) =>
    until('卡片不是 ' + value + ' 张', async () => await page.locator(cards).count() === value, 5000)
  async function settled() {
    await a.locator(board).waitFor()
    await delay(500)
  }

  await a.goto(link)
  await Promise.all([count(a, 1), count(b, 1)])
  const id = await a.locator(cards).getAttribute('data-oa-card')
  await a.goto('about:blank')
  await a.goBack()
  await settled()
  assert.equal(await a.locator(cards).count(), 1)
  assert.equal(await a.locator(cards).getAttribute('data-oa-card'), id)
  assert.ok(a.url().includes(agent))

  await a.goto('about:blank')
  await b.locator('[data-oa-head-blank]').hover()
  await b.getByLabel('关闭卡片').click()
  await count(b, 0)
  await delay(300)
  const stored = saved(dataRoot)
  for (const back of [() => a.goBack(), () => a.reload()]) {
    await back()
    await settled()
    assert.deepEqual(await Promise.all([a, b].map(page => page.locator(cards).count())), [0, 0])
    assert.ok(saved(dataRoot) === stored, '打开页面改写了画布存档')
    assert.equal(new URL(a.url()).search, '')
  }

  await a.goto(link)
  await Promise.all([count(a, 1), count(b, 1)])
})
