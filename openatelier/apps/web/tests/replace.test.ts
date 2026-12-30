import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ApplicationUpdate } from '@openatelier/contracts-backend'
import { Replacement } from '../src/replace.ts'

function open(host: Replacement, client = false) {
  const feed = host.source({ client })
  const events: ApplicationUpdate[] = [feed.getSnapshot()]
  const close = feed.subscribe(() => events.push(feed.getSnapshot()), error => assert.fail(error))
  function id() {
    const current = events.at(-1)
    assert.equal(current?.state, 'saving')
    return current.page
  }
  return { events, close, id }
}

const refusal = '有一个浏览器窗口的改动没存上，先不换新版。到那个窗口存好，再试一次。'

const silent = '有一个浏览器窗口没有回应，先不换新版。到那个窗口看一眼；里面没有要留的内容，可以关掉它，再试一次。'

test('no page means no waiting, even with time stopped', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  await new Replacement().prepare()
})

test('a reply, a duplicate and a departure from the same page are one receipt, never three', async () => {
  const host = new Replacement()
  const a = open(host)
  const b = open(host)
  const ready = host.prepare()
  const page = a.id()
  assert.notEqual(page, b.id())
  assert.deepEqual(host.saved({ page: 'unknown', saved: false }), {})
  host.saved({ page, saved: true })
  host.saved({ page, saved: false })
  a.close()
  await Promise.resolve()
  assert.deepEqual(b.events, [null, { state: 'saving', page: b.id() }])
  host.saved({ page: b.id(), saved: false })
  await assert.rejects(ready, { message: refusal })
  assert.equal(b.events.at(-1), null)
  assert.deepEqual(host.saved({ page, saved: false }), {})
})

test('both pages reply, including after a previous attempt failed; a late subscriber waits for the next handover', async () => {
  const host = new Replacement()
  const a = open(host)
  const first = host.prepare()
  const b = open(host)
  assert.deepEqual(b.events, [null])
  host.saved({ page: a.id(), saved: false })
  await assert.rejects(first, { message: refusal })
  const second = host.prepare()
  host.saved({ page: a.id(), saved: true })
  host.saved({ page: b.id(), saved: true })
  await second
  assert.equal(a.events.at(-1), null)
  assert.equal(b.events.at(-1), null)
})

test('未回复就关闭的窗口阻止换版，保存期间才打开的窗口不参与这一轮', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const host = new Replacement()
  const a = open(host)
  const b = open(host)
  const ready = host.prepare()
  const late = open(host)
  const old = b.id()
  b.close()
  host.saved({ page: old, saved: false })
  host.saved({ page: a.id(), saved: true })
  await assert.rejects(ready, { message: silent })
  assert.ok(late.events.every(event => event === null))
  assert.equal(a.events.at(-1), null)
})

test('五秒没有回执就拒绝换版，超时后还可以再试', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const host = new Replacement()
  const page = open(host)
  const ready = host.prepare()
  const id = page.id()
  t.mock.timers.tick(4999)
  await Promise.resolve()
  assert.equal(page.events.at(-1)?.state, 'saving')
  t.mock.timers.tick(1)
  await assert.rejects(ready, { message: silent })
  assert.deepEqual(page.events, [null, { state: 'saving', page: id }, null])
  assert.deepEqual(host.saved({ page: id, saved: false }), {})
})

test('同一页下一轮换新回执，上一轮迟到的成功不能放行，这一轮的失败仍然有效', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const host = new Replacement()
  const page = open(host)
  const first = host.prepare()
  const old = page.id()
  t.mock.timers.tick(5000)
  await assert.rejects(first, { message: silent })
  const second = host.prepare()
  const current = page.id()
  host.saved({ page: old, saved: true })
  host.saved({ page: current, saved: false })
  await assert.rejects(second, { message: refusal })
  assert.notEqual(old, current)
  const retry = host.prepare()
  host.saved({ page: page.id(), saved: true })
  await retry
})

test('已经保存的页再关不算失联，剩下的一页也存好就通过', async () => {
  const host = new Replacement()
  const first = open(host, true)
  const second = open(host)
  const ready = host.prepare()
  host.saved({ page: first.id(), saved: true })
  first.close()
  host.saved({ page: second.id(), saved: true })
  await ready
})

test('按来源和实际失败页数提示，重复回执不重复计数，保留原有的服务提醒', async () => {
  const host = new Replacement()
  const pages = [open(host), open(host), open(host, true)]
  host.deferred('暂时无法核对对话服务。')
  const ready = host.prepare()
  const ids = pages.map(item => item.id())
  host.saved({ page: ids[2]!, saved: true })
  for (const id of [ids[0]!, ids[0]!, ids[1]!]) host.saved({ page: id, saved: false })
  await assert.rejects(ready, { message: '有 2 个浏览器窗口的改动没存上，先不换新版。到这些窗口存好，再试一次。' })
  for (const item of pages) {
    const event = item.events.at(-1)
    assert.equal(event?.state, 'deferred')
    assert.equal(event.message, '暂时无法核对对话服务。')
  }
})

test('客户端断开和浏览器超时都不能放行，提示区分两种来源', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const host = new Replacement()
  const client = open(host, true)
  open(host)
  const ready = host.prepare()
  client.close()
  t.mock.timers.tick(5000)
  await assert.rejects(ready, { message: '有一个浏览器窗口和一个客户端窗口没有回应，先不换新版。到这些窗口看一眼；里面没有要留的内容，可以关掉它们，再试一次。' })
})
