/** Browser connection to the current loopback origin. */
import {
  BackendError, capabilities, isWrite, methods, parseAgentHistory, parseLayoutSnapshot, parseBootstrap,
  parseClientFrame, protocol, publicError,
  type Args, type Backend, type TimelineItem, type CallMethod, type PublicError, type Result, type ServerFrame,
} from '@openatelier/contracts-backend'
import { publicStreams } from './streams.ts'
import { apiWire } from '@openatelier/contracts-plugin'
import type { PluginClient, PluginReply, PluginRequest } from '@openatelier/contracts-backend'
import { pluginChannel } from './plugins.ts'
import { Observation } from './watch.ts'

/** A single negotiated connection. Reconnection is an explicit application decision. */
export interface BackendConnection {
  readonly backend: Backend
  readonly plugins: PluginClient
  readonly ended: AbortSignal
  /** End observation and reject pending calls without cancelling agent execution. */
  close(): void
}

type Pending = {
  method: CallMethod
  resolve(value: unknown): void
  reject(error: BackendError): void
  timer: ReturnType<typeof setTimeout>
}

function exact(frame: object, ...keys: string[]) {
  if (Object.keys(frame).length !== keys.length || !keys.every(key => Object.hasOwn(frame, key))) {
    throw new BackendError('oa:error.invalid')
  }
}

function failure(error: PublicError) {
  exact(error, 'code', 'message')
  const result = new BackendError(error.code, error.message)
  if (typeof error.message !== 'string' || publicError(result).code !== error.code) {
    throw new BackendError('oa:error.invalid')
  }
  return result
}

function negotiate(socket: WebSocket): Promise<BackendConnection> {
  const encoder = new TextEncoder()
  const handshake = Promise.withResolvers<BackendConnection>()
  const lifetime = new AbortController()
  const channels = publicStreams(send, () => String(++nextId))
  const plugins = pluginChannel(frame => send(frame, true), channels)
  const pending = new Map<string, Pending>()
  const streams = new Map<string, Observation>()
  let ready = false
  let nextId = 0
  const timeout = setTimeout(() => stop(new BackendError('oa:error.timeout')), 10_000)

  function stop(error = new BackendError('oa:error.offline')) {
    if (lifetime.signal.aborted) return
    clearTimeout(timeout)
    lifetime.abort(error)
    handshake.reject(error)
    for (const request of pending.values()) {
      clearTimeout(request.timer)
      request.reject(isWrite(request.method) ? new BackendError('oa:error.unconfirmed') : error)
    }
    pending.clear()
    plugins.close()
    channels.close(error)
    for (const stream of streams.values()) stream.end(error)
    streams.clear()
    socket.close()
  }

  function send(input: PluginRequest, plugin: true): void
  function send(input: unknown): void
  function send(input: unknown, plugin = false) {
    const text = JSON.stringify(plugin ? input : parseClientFrame(input))
    if (encoder.encode(text).byteLength > 8 * 1024 * 1024) throw new BackendError('oa:error.overflow')
    if (lifetime.signal.aborted || socket.readyState !== WebSocket.OPEN) throw new BackendError('oa:error.offline')
    if (socket.bufferedAmount > 8 * 1024 * 1024) throw new BackendError('oa:error.overflow')
    try {
      socket.send(text)
    } catch (error) {
      stop()
      throw new BackendError('oa:error.offline')
    }
  }

  async function call<M extends CallMethod>(method: M, args: Args<M>): Promise<Result<M>> {
    const requestId = String(++nextId)
    send({ type: 'oa:call', method, requestId, args })
    return new Promise<Result<M>>((resolve, reject) => {
      pending.set(requestId, {
        method,
        resolve: value => resolve(value as Result<M>),
        reject,
        timer: setTimeout(() => stop(new BackendError('oa:error.timeout')), 60_000),
      })
    })
  }

  function observe(ids: [string], options?: Args<typeof methods.watch>[1]) {
    const subscriptionId = String(++nextId)
    const args = options === undefined ? [ids] : [ids, options]
    send({ type: 'oa:stream.open', method: methods.watch, subscriptionId, args })
    const stream = new Observation(subscriptionId, ids[0], () => {
      streams.delete(subscriptionId)
      try {
        send({ type: 'oa:stream.close', subscriptionId })
      } catch (error) {
        stop()
      }
    })
    streams.set(subscriptionId, stream)
    return stream
  }

  const backend = {} as Backend
  for (const [name, row] of Object.entries(capabilities)) {
    Object.defineProperty(backend, name, { enumerable: true, value:
      row.kind === 'watch' ? observe : (...args: Args<CallMethod>) => call(name as CallMethod, args),
    })
  }

  function receive(frame: ServerFrame | PluginReply, text: string) {
    if (!ready) {
      if (parseClientFrame(frame).type !== 'oa:hello') throw new BackendError('oa:error.invalid')
      ready = true
      clearTimeout(timeout)
      handshake.resolve({ backend, plugins: plugins.client, ended: lifetime.signal, close: () => stop() })
      return
    }
    switch (frame.type) {
      case apiWire.result:
      case apiWire.event:
      case apiWire.end:
        if (frame.type === apiWire.end && frame.error) failure(frame.error)
        plugins.receive(frame)
        return
      case 'oa:result': {
        const request = pending.get(frame.requestId)
        if (!request || typeof frame.ok !== 'boolean') throw new BackendError('oa:error.invalid')
        if (frame.ok) {
          exact(frame, 'type', 'requestId', 'ok', 'value')
          if (request.method === methods.cancel) {
            if (frame.value !== null) throw new BackendError('oa:error.invalid')
            request.resolve(undefined)
          } else if (request.method === methods.bootstrap) {
            request.resolve(parseBootstrap(frame.value))
          } else if (request.method === methods.loadLayout || request.method === methods.saveLayout) {
            request.resolve(parseLayoutSnapshot(frame.value))
          } else if (request.method === methods.history) {
            request.resolve(parseAgentHistory(frame.value))
          } else {
            if (typeof frame.value !== 'object' || Array.isArray(frame.value)
              || (frame.value === null && request.method !== methods.get)) throw new BackendError('oa:error.invalid')
            request.resolve(frame.value)
          }
        } else {
          exact(frame, 'type', 'requestId', 'ok', 'error')
          request.reject(failure(frame.error))
        }
        clearTimeout(request.timer)
        pending.delete(frame.requestId)
        return
      }
      case 'oa:stream.opened':
        exact(frame, 'type', 'subscriptionId')
        channels.opened(frame.subscriptionId)
        return
      case 'oa:stream.item':
        exact(frame, 'type', 'subscriptionId', 'item')
        if (channels.item(frame.subscriptionId, frame.item) || !streams.has(frame.subscriptionId)) return
        exact(frame.item as object, 'kind', 'value')
        streams.get(frame.subscriptionId)?.push(frame.item as TimelineItem, encoder.encode(text).byteLength)
        return
      case 'oa:stream.end':
        if (frame.error === undefined) exact(frame, 'type', 'subscriptionId')
        else exact(frame, 'type', 'subscriptionId', 'error')
        const error = frame.error === undefined ? undefined : failure(frame.error)
        channels.end(frame.subscriptionId, error)
        streams.get(frame.subscriptionId)?.end(error)
        streams.delete(frame.subscriptionId)
        return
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
      receive(JSON.parse(data), data)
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
export async function connectBackend(): Promise<BackendConnection> {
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
  if (response.status === 401 || response.status === 403) throw new BackendError('oa:error.unauthorized')
  if (response.status !== 204) throw new BackendError('oa:error.unavailable')
  return negotiate(new WebSocket('ws://' + host + path))
}

export { openManagement } from './management.ts'
