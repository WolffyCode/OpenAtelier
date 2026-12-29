/** This executable loads one explicitly approved in-memory module. It has no host filesystem or package resolver. */
import { createInterface } from 'node:readline'
import { createContext, runInContext, SourceTextModule } from 'node:vm'

const context = createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } })
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
function post(line: string) {
  if (typeof line !== 'string' || Buffer.byteLength(line) > 1024 * 1024 || process.stdout.writableLength > 4 * 1024 * 1024) {
    process.exit(1)
  }
  process.stdout.write(line + '\n')
}

// Construct every value passed to plugin code in its own realm. Only JSON strings cross the boundary.
const attach = runInContext(`
(post, wake, namespace) => {
  const operations = namespace.default
  const emit = data => post(JSON.stringify(data))
  const registrations = Object.keys(operations)
  if (registrations.some(k => typeof operations[k] !== 'function')) throw Error('Invalid exports')
  const tasks = new Map()
  const callbacks = new Map()
  let counter = 0
  const fresh = () => String(++counter)
  function context(owner, signal) {
    return {
      signal,
      delay(ms) {
        return new Promise(resolve => {
          const key = fresh()
          callbacks.set(key, { owner, resolve, reject:resolve })
          wake(key, typeof ms === 'number' && Number.isFinite(ms) ? Math.max(0, Math.min(ms, 30000)) : 0)
        })
      },
      invoke(id, input) {
        return new Promise((resolve, reject) => {
          const key = fresh()
          callbacks.set(key, { owner, resolve, reject })
          emit({ op:'invoke', key, owner, id, input })
        })
      },
      async *subscribe(id, input) {
        const key = fresh()
        try {
          let first = true
          while (!signal.aborted) {
            const item = await new Promise((resolve, reject) => {
              callbacks.set(key, { owner, resolve, reject })
              emit(first ? { op:'subscribe', key, owner, id, input } : { op:'next', key, owner })
            })
            first = false
            if (item.done) return
            yield item.value
          }
        } finally {
          callbacks.delete(key)
          emit({ op:'release', key, owner })
        }
      }
    }
  }
  function cancel(key) {
    const task = tasks.get(key)
    if (!task) return
    task.aborted = true
    tasks.delete(key)
    for (const [id, handler] of callbacks) {
      if (handler.owner !== key) continue
      callbacks.delete(id)
      handler.reject(Error('oa:error.cancelled'))
    }
  }
  async function receive(raw) {
    const message = JSON.parse(raw)
    const {op,key,id,input} = message
    if (op === 'ping') return emit({op:'pong'})
    if (op === 'result') {
      const callback = callbacks.get(key)
      if (!callback) return
      callbacks.delete(key)
      if (message.error) callback.reject(Error(message.error))
      else callback.resolve(message.value)
      return
    }
    if (op === 'cancel') return cancel(key)
    if (op === 'stop') {
      for (const key of tasks.keys()) cancel(key)
      if (namespace.dispose) await namespace.dispose()
      return emit({op:'stopped'})
    }
    const signal = { aborted: false }
    tasks.set(key, signal)
    try {
      if (!Object.hasOwn(operations, id)) throw Error('Invalid method')
      const value = await operations[id](input, context(key, signal))
      if (op === 'subscribe') {
        if (!value?.[Symbol.asyncIterator]) throw Error('Invalid stream')
        emit({op:'watching',key})
        for await (const item of value) {
          if (signal.aborted) break
          emit({op:'event',key,value:item})
        }
        if (!signal.aborted) emit({op:'end',key})
      } else if (!signal.aborted) emit({op:'value',key,value})
    } catch {
      if (!signal.aborted) emit({op:'error',key})
    } finally { cancel(key) }
  }
  emit({ op:'ready', ids:registrations })
  return receive
}
`, context)

let receive: ((line: string) => Promise<void>) | undefined
function wake(key: string, ms: number) {
  setTimeout(() => { void receive?.(JSON.stringify({ op: 'result', key, value: null })) }, ms).unref()
}

async function main() {
  for await (const line of lines) {
    if (!receive) {
      const module = new SourceTextModule(JSON.parse(line).source, { context })
      await module.link(() => { throw new Error('External modules are unavailable') })
      await module.evaluate()
      receive = attach(post, wake, module.namespace)
    } else void receive(line).catch(() => process.exit(1))
  }
  process.exit(0)
}
void main().catch(() => process.exit(1))
