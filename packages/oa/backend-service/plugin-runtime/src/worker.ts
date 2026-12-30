/** This executable loads one explicitly approved in-memory module. It has no host filesystem or package resolver. */
import { createInterface } from 'node:readline'
import { createContext, runInContext, SourceTextModule } from 'node:vm'

const context = createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } })
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
const maximum = 1024 * 1024
let queuedBytes = 0
function post(line: string, control: boolean) {
  if (typeof line !== 'string') process.exit(1)
  const packet = Buffer.from(line + '\n')
  if (packet.length > maximum || !control && queuedBytes + packet.length > 4 * maximum) return false
  queuedBytes += packet.length
  process.stdout.write(packet, () => { queuedBytes -= packet.length })
  return true
}

// Construct every value passed to plugin code in its own realm. Only JSON strings cross the boundary.
const attach = runInContext(`
(post, wake, namespace, unpack) => {
  const operations = namespace.default
  const failures = new WeakMap()
  function restore(fields) {
    const error = new Error(fields.message)
    for (const [name, field] of Object.entries(fields)) {
      const nested = name === 'cause' && field && typeof field === 'object' && 'message' in field
      Object.defineProperty(error, name, {
        value: nested ? restore(field) : field, enumerable:true, writable:true, configurable:true
      })
    }
    failures.set(error, fields)
    return error
  }
  const overflow = {name:'Error', code:'oa:error.overflow', message:'Plugin transport overflow'}
  const control = data => post(JSON.stringify(data), true)
  function emit(data) {
    if (!post(JSON.stringify(data), false)) throw restore(overflow)
  }
  function args(input) {
    if (!Array.isArray(input)) return input
    let end = input.length
    while (end && input[end-1] === undefined) end--
    for (let i = 0; i < end; i++) {
      if (input[i] === undefined) throw restore({name:'Error',code:'oa:error.invalid',message:'undefined argument at index ' + i})
    }
    return input.slice(0, end)
  }
  const registrations = Object.keys(operations)
  if (registrations.some(k => typeof operations[k] !== 'function')) throw Error('Invalid exports')
  const tasks = new Map()
  const callbacks = new Map()
  let counter = 0
  const fresh = () => String(++counter)
  function request(message) {
    return new Promise((resolve, reject) => {
      emit(message)
      callbacks.set(message.key, { owner:message.owner, resolve, reject })
    })
  }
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
      async invoke(id, input) {
        return request({ op:'invoke', key:fresh(), owner, id, input:args(input) })
      },
      async *subscribe(id, input) {
        const key = fresh()
        try {
          let first = true
          while (!signal.aborted) {
            const item = await request(first ? { op:'subscribe', key, owner, id, input:args(input) } : { op:'next', key, owner })
            first = false
            if (item.done) return
            yield item.value
          }
        } finally {
          callbacks.delete(key)
          control({ op:'release', key, owner })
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
    if (op === 'ping') return control({op:'pong'})
    if (op === 'result') {
      const callback = callbacks.get(key)
      if (!callback) return
      callbacks.delete(key)
      if (message.error) callback.reject(restore(message.error))
      else callback.resolve(unpack(message.value, restore))
      return
    }
    if (op === 'cancel') return cancel(key)
    if (op === 'stop') {
      for (const key of tasks.keys()) cancel(key)
      if (namespace.dispose) await namespace.dispose()
      return control({op:'stopped'})
    }
    const signal = { aborted: false }
    tasks.set(key, signal)
    try {
      if (!Object.hasOwn(operations, id)) throw Error('Invalid method')
      const value = await operations[id](input, context(key, signal))
      if (op === 'subscribe') {
        if (!value?.[Symbol.asyncIterator]) throw Error('Invalid stream')
        control({op:'watching',key})
        for await (const item of value) {
          if (signal.aborted) break
          emit({op:'event',key,value:item})
        }
        if (!signal.aborted) control({op:'end',key})
      } else if (!signal.aborted) emit({op:'value',key,value})
    } catch (error) {
      if (!signal.aborted && !post(JSON.stringify({op:'error', key, error:failures.get(error)}), false)) {
        control({op:'error', key, error:overflow})
      }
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
      const { source, unpack } = JSON.parse(line)
      const module = new SourceTextModule(source, { context })
      await module.link(() => { throw new Error('External modules are unavailable') })
      await module.evaluate()
      receive = attach(post, wake, module.namespace, runInContext('(' + unpack + ')', context))
    } else void receive(line).catch(() => process.exit(1))
  }
  process.exit(0)
}
void main().catch(() => process.exit(1))
