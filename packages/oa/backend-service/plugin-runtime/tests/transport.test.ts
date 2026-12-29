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

const mib = 1024 * 1024

// Fill the complete line, including JSON escaping, framing and the final newline.
function fill(unit: string, size: number, frame: object) {
  const bytes = size - Buffer.byteLength(JSON.stringify(frame)) - 1
  const width = Buffer.byteLength(JSON.stringify(unit)) - 2
  return unit.repeat(Math.floor(bytes / width)) + 'x'.repeat(bytes % width)
}

for (const direction of ['request', 'reply']) {
  test(`${direction} limits use UTF-8 bytes at the exact line and queue boundaries`, async () => {
    for (const unit of ['a', '字', '"\\\n\0']) {
      for (const sizes of [
        [mib + 1], [mib, mib, mib, mib - 100, 100], [mib, mib, mib, mib - 100, 101], Array<number>(6).fill(900 * 1024),
      ]) {
        const sent = direction === 'request'
        const envelope = sent ? { op: 'invoke', key: '1', owner: '1', id: 'read', input: [''] }
          : { op: 'result', key: '1', value: '' }
        const header = Buffer.byteLength(JSON.stringify(envelope)) + 1
        const width = Buffer.byteLength(JSON.stringify(unit)) - 2
        const config = fixture(`async (sizes,ctx) => {
          if (!sizes) return ++calls
          return Promise.all(sizes.map(size => {
            const bytes = size - ${header}
            const body = ${JSON.stringify(unit)}.repeat(Math.floor(bytes / ${width})) + 'x'.repeat(bytes % ${width})
            return ctx.invoke('read', [${sent ? 'body' : 'size'}]).then(value => value.length, error => error.code)
          }))
        }`)
        let received = 0
        const gate = Promise.withResolvers<void>()
        config.service.invoke = async (_, input) => {
          received++
          if (sent) return 'ok'
          if (received === sizes.length) gate.resolve()
          await gate.promise
          return fill(unit, (input as number[])[0]!, envelope)
        }
        const worker = await launchPlugin(config)
        try {
          let queued = 0
          const expected = sizes.map((size) => {
            if (size > mib || size + queued > 4 * mib) return overflow
            queued += size
            return sent ? 2 : fill(unit, size, envelope).length
          })
          assert.deepEqual(await worker.invoke(id, sizes), expected, `${direction}: ${JSON.stringify(unit)} ${sizes}`)
          assert.equal(received, sent ? expected.filter(value => value !== overflow).length : sizes.length)
          assert.equal(await worker.invoke(id, null), 1)
        } finally { await worker.close() }
      }
    }
  })
}

test('nested error stacks never cross the boundary, while ordinary stack data survives', async () => {
  const marker = crypto.randomUUID()
  const business = { stack: ['first', 'second'], nested: { stack: 'native data' } }
  const nested = Object.assign(new TypeError('inner'), { code: 'INNER' })
  Object.defineProperty(nested, 'stack', { enumerable: true, value: marker })
  const cause = { code: 'WRAPPER', stack: 'wrapper data', cause: nested }
  const record = Object.assign(new Error('record'), { stack: marker, code: 'DETAIL' })
  const failure = Object.assign(new Error('failure', { cause }), {
    stack: marker, diagnostics: [record, { child: nested }, { message: 'data', stack: ['item'] }], business,
  })
  const config = fixture(`async (mode,ctx) => {
    if (mode === 'success') return ctx.invoke('success')
    try {
      if (mode.startsWith('call')) await ctx.invoke('fail')
      else for await (const item of ctx.subscribe('fail')) return item
    } catch (error) {
      if (mode.endsWith('throw')) throw error
      return [error.message, error.cause, error.diagnostics, error.business]
    }
  }`)
  config.service.invoke = async (name) => {
    if (name === 'success') return { ...business, message: 'successful data', stack: marker }
    throw failure
  }
  config.service.subscribe = () => {
    const source = new PluginFeed<Json>(() => {})
    source.end(failure)
    return source
  }
  const inner = { name: 'TypeError', message: 'inner', code: 'INNER' }
  const expected = ['failure', { code: 'WRAPPER', stack: 'wrapper data', cause: inner }, [
    { name: 'Error', message: 'record', code: 'DETAIL' }, { child: inner }, { message: 'data', stack: ['item'] },
  ], business]
  const worker = await launchPlugin(config)
  try {
    for (const mode of ['call', 'stream']) {
      const result = await worker.invoke(id, mode)
      assert.equal(JSON.stringify(result).includes(marker), false)
      assert.deepEqual(result, expected)
      await assert.rejects(worker.invoke(id, mode + '-throw'), (error) => {
        assert.ok(error instanceof Error)
        assert.equal(JSON.stringify(error).includes(marker), false)
        assert.deepEqual([error.message, error.cause, Reflect.get(error, 'diagnostics'), Reflect.get(error, 'business')], expected)
        return true
      })
    }
    assert.deepEqual(await worker.invoke(id, 'success'), { ...business, message: 'successful data', stack: marker })
  } finally { await worker.close() }
})

test('cancelled owners retire pending host calls and late replies cannot reach a live sibling', async () => {
  const config = fixture(`(mode,ctx) => {
    if (mode === 'probe') return ctx.invoke('probe')
    if (mode === 'slow') return ctx.invoke('slow')
    if (mode === 'live') return ctx.subscribe('live')
    return (async function* () { yield await ctx.invoke('held') })()
  }`)
  const held = Promise.withResolvers<string>()
  const slow = Promise.withResolvers<string>()
  const live = new PluginFeed<Json>(() => { releases++ })
  let releases = 0
  let entered = Promise.withResolvers<void>()
  let waiting = 0
  config.service.subscribe = () => live
  config.service.invoke = async (name) => {
    if (name === 'probe') return 'fresh'
    if (name === 'slow') return slow.promise
    entered.resolve()
    waiting++
    return held.promise
  }
  const worker = await launchPlugin(config)
  try {
    for (let i = 0; i < 64; i++) {
      entered = Promise.withResolvers<void>()
      const stream = worker.subscribe(id, 'hold')
      const next = stream[Symbol.asyncIterator]().next()
      await entered.promise
      await stream.release()
      assert.deepEqual(await next, { done: true, value: undefined })
    }
    assert.equal(waiting, 64)
    assert.equal(await worker.invoke(id, 'probe'), 'fresh')
    const sibling = worker.invoke(id, 'slow')
    const stream = worker.subscribe(id, 'live')
    const reader = stream[Symbol.asyncIterator]()
    live.push('before')
    assert.deepEqual(await reader.next(), { done: false, value: 'before' })
    held.resolve('obsolete')
    assert.equal(await worker.invoke(id, 'probe'), 'fresh')
    live.push('after')
    assert.deepEqual(await reader.next(), { done: false, value: 'after' })
    slow.resolve('original')
    assert.equal(await sibling, 'original')
    await stream.release()
    assert.equal(releases, 1)
  } finally {
    held.resolve('obsolete')
    slow.resolve('original')
    await worker.close()
  }
})

test('64 genuinely pending host operations allow the next independent request', async () => {
  const config = fixture(`(mode,ctx) => {
    if (mode === 'probe') return ctx.invoke('probe')
    return (async function* () {
      const pending = Array.from({length:64}, (_,i) => ctx.invoke('read',[i]))
      yield await ctx.invoke('excess').catch(e => e.code)
      yield await Promise.all(pending)
    })()
  }`)
  const gate = Promise.withResolvers<void>()
  let count = 0
  config.service.invoke = async (name, input) => {
    if (name !== 'read') return name
    count++
    await gate.promise
    return (input as number[])[0]!
  }
  const worker = await launchPlugin(config)
  try {
    const reader = worker.subscribe(id, 'burst')[Symbol.asyncIterator]()
    assert.deepEqual(await reader.next(), { done: false, value: 'excess' })
    assert.equal(count, 64)
    gate.resolve()
    assert.deepEqual(await reader.next(), { done: false, value: Array.from({ length: 64 }, (_, index) => index) })
    assert.deepEqual(await reader.next(), { done: true, value: undefined })
    assert.equal(await worker.invoke(id, 'probe'), 'probe')
  } finally { gate.resolve(); await worker.close() }
})

test('nested subscriptions remain independent beyond 64 streams', async () => {
  const config = fixture(`async (_,ctx) => {
    const subscriptions = Array.from({length:64}, () => ctx.subscribe('feed'))
    const items = await Promise.all(subscriptions.map(stream => stream.next()))
    const excess = await ctx.subscribe('feed').next().catch(error => error.code)
    await Promise.all(subscriptions.map(stream => stream.return()))
    return [items.map(item => item.value), excess, await ctx.invoke('probe')]
  }`)
  let released = 0
  let opened = 0
  config.service.subscribe = () => {
    const stream = new PluginFeed<Json>(() => { released++ })
    stream.push(++opened)
    return stream
  }
  const worker = await launchPlugin(config)
  try {
    assert.deepEqual(await worker.invoke(id, {}), [Array.from({ length: 64 }, (_, i) => i + 1), { done: false, value: 65 }, 'ok'])
    assert.equal(opened, 65)
    assert.equal(released, 65)
  } finally { await worker.close() }
})

test('a child can have more than 64 open calls without interfering with another request', async () => {
  const config = fixture('(value,ctx) => ctx.invoke(\'read\', [value])')
  const gate = Promise.withResolvers<void>()
  config.service.invoke = async (_, input) => {
    const value = (input as number[])[0]!
    if (value < 65) await gate.promise
    return value
  }
  const worker = await launchPlugin(config)
  try {
    const all = Array.from({ length: 65 }, (_, i) => i)
    const held = Promise.all(all.map(i => worker.invoke(id, i)))
    assert.equal(await worker.invoke(id, 65), 65)
    gate.resolve()
    assert.deepEqual(await held, all)
  } finally { gate.resolve(); await worker.close() }
})
