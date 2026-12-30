/** Test-only probes. Patch in memory before importing the real server. Never change a result or send an extra call. */
import { AsyncLocalStorage } from 'node:async_hooks'
import { registerHooks } from 'node:module'
import { failure, same } from './compare.mjs'

function replace(source, match, replacement) {
  const pieces = source.split(match)
  if (pieces.length !== 2) throw new Error('Probe site changed: ' + match)
  return pieces.join(replacement)
}

const owner = new AsyncLocalStorage()
const probe = 'globalThis.__oaCheck'
let installed = false
export function install() {
  if (installed) return
  installed = true
  globalThis.__oaCheck = {
    dispatch(frame, run) {
      return owner.run({ key: frame.key ?? frame.subscriptionId, method: frame.id ?? frame.method }, run)
    },
    client(client) {
      return new Proxy(client, {
        get(target, prop) {
          const method = target[prop]
          if (typeof method !== 'function') return method
          return (...args) => {
            const call = owner.getStore()
            if (!call || !globalThis.__oaCheck.records || !globalThis.__oaCheck.methods.has(call.method)) {
              return method.apply(target, args)
            }
            const row = { ...call, native: prop, args: structuredClone(args), events: [] }
            globalThis.__oaCheck.records.push(row)
            const start = performance.now()
            function complete(kind, result) {
              row.ms = performance.now() - start
              row.events.push({ kind, value: kind === 'error' ? failure(result) : structuredClone(result) })
            }
            let value
            try { value = method.apply(target, args) } catch (error) { complete('error', error); throw error }
            if (value?.subscribe && typeof value.getSnapshot === 'function') {
              // Stores take a changed() function, not an observation listener. Leave the subscription untouched.
              let previous
              return new Proxy(value, { get(store, name) {
                if (name !== 'getSnapshot') return typeof store[name] === 'function' ? store[name].bind(store) : store[name]
                return () => {
                  const snapshot = store.getSnapshot()
                  const encoded = JSON.stringify(snapshot)
                  if (encoded !== undefined && encoded !== previous) complete('snapshot', snapshot)
                  previous = encoded
                  return snapshot
                }
              } })
            }
            if (value?.subscribe) {
              return new Proxy(value, { get(stream, name) {
                if (name !== 'subscribe') return typeof stream[name] === 'function' ? stream[name].bind(stream) : stream[name]
                return listener => stream.subscribe(Object.fromEntries(Object.entries(listener).map(([kind, receive]) =>
                  [kind, event => { complete(kind, event); return receive(event) }])))
              } })
            }
            if (value?.then) value.then(result => complete('result', result), reason => complete('error', reason))
            else complete('result', value)
            return value
          }
        },
      })
    },
  }
  registerHooks({ load(url, context, next) {
    const result = next(url, context)
    if (url.endsWith('/backend-service/gateway/lib/peer.js')) {
      let source = String(result.source)
      for (const [frame, text] of [['plugin', 'dispatch(plugin, plugin.key)'], ['frame', 'observe(frame, stream).catch']]) {
        const call = text.split('.catch')[0]
        source = replace(source, text, probe + '.dispatch(' + frame + ', () => ' + call + ')' + text.slice(call.length))
      }
      return { ...result, source }
    }
    if (url.endsWith('/paseo-service/runtime/lib/index.js')) {
      return { ...result, source: replace(String(result.source), 'const connection = { client,',
        'const connection = { client: ' + probe + '.client(client),') }
    }
    return result
  } })
}

/** Only observe the plugin call promise after error reconstruction and the consumed stream iterator. */
export async function observe(page, methods) {
  globalThis.__oaCheck.methods = new Set(methods)
  const records = globalThis.__oaCheck.records = []
  await page.addInitScript(({ methods }) => {
    const rows = globalThis.__oaRows = []
    const pending = new Map()
    globalThis.__oaStart = (key, method, args) => {
      if (!methods.includes(method)) return
      const row = { key, method, args: structuredClone(args), start: performance.now(), events: [] }
      pending.set(key, row)
      rows.push(row)
    }
    globalThis.__oaFinish = (key, kind, value, item) => {
      const row = pending.get(key)
      if (!row) return
      if (row.method === 'oa:queue.watch' && kind !== 'error') {
        kind = 'snapshot'
        value = item
      }
      row.ms = performance.now() - row.start
      row.events.push({ kind, value: kind === 'error' ? globalThis.__oaFailure(value) : structuredClone(value) })
    }
  }, { methods })
  await page.addInitScript({ content: 'globalThis.__oaFailure = ' + failure.toString() })
  await page.route('**/chat.js', async route => {
    const response = await route.fetch()
    let source = await response.text()
    const send = source.match(/send\(pluginRequest\(\{ type: apiWire.invoke, key: token, id: (\w+), input: args, pluginId \}\)\);/)
    if (!send) throw new Error('Missing browser probe site')
    source = replace(source, send[0], '__oaStart(token, ' + send[1] + ', args); ' + send[0])
    source = replace(source, 'next: resolve,', 'next: value => { __oaFinish(token, "result", value); resolve(value) },')
    const reject = source.match(/reject\((\w+) \?\? new BackendError\("oa:error.invalid"\)\);/)
    if (!reject) throw new Error('Missing browser rejection probe')
    source = replace(source, reject[0], '__oaFinish(token, "error", ' + reject[1] + '); ' + reject[0])
    source = replace(source, 'send({ type: "oa:stream.open",', '__oaStart(subscriptionId, method, args); send({ type: "oa:stream.open",')
    source = replace(source, 'const item = await reader.next();\n            if (row',
      'const item = await reader.next().catch(e => { __oaFinish(subscriptionId, "error", e); throw e });' +
      ' if (!item.done) __oaFinish(subscriptionId, item.value.kind, item.value.value, item.value);\n            if (row')
    await route.fulfill({ response, body: source })
  })
  return async () => {
    // Timeline updates and request receipts are independent. Wait for both, including callbacks already in flight.
    const expected = Object.fromEntries(records.map(row => [row.key, Math.max(1, row.events.length)]))
    await page.waitForFunction(counts => globalThis.__oaRows.every(row => row.events.length >= (counts[row.key] ?? 1)),
      expected, { timeout: 15000 })
    const rows = await page.evaluate(() => globalThis.__oaRows)
    const calls = records.filter(row => methods.includes(row.method))
    if (!rows.length || rows.length !== calls.length) throw new Error('Missing or extra native call or browser probe')
    for (const row of rows) {
      const matches = calls.filter(call => call.key === row.key && call.method === row.method)
      if (matches.length !== 1 || !row.events.length) throw new Error('Unpaired or unfinished request: ' + row.method)
      const [native] = matches
      same(native.args, row.args)
      same(native.events, row.events)
      row.native = native.native
      row.nativeMs = native.ms
    }
    return rows
  }
}
