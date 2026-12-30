import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { board, pair } from './pair.ts'
import { createBoard, fixed, saved, selectBoard } from './actions.ts'

for (const change of ['静置', '拉窗口', '换模式'] as const) {
  test('03 异尺寸窗口各看一张画布，十秒无回写 · ' + change, async t => {
    const { a, b, dataRoot } = await pair(t, { async prepare(page) { await createBoard(page); await delay(1300) } })
    await selectBoard(b, '画布 1')
    await delay(500)
    assert.equal(await a.locator(board).innerText(), '画布乙')
    const before = saved(dataRoot)
    if (change === '拉窗口') await b.setViewportSize({ width: 960, height: 640 })
    if (change === '换模式') {
      await fixed(a)
      await delay(500)
    }
    const expected = change === '换模式' ? saved(dataRoot) : before
    await delay(10_000)
    assert.equal(await a.locator(board).innerText(), '画布乙')
    assert.equal(await b.locator(board).innerText(), '画布 1')
    if (change === '换模式') assert.ok(expected !== before, '模式没有落盘')
    assert.ok(saved(dataRoot) === expected, '静置期间画布存档改变')
  })
}
