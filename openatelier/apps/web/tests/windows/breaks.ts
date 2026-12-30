import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { guardClient, signal } from '@openatelier/backend-core-guard'
import { banner, board, pair, until } from './pair.ts'
import { editBoard, saved, seeded, sharedCard, tabs } from './actions.ts'
import { disk, network, preload } from './faults.ts'

export function interruptions(kill: boolean) {
  for (const when of ['发送前', '发出未到', '改了未写', '写完未回执'] as const) {
    test('05 ' + when + (kill ? ' · 强制结束后台' : ' · 连断两次'), async t => {
      const link = network()
      const f = await pair(t, { prepare: seeded, connect: link.connect, preload })
      const { a, b, dataRoot } = f
      await sharedCard(a, b)
      const [guard] = f.guards
      assert.ok(guard)
      const backend = await guardClient(guard.path).get('backend')
      assert.ok(backend)
      const before = saved(dataRoot)
      link.batches.clear()
      await editBoard(a, '断点甲')
      let gate
      if (when === '改了未写') gate = disk(dataRoot, 'before')
      if (when === '写完未回执') gate = disk(dataRoot, 'after')
      try {
        if (when === '发出未到') link.dropNext()
        await a.keyboard.press('Enter')
        if (when === '发出未到') await link.dropped()
        else {
          await gate?.reached()
          await link.cut()
        }
        if (when === '发送前') assert.equal(link.sent.length, 0, '断得太晚')
        else assert.equal(link.sent.length, 1, '没有截到唯一的一笔改名')
        assert.equal(saved(dataRoot) !== before, when === '写完未回执')
        if (kill) assert.ok(signal(backend, 'SIGKILL'))
      } finally { gate?.release() }
      await a.locator(banner).waitFor()
      await a.keyboard.press('Meta+Shift+KeyT')
      assert.equal(await a.locator(tabs).count(), 2, '断开时不能继续改')
      const ids = await a.locator(tabs).evaluateAll(nodes => nodes.map(node => node.getAttribute('data-tab')))
      link.resume(!kill)
      await until('重连没有完成', async () => link.cuts === (kill ? 1 : 2) &&
        await a.locator(banner).isHidden() && await b.locator(banner).isHidden(), 8000)
      await until('两边没有补齐改名和离线页签', async () => await b.locator(board).innerText() === '断点甲'
        && await b.locator(tabs).count() === 2)
      await delay(500)
      for (const page of [a, b]) {
        assert.equal(await page.locator(board).innerText(), '断点甲')
        assert.deepEqual(await page.locator(tabs).evaluateAll(nodes => nodes.map(node => node.getAttribute('data-tab'))), ids)
        assert.ok(await page.locator(banner).isHidden())
      }
      const data = JSON.parse(saved(dataRoot)).data
      const prior = JSON.parse(before).data
      if (when === '发送前') assert.ok(link.batches.size === 1 || link.batches.size === 2)
      else assert.equal(link.batches.size, 2)
      assert.equal(data.revision - prior.revision, link.batches.size, '丢失或重复落盘')
      if (when !== '发送前') {
        const [first, retry] = link.sent.map(text => JSON.parse(text).args[0])
        assert.ok(first.pageId && first.sequence)
        assert.deepEqual(retry, first, '重发时改了编号或内容')
      }
    })
  }
}
