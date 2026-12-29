import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PluginFeed, type PluginLaunch } from '@openatelier/contracts-backend'
import { type Json } from '@openatelier/contracts-plugin'
import { launchPlugin } from '../src/index.ts'

const id = 'oa:user.test.read'
function fixture(source: string): PluginLaunch {
  return {
    source,
    manifest: {
      id: 'oa:user.test', name: 'test', version: '1', permissions: [], contributes: [],
      apis: [{ id, type: 'call', summary: 'test', permission: 'oa:user.test.read', input: { type: 'object' }, output: { type: 'string' } }],
    },
    failed() {},
    service: {
      invoke: async () => 'through gateway',
      subscribe: () => { throw new Error() },
    },
  }
}

test('an isolated handler has only its declared host connection', async () => {
  const worker = await launchPlugin(fixture(`export default {
    '${id}': async (value,ctx) => {
      await ctx.delay(1)
      return [value,typeof process,typeof require,typeof fetch,typeof WebSocket,await ctx.invoke('oa:app.bootstrap',{})]
    }
  }`))
  try {
    assert.deepEqual(await worker.invoke(id, { test: true }),
      [{ test: true }, 'undefined', 'undefined', 'undefined', 'undefined', 'through gateway'])
  } finally { await worker.close() }
  await assert.rejects(worker.invoke(id, {}), { code: 'oa:error.unavailable' })
})

test('bad registrations and external imports never reach ready', async () => {
  for (const source of ['export default {}', 'import fs from "node:fs"; export default {}', 'throw new Error("private")']) {
    await assert.rejects(launchPlugin(fixture(source)), { code: 'oa:error.unavailable' })
  }
})

test('release interrupts a nested subscription without killing other work', async (t) => {
  let released = 0
  const config = fixture(`export default {
    '${id}': async function* (value,ctx) { yield* ctx.subscribe('oa:user.source.changes', {}) }
  }`)
  config.service.subscribe = () => {
    const feed = new PluginFeed<Json>(() => { released++ })
    feed.push('first')
    return feed
  }
  const worker = await launchPlugin(config)
  try {
    const reader = worker.subscribe(id, {})
    assert.deepEqual(await reader[Symbol.asyncIterator]().next(), { value: 'first', done: false })
    await reader.release()
    await t.waitFor(() => assert.equal(released, 1))
    const again = worker.subscribe(id, {})
    assert.deepEqual(await again[Symbol.asyncIterator]().next(), { value: 'first', done: false })
  } finally { await worker.close() }
  assert.equal(released, 2)
})

test('a stalled operation expires only its child and an uncooperative disposer cannot delay shutdown', async () => {
  const failures: string[] = []
  const hanging = await launchPlugin({
    ...fixture(`export default { '${id}': () => new Promise(()=>{}) }`),
    failed: cause => failures.push(cause),
  })
  const peer = await launchPlugin(fixture(`export default { '${id}': () => 3 }
    export function dispose() { return new Promise(()=>{}) }`))
  try {
    await assert.rejects(hanging.invoke(id, {}), { code: 'oa:error.timeout' })
    assert.deepEqual(failures, ['timeout'])
    assert.equal(await peer.invoke(id, {}), 3)
  } finally { await Promise.all([hanging.close(), peer.close()]) }
})
