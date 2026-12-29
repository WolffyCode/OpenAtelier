import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { PluginFeed, type PluginLaunch } from '@openatelier/contracts-backend'
import type { Json } from '@openatelier/contracts-plugin'
import { launchPlugin } from '../src/index.ts'

const id = 'oa:user.transport.test'
const overflow = 'oa:error.overflow'
const large = '字'.repeat(350_000)

function fixture(handler: string): PluginLaunch {
  return {
    source: `let calls = 0; export default { '${id}': ${handler} }`,
    manifest: {
      id: 'oa:user.transport', name: 'transport', version: '1', permissions: [], contributes: [],
      apis: [{ id, type: 'call', summary: 'test', permission: id, input: { type: 'object' }, output: { type: 'string' } }],
    },
    failed() {},
    service: { invoke: async () => 'ok', subscribe: () => { throw Error('unexpected subscription') } },
  }
}

test('large requests and replies in either direction only reject the offending call', async () => {
  const config = fixture(`async (mode,ctx) => {
    if (mode === 'probe') return ++calls
    if (mode === 'output') return '字'.repeat(350000)
    if (mode === 'input') return ctx.invoke('send', ['字'.repeat(350000)])
    return ctx.invoke('history')
  }`)
  const requests: string[] = []
  config.service.invoke = async (name) => { requests.push(name); return large }
  const worker = await launchPlugin(config)
  try {
    for (const [index, mode] of [large, 'output', 'input', 'history'].entries()) {
      await assert.rejects(worker.invoke(id, mode), { code: overflow })
      assert.equal(await worker.invoke(id, 'probe'), index + 1)
    }
    assert.deepEqual(requests, ['history'])
  } finally { await worker.close() }
})

test('an oversized item closes only its own stream and releases the source once', async () => {
  const config = fixture(`async function* (mode,ctx) {
    if (mode === 'output') yield '字'.repeat(350000)
    else yield* ctx.subscribe(mode, [])
  }`)
  const released: string[] = []
  const live = new PluginFeed<Json>(() => released.push('live'))
  config.service.subscribe = (name) => {
    if (name === 'live') return live
    const feed = new PluginFeed<Json>(() => released.push(name))
    feed.push(large)
    return feed
  }
  const worker = await launchPlugin(config)
  try {
    const other = worker.subscribe(id, 'live')[Symbol.asyncIterator]()
    for (const mode of ['history', 'output']) {
      const stream = worker.subscribe(id, mode)
      await assert.rejects(stream[Symbol.asyncIterator]().next(), { code: overflow })
      await stream.release()
      live.push(mode)
      assert.deepEqual(await other.next(), { value: mode, done: false })
      assert.deepEqual(released, ['history'])
    }
  } finally { await worker.close() }
  assert.deepEqual(released, ['history', 'live'])
})

test('six concurrent 900 KiB replies reject only new work exceeding the 4 MiB queue', async () => {
  const config = fixture(`async (mode,ctx) => mode === 'probe' ? ++calls : Promise.all(
    Array.from({length:6}, (_,i) => ctx.invoke('read',[i]).then(s => s.length, e => e.code)))`)
  const gate = Promise.withResolvers<void>()
  let count = 0
  config.service.invoke = async () => {
    if (++count === 6) gate.resolve()
    await gate.promise
    return 'x'.repeat(900 * 1024)
  }
  const worker = await launchPlugin(config)
  try {
    assert.deepEqual(await worker.invoke(id, 'burst'), [...Array(4).fill(900 * 1024), overflow, overflow])
    assert.equal(await worker.invoke(id, 'probe'), 1)
  } finally { await worker.close() }
})

test('backpressure on outgoing calls leaves room for the overflow result and the next call', async () => {
  const config = fixture(`async (mode,ctx) => mode === 'probe' ? ++calls : Promise.all(
    Array.from({length:6}, () => ctx.invoke('send', ['x'.repeat(900 * 1024)]).catch(e => e.code)))`)
  let count = 0
  config.service.invoke = async () => ++count
  const worker = await launchPlugin(config)
  try {
    assert.deepEqual(await worker.invoke(id, 'burst'), [1, 2, 3, 4, overflow, overflow])
    assert.equal(count, 4)
    assert.equal(await worker.invoke(id, 'probe'), 1)
  } finally { await worker.close() }
})

test('argument gaps do not become null and native errors retain their fields in the isolated realm', async () => {
  const config = fixture(`async (mode,ctx) => {
    if (mode === 'empty') return (await ctx.invoke('void')) === undefined
    if (mode === 'tail') return ctx.invoke('send', ['a', null, undefined, undefined])
    if (mode === 'gap') return ctx.invoke('send', ['a', , 'b'])
    if (mode === 'watch') { for await (const item of ctx.subscribe('watch', [undefined, {}])) return item }
    if (mode === 'throw') return ctx.invoke('fail', [])
    try { await ctx.invoke('fail', []) } catch (e) {
      return [e instanceof Error, e.name, e.message, e.code, e.serverId, e.agent, e.cause instanceof Error, e.cause.message, e.detail]
    }
  }`)
  const seen: string[] = []
  config.service.invoke = async (name, input) => {
    seen.push(name)
    if (name === 'void') return undefined
    if (name === 'send') return input
    throw Object.assign(new Error('native timeout', { cause: Error('detail') }), {
      name: 'DaemonRpcError', code: 'TIMEOUT', agent: { id: 'agent' }, serverId: 'server', detail: 123,
    })
  }
  const worker = await launchPlugin(config)
  try {
    assert.equal(await worker.invoke(id, 'empty'), true)
    assert.deepEqual(await worker.invoke(id, 'tail'), ['a', null])
    for (const mode of ['gap', 'watch']) {
      await assert.rejects(worker.invoke(id, mode), { code: 'oa:error.invalid', message: /1|undefined/ })
    }
    assert.deepEqual(await worker.invoke(id, 'catch'), [true, 'DaemonRpcError', 'native timeout', 'TIMEOUT', 'server', { id: 'agent' }, true, 'detail', 123])
    await assert.rejects(worker.invoke(id, 'throw'), { code: 'TIMEOUT', message: 'native timeout', detail: 123 })
    assert.deepEqual(seen, ['void', 'send', 'fail', 'fail'])
  } finally { await worker.close() }
})

test('concurrent calls and waiting for the next item pause only their own deadline', async () => {
  const config = fixture(`async (mode,ctx) => {
    if (mode === 'calls') return Promise.all([ctx.invoke('slow', []), ctx.invoke('fast', [])])
    if (mode === 'probe') return ++calls
    const items = []
    for await (const item of ctx.subscribe('changes', [])) items.push(item)
    return items
  }`)
  config.service.invoke = async name => delay(name === 'slow' ? 6000 : 10, name)
  config.service.subscribe = () => {
    const feed = new PluginFeed<Json>(() => clearTimeout(timer))
    feed.push(1)
    const timer = setTimeout(() => { feed.push(2); feed.end() }, 10_000)
    return feed
  }
  const worker = await launchPlugin(config)
  try {
    assert.deepEqual(await Promise.all([worker.invoke(id, 'calls'), worker.invoke(id, 'stream')]), [['slow', 'fast'], [1, 2]])
    assert.equal(await worker.invoke(id, 'probe'), 1)
  } finally { await worker.close() }
})

test('startup, heartbeats and unresponsive handlers retain their own five-second deadlines', async () => {
  const startup = fixture('() => 1')
  startup.source = 'await new Promise(()=>{});' + startup.source
  const handlers = [
    'async (_,ctx) => { await ctx.delay(6000); return 1 }',
    'async (_,ctx) => { await ctx.invoke("done", []); await ctx.delay(6000); return 2 }',
    '(_,ctx) => { ctx.invoke("slow", []); for (;;) {} }',
  ]
  await Promise.all([assert.rejects(launchPlugin(startup), { code: 'oa:error.timeout' }), ...handlers.map(async (handler) => {
    const config = fixture(handler)
    const failures: string[] = []
    config.failed = reason => failures.push(reason)
    config.service.invoke = async name => name === 'slow' ? new Promise<never>(() => {}) : 'done'
    const worker = await launchPlugin(config)
    try {
      await assert.rejects(worker.invoke(id, {}), { code: 'oa:error.timeout' })
      assert.deepEqual(failures, ['timeout'])
    } finally { await worker.close() }
  })])
})
