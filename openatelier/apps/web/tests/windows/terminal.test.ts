import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { pair } from './pair.ts'
import { box, newTerminal, sharedCard, terminal } from './actions.ts'
import { measure } from './pty.ts'

test('09 两边轮流点终端，行列数随人走，程序不断', async t => {
  const { a, b } = await pair(t, { prepare: newTerminal })
  await sharedCard(a, b)
  await b.locator(terminal).waitFor()
  for (const page of [a, b]) {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false })
  }
  const before = await box(b)
  const small = await measure(b, a, 1)
  await a.bringToFront()
  await a.locator('[data-oa-head-blank]').hover()
  await a.getByLabel('放大', { exact: true }).click()
  await a.locator('[data-maximized]').first().waitFor()
  await delay(400)
  const large = await measure(a, b, 2)
  assert.equal(large.pid, small.pid)
  assert.ok(large.rows > small.rows && large.cols > small.cols)
  assert.deepEqual(await box(b), before)
  assert.deepEqual(await measure(b, a, 3), small)
  assert.deepEqual(await measure(a, b, 4), large)
})
