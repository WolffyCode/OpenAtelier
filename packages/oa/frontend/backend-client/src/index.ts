/** Browser connection to the current loopback origin. */
import {
  BackendError, capabilities, decode, directArguments, methods, parseBootstrap,
  parseClientFrame, protocol, restoreError, type Backend, type CapabilityTable, type PluginClient,
  type PluginReply, type PluginRequest, type RemoteError, type ServerFrame,
} from '@openatelier/contracts-backend'
import { apiWire } from '@openatelier/contracts-plugin'
import { heartbeat } from './heartbeat.ts'
import { openFiles, type Files } from './files.ts'
import { publicStreams } from './streams.ts'
import { pluginChannel } from './plugins.ts'

/** A single negotiated connection. Reconnection is an explicit application decision. */
export interface BackendConnection {
  readonly build?: string
  readonly updateApi?: string
  readonly backend: Backend
  readonly plugins: PluginClient
  readonly files: Files
  readonly ended: AbortSignal
  /** End observation and reject pending calls without cancelling agent execution. */
  close(): void
}

type Pending = PromiseWithResolvers<unknown> & { method: string }

const local: Record<string, (value: unknown) => unknown> = {
  [methods.bootstrap]: parseBootstrap,
}

function disconnected() {
  return Object.assign(new BackendError('oa:error.disconnected'), { outcome: 'unknown' })
}

function exact(frame: object, ...keys: string[]) {
  if (Object.keys(frame).length !== keys.length || !keys.every(key => Object.hasOwn(frame, key))) {
    throw new BackendError('oa:error.invalid')
  }
}

function failure(error: RemoteError) {
  if (typeof error?.name !== 'string' || typeof error.message !== 'string') throw new BackendError('oa:error.invalid')
  return restoreError(error)
}

function negotiate(socket: WebSocket, table: CapabilityTable): Promise<BackendConnection> {
  const handshake = Promise.withResolvers<BackendConnection>()
  const lifetime = new AbortController()
  const channels = publicStreams(send, () => String(++nextId), table)
  const plugins = pluginChannel(frame => send(frame, true), channels, table)
  const pending = new Map<string, Pending>()
  let probes: ReturnType<typeof heartbeat> | undefined
  let nextId = 0
  const timeout = setTimeout(() => stop(new BackendError('oa:error.timeout')), 10_000)

  function stop(error: Error = probes ? disconnected() : new BackendError('oa:error.offline')) {
    if (lifetime.signal.aborted) return
    clearTimeout(timeout)
    probes?.stop()
    handshake.reject(error)
    for (const request of pending.values()) request.reject(error)
    pending.clear()
    plugins.close(error)
    channels.close(error)
    lifetime.abort(error)
    socket.close()
  }

  function send(input: PluginRequest, plugin: true): void
  function send(input: unknown): void
  function send(input: unknown, plugin = false) {
    if (lifetime.signal.aborted || socket.readyState !== WebSocket.OPEN) throw new BackendError('oa:error.offline')
    const frame = plugin ? input : parseClientFrame(input)
    let text: string
    try { text = JSON.stringify(frame) } catch { throw new BackendError('oa:error.invalid', '参数无法表示为 JSON') }
    try { socket.send(text) } catch {
      stop()
      throw new BackendError('oa:error.offline')
    }
  }

  async function call(method: string, args: unknown[]) {
    const requestId = String(++nextId)
    const row = table[method]
    send({ type: 'oa:call', method, requestId, args: row?.kind === 'pass' ? directArguments(row, args) : args })
    const request = Promise.withResolvers<unknown>()
    pending.set(requestId, { method, ...request })
    return request.promise
  }

  const backend = Object.fromEntries(Object.values(table).map((row) => {
    if (row.kind === 'watch' || row.kind === 'store') return [row.id, (...args: unknown[]) => channels.subscribe(row.id, args)]
    if (row.kind === 'feed') return [row.id, (input: unknown) => channels.subscribe(row.id, input)]
    if (row.kind === 'duplex') return [row.id, (input: unknown) => channels.connect(row.id, input)]
    return [row.id, (...args: unknown[]) => call(row.id, args)]
  })) as Backend
  const files = openFiles(backend, disconnected)

  function ping() {
    try { send({ type: 'oa:ping' }) } catch { stop() }
  }

  function receive(frame: ServerFrame | PluginReply) {
    if (!probes) {
      if (parseClientFrame(frame).type !== 'oa:hello') throw new BackendError('oa:error.invalid')
      clearTimeout(timeout)
      probes = heartbeat(ping, () => stop())
      handshake.resolve({ backend, files, plugins: plugins.client, ended: lifetime.signal, close: () => stop() })
      return
    }
    probes.activity()
    switch (frame.type) {
      case 'oa:pong': return exact(frame, 'type')
      case apiWire.result:
      case apiWire.event:
      case apiWire.end:
        plugins.receive(frame)
        return
      case 'oa:result': {
        const request = pending.get(frame.requestId)
        if (!request || typeof frame.ok !== 'boolean') throw new BackendError('oa:error.invalid')
        if (frame.ok) {
          exact(frame, 'type', 'requestId', 'ok', ...('value' in frame ? ['value'] : []))
          const parse = local[request.method]
          request.resolve(parse ? parse(frame.value) : frame.value)
        } else {
          exact(frame, 'type', 'requestId', 'ok', 'error')
          request.reject(failure(frame.error))
        }
        pending.delete(frame.requestId)
        return
      }
      case 'oa:stream.opened':
        exact(frame, 'type', 'subscriptionId')
        return channels.opened(frame.subscriptionId)
      case 'oa:stream.item':
        exact(frame, 'type', 'subscriptionId', 'item')
        return channels.item(frame.subscriptionId, frame.item)
      case 'oa:stream.end':
        exact(frame, 'type', 'subscriptionId', ...('error' in frame ? ['error'] : []))
        return channels.end(frame.subscriptionId, frame.error === undefined ? undefined : failure(frame.error))
      default:
        throw new BackendError('oa:error.invalid')
    }
  }

  socket.addEventListener('open', () => {
    try {
      send({ type: 'oa:hello', protocol })
    } catch (error) {
      stop()
    }
  })
  socket.addEventListener('message', ({ data }) => {
    if (lifetime.signal.aborted) return
    try {
      if (typeof data !== 'string') throw new BackendError('oa:error.invalid')
      receive(decode(data) as ServerFrame | PluginReply)
    } catch (error) {
      stop(new BackendError('oa:error.invalid'))
    }
  })
  socket.addEventListener('error', () => stop())
  socket.addEventListener('close', (event) => {
    if (event.code === 1008) stop(new BackendError('oa:error.unauthorized'))
    else if (event.code === 1002) stop(new BackendError('oa:error.invalid'))
    else stop()
  })
  return handshake.promise
}

/**
 * Exchange the launch fragment once, or resume the current HttpOnly session.
 * @returns A fresh connection after the server confirms the protocol version.
 */
export async function connectBackend(table: CapabilityTable = capabilities): Promise<BackendConnection> {
  const { origin, hash, hostname, host, protocol: scheme, port, pathname, search } = location
  const launching = hash.startsWith('#oa:access=')
  if (launching) history.replaceState(history.state, '', origin + pathname + search)
  if (scheme !== 'http:' || hostname !== '127.0.0.1') throw new BackendError('oa:error.forbidden')
  const path = '/oa:wire/' + (port || '80')
  const headers = new Headers()
  if (launching) {
    const key = hash.slice('#oa:access='.length)
    if (!/^[\w-]{43}$/.test(key)) throw new BackendError('oa:error.unauthorized')
    headers.set('Authorization', 'Bearer ' + key)
  }
  let response: Response
  try {
    response = await fetch(origin + path, {
      method: 'POST', headers, mode: 'same-origin', credentials: 'same-origin',
      cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(10_000),
    })
  } catch (error) {
    throw new BackendError('oa:error.offline')
  }
  if (response.status === 401) throw new BackendError('oa:error.unauthorized')
  if (response.status === 403) throw new BackendError('oa:error.forbidden')
  if (response.status >= 400 && response.status < 500) throw new BackendError('oa:error.rejected')
  if (response.status !== 204) throw new BackendError('oa:error.unavailable')
  const build = response.headers.get('X-OpenAtelier-Build')
  const updateApi = response.headers.get('X-OpenAtelier-Update')
  const client = await negotiate(new WebSocket('ws://' + host + path), table)
  return { ...client, ...build && { build }, ...updateApi && { updateApi } }
}

export { openManagement } from './management.ts'

export { LayoutRecords } from './records.ts'
export { PreferenceRecords } from './preferences.ts'
export type { Files } from './files.ts'
export { LastView } from './last-view.ts'
