import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { cards, pair, until } from './pair.ts'
import { box, byId, drag, saved } from './actions.ts'

test('11 两百张卡连续移动五十次，对端最长一帧不超过 33 ms', async t => {
  const { a, b, dataRoot } = await pair(t, { async prepare(page) {
    await page.mouse.move(440, 90)
    for (let i = 0; i < 199; i++) await page.keyboard.press('Meta+Shift+KeyD')
    await page.mouse.move(510, 520)
    await page.keyboard.press('Meta+Shift+KeyD')
    await until('没有建满两百张卡', async () => await page.locator(cards).count() === 200, 3000)
    await delay(800)
  } })
  assert.equal(await b.locator(cards).count(), 200)
  const id = await a.locator(cards + '[data-focused]').getAttribute('data-oa-card')
  assert.ok(id)
  const target = byId(id)
  const first = await box(a, target)
  const start = await box(b, target)
  const sampler = await b.evaluateHandle(async selector => {
    const sample = { frames: 0, worst: 0, moves: 0, id: 0 }
    let previous = await new Promise<number>(resolve => requestAnimationFrame(resolve))
    let x = document.querySelector(selector)!.getBoundingClientRect().x
    const frame = (time: number) => {
      sample.frames++
      sample.worst = Math.max(sample.worst, time - previous)
      previous = time
      const next = document.querySelector(selector)!.getBoundingClientRect().x
      if (x !== next) sample.moves++
      x = next
      sample.id = requestAnimationFrame(frame)
    }
    sample.id = requestAnimationFrame(frame)
    return sample
  }, target)
  let commits = 0
  for (let n = 0; n < 50; n++) {
    const before = saved(dataRoot)
    await drag(a, n % 2 ? -16 : 24, 0, target)
    await a.mouse.up()
    await delay(150)
    if (saved(dataRoot) !== before) commits++
  }
  await delay(500)
  const result = await sampler.evaluate(sample => {
    cancelAnimationFrame(sample.id)
    return { frames: sample.frames, worst: sample.worst, moves: sample.moves }
  })
  t.diagnostic(JSON.stringify({ ...result, commits }))
  assert.equal((await box(a, target)).x, first.x + 200)
  assert.equal((await box(b, target)).x, start.x + 200)
  assert.equal(commits, 50)
  assert.equal(result.moves, 50)
  assert.ok(result.frames > 0 && result.worst <= 33, '对端帧间隔超限')
})
