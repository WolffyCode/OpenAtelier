/** One revocable, explicitly granted plugin backend per Node process. */
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  BackendError, PluginFeed, remoteError, restoreError, type PluginLaunch, type PluginProcess, type PluginStream,
} from '@openatelier/contracts-backend'
import type { Json } from '@openatelier/contracts-plugin'

type Task = {
  watching?: boolean
  timer?: ReturnType<typeof setTimeout>
  job?: PromiseWithResolvers<Json | undefined>
  feed?: PluginFeed<Json>
}
type Fault = Parameters<PluginLaunch['failed']>[0]
const deadline = 5000
const maximum = 1024 * 1024

/** @param options Approved bytes and grant-scoped gateway connection.
 * @returns Only after the module declares every authorized handler and no other handler.
 */
export async function launchPlugin(options: PluginLaunch): Promise<PluginProcess> {
  const worker = fileURLToPath(new URL('../lib/worker.js', import.meta.url))
  const child = spawn(process.execPath, [
    '--permission', '--no-addons', '--disable-proto=throw', '--disallow-code-generation-from-strings',
    '--max-old-space-size=64', '--experimental-vm-modules', worker,
  ], { cwd: '/', env: {}, stdio: ['pipe', 'pipe', 'ignore'] })
  const ready = Promise.withResolvers<void>()
  const exited = Promise.withResolvers<void>()
  const tasks = new Map<string, Task>()
  const nested = new Map<string, { owner: string; stream: PluginStream<Json>; reader: AsyncIterator<Json> }>()
  const active = new Map<string, string>()
  let queuedBytes = 0
  let next = 0
  let started = false
  let closing = false
  let ping = Date.now()
  const timer = setTimeout(() => fail('timeout'), deadline)
  const heartbeat = setInterval(() => {
    if (Date.now() - ping > deadline) fail('timeout')
    else if (started) control({ op: 'ping' })
  }, 1000)

  function release(key: string) {
    const sub = nested.get(key)
    nested.delete(key)
    void sub?.stream.release().catch(() => console.error('Unable to release plugin subscription'))
  }

  function finish(key: string, error?: Error) {
    const task = tasks.get(key)
    if (!task) return
    tasks.delete(key)
    for (const [request, owner] of active) if (owner === key) active.delete(request)
    clearTimeout(task.timer)
    for (const [childKey, sub] of nested) if (sub.owner === key) release(childKey)
    if (error) task.job?.reject(error)
    task.feed?.end(error)
  }

  function stop(reason?: Fault) {
    if (closing) return
    closing = true
    clearTimeout(timer)
    clearInterval(heartbeat)
    const error = new BackendError(reason === 'timeout' ? 'oa:error.timeout' : 'oa:error.unavailable')
    ready.reject(error)
    for (const key of tasks.keys()) finish(key, error)
    for (const key of nested.keys()) release(key)
    if (reason && started) options.failed(reason)
  }

  function fail(reason: Fault) {
    if (closing) return
    stop(reason)
    child.kill('SIGKILL')
  }

  function write(payload: object, control = false) {
    const line = Buffer.from(JSON.stringify(payload) + '\n')
    if (line.length > maximum || !control && queuedBytes + line.length > 4 * maximum) return false
    queuedBytes += line.length
    child.stdin.write(line, () => { queuedBytes -= line.length })
    return true
  }

  // Heartbeats, cancellation and overflow replies must get through a full data queue.
  function control(payload: object) {
    if (!closing) write(payload, true)
  }

  function overflow(key: string) {
    control({ op: 'result', key, error: remoteError(new BackendError('oa:error.overflow')) })
  }

  function start(key: string, task: Task, payload: object) {
    tasks.set(key, task)
    if (!write(payload)) return finish(key, new BackendError('oa:error.overflow'))
    task.timer = setTimeout(() => fail('timeout'), deadline)
  }

  async function callback(op: string, key: string, owner: string, id: string, input?: Json) {
    const task = tasks.get(owner)
    if (!task) return
    if (active.has(key)) return fail('invalid')
    if (active.size >= 64 || nested.size >= 64 && op === 'subscribe') return overflow(key)
    active.set(key, owner)
    clearTimeout(task.timer)
    try {
      let result: object
      try {
        const value = op === 'invoke' ? await options.service.invoke(id, input)
          : await read(op, key, owner, id, input)
        result = { op: 'result', key, value }
      } catch (error) {
        result = { op: 'result', key, error: remoteError(error) }
      }
      if (active.get(key) === owner && !write(result)) {
        release(key)
        overflow(key)
      }
    } finally {
      if (active.get(key) === owner) active.delete(key)
      if (tasks.has(owner) && !task.watching && !Array.from(active.values()).includes(owner)) {
        task.timer = setTimeout(() => fail('timeout'), deadline)
      }
    }
  }

  function read(op: string, key: string, owner: string, id: string, input?: Json) {
    if (op === 'subscribe') {
      if (nested.has(key)) return fail('invalid')
      const stream = options.service.subscribe(id, input)
      nested.set(key, { owner, stream, reader: stream[Symbol.asyncIterator]() })
    }
    const childStream = nested.get(key)
    if (!childStream || childStream.owner !== owner) return fail('invalid')
    return childStream.reader.next()
  }

  function receive(line: string) {
    const message = JSON.parse(line)
    const { op, key, owner, id, input, value } = message
    if (closing) {
      if (op === 'stopped') child.stdin.end()
      return
    }
    if (!started) {
      const expected = options.manifest.apis.map(api => api.id).sort()
      if (op !== 'ready' || !Array.isArray(message.ids) || JSON.stringify(message.ids.sort()) !== JSON.stringify(expected)) {
        return fail('invalid')
      }
      clearTimeout(timer)
      ping = Date.now()
      started = true
      ready.resolve()
      return
    }
    if (op === 'pong') { ping = Date.now(); return }
    if (typeof key !== 'string') return fail('invalid')
    if (op === 'invoke' || op === 'subscribe' || op === 'next') {
      void callback(op, key, owner, id, input)
      return
    }
    if (op === 'release') {
      if (nested.get(key)?.owner === owner) release(key)
      return
    }
    const task = tasks.get(key)
    if (!task) return
    if (op === 'error') return finish(key, message.error ? restoreError(message.error) : new BackendError('oa:error.rejected'))
    if (op === 'watching' && task.feed) {
      task.watching = true
      return clearTimeout(task.timer)
    }
    if (op === 'end' && task.feed) return finish(key)
    if (op === 'event' && task.feed) return task.feed.push(value)
    if (op === 'value' && task.job) {
      task.job.resolve(value)
      return finish(key)
    }
    fail('invalid')
  }

  let buffer = ''
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk
    try {
      for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
        if (end > maximum) return fail('invalid')
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + 1)
        receive(line)
      }
      if (buffer.length > maximum) fail('invalid')
    } catch { fail('invalid') }
  })
  child.stdin.on('error', () => fail('crash'))
  child.stdout.on('error', () => fail('crash'))
  child.on('error', () => fail('crash'))
  child.once('close', () => { stop('crash'); exited.resolve() })
  if (!write({ source: options.source })) fail('invalid')
  try { await ready.promise } catch (error) { await exited.promise; throw error }
  if (closing) throw new BackendError('oa:error.unavailable')

  function allocate() {
    if (closing) throw new BackendError('oa:error.unavailable')
    if (tasks.size >= 64) throw new BackendError('oa:error.overflow')
    return String(++next)
  }

  return {
    async invoke(id, input) {
      const key = allocate()
      const job = Promise.withResolvers<Json | undefined>()
      start(key, { job }, { op: 'invoke', key, id, input })
      return job.promise
    },
    subscribe(id, input) {
      const key = allocate()
      const feed = new PluginFeed<Json>(() => {
        if (!tasks.has(key)) return
        finish(key)
        control({ op: 'cancel', key })
      })
      start(key, { feed }, { op: 'subscribe', key, id, input })
      return feed
    },
    async close() {
      if (!closing) {
        control({ op: 'stop' })
        stop()
        const hard = setTimeout(() => child.kill('SIGKILL'), 500)
        try { await exited.promise } finally { clearTimeout(hard) }
      } else await exited.promise
    },
  }
}
