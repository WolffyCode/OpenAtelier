import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PluginFeed } from '@openatelier/contracts-backend'
import type { Json } from '@openatelier/contracts-plugin'
import { followReplacement } from '../src/replace.ts'

const apis = [{ id: 'oa:app.update' }]
const settle = () => new Promise(resolve => setImmediate(resolve))

function page() {
  const life = new AbortController()
  const feed = new PluginFeed<Json>(() => {})
  const calls: unknown[] = []
  const client = { ended: life.signal, plugins: {
    subscribe(id: string, input?: unknown) { calls.push([id, input]); return feed },
    async invoke(id: string, input: unknown) { calls.push([id, input]); return {} },
  } }
  return { client, calls, request: (page = 'abc') => feed.push({ state: 'saving', page }),
    clear: () => feed.push(null), close() { life.abort(); feed.end() } }
}

test('the gateway gets no unknown stream and a restored connection subscribes only once', async () => {
  const watch = followReplacement(error => assert.fail(String(error)), () => '画布')
  const records = { async save() {} }
  for (let i = 0; i < 2; i++) {
    const tab = page()
    await watch(tab.client, [{ id: 'oa:app.quit' }], records)
    assert.deepEqual(tab.calls, [])
    const connected = watch(tab.client, apis, records)
    await watch(tab.client, apis, records)
    assert.deepEqual(tab.calls, [['oa:app.update', { client: false }]])
    tab.close()
    await connected
  }
})

test('the canvas is acknowledged after durable storage, not when the request arrives', async () => {
  const tab = page()
  const stored = Promise.withResolvers<void>()
  const fail = (error: unknown) => assert.fail(String(error))
  const connected = followReplacement(fail, () => '画布')(tab.client, apis, { save: () => stored.promise })
  tab.request()
  await settle()
  assert.equal(tab.calls.length, 1)
  stored.resolve()
  await settle()
  assert.deepEqual(tab.calls[1], ['oa:app.update.saved', { page: 'abc', saved: true }])
  tab.close()
  await connected
})

test('the original storage failure goes to the banner and the subscription sends a negative receipt', async () => {
  const tab = page()
  const error = new Error('write failed')
  const errors: unknown[] = []
  let name = '原画布'
  const watch = followReplacement((reason, canvas) => errors.push({ reason, canvas }), () => name)
  const connected = watch(tab.client, apis, { async save() { name = '另一张画布'; throw error } })
  tab.request()
  await settle()
  tab.close()
  await connected
  assert.deepEqual(errors, [{ reason: error, canvas: '原画布' }])
  assert.deepEqual(tab.calls, [['oa:app.update', { client: false }], ['oa:app.update.saved', { page: 'abc', saved: false }]])
})

for (const end of ['timeout', 'disconnect']) {
  test(`a write that finishes after ${end} sends nothing`, async () => {
    const tab = page()
    const write = Promise.withResolvers<void>()
    const connected = followReplacement(error => assert.fail(String(error)), () => '画布')(tab.client, apis, { save: () => write.promise })
    tab.request()
    await settle()
    if (end === 'timeout') tab.clear()
    else tab.close()
    await settle()
    write.resolve()
    await settle()
    assert.deepEqual(tab.calls, [['oa:app.update', { client: false }]])
    tab.close()
    await connected
  })
}

test('同一页的两次保存分开确认，旧保存完成不能替新一轮回执', async () => {
  const tab = page()
  const first = Promise.withResolvers<void>()
  const second = Promise.withResolvers<void>()
  let count = 0
  const connected = followReplacement(error => assert.fail(String(error)), () => '画布')(tab.client, apis, {
    save: () => ++count === 1 ? first.promise : second.promise,
  })
  tab.request('first')
  await settle()
  tab.clear()
  tab.request('second')
  await settle()
  first.resolve()
  await settle()
  assert.equal(tab.calls.length, 1)
  second.resolve()
  await settle()
  assert.deepEqual(tab.calls[1], ['oa:app.update.saved', { page: 'second', saved: true }])
  tab.close()
  await connected
})
