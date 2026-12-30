import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { network } from '../faults.ts'
import { banner, cards, pair, until } from '../pair.ts'

test('10 断开十分钟，恢复网络后自行接上并补齐两端的改动', async t => {
  const link = network()
  const { a, b } = await pair(t, { connect: link.connect })
  await link.cut()
  await a.locator(banner).waitFor()
  await a.keyboard.press('Meta+Shift+KeyD')
  await a.locator(cards).waitFor()
  await b.keyboard.press('Meta+Shift+KeyD')
  await b.locator(cards).waitFor()
  const ids = await Promise.all([a, b].map(page => page.locator(cards).getAttribute('data-oa-card')))
  assert.notEqual(ids[0], ids[1])
  await delay(600_000)
  assert.ok(await a.locator(banner).isVisible())
  link.resume(false)
  await until('网络恢复后仍未自动重连', () => a.locator(banner).isHidden(), 32_000)
  for (const page of [a, b]) {
    await until('重连后两张卡没有同时出现', async () => await page.locator(cards).count() === 2)
    assert.deepEqual(await page.locator(cards).evaluateAll(nodes => nodes.map(n => n.getAttribute('data-oa-card')).sort()), ids.sort())
  }
})
