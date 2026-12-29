/** One authenticated socket owns its request IDs, cancellation signal and observations. */
import { WebSocket } from 'ws'
import {
  BackendError, parseClientFrame, publicError, pluginRequest,
  type CallFrame, type OpenFrame, type PluginReply, type PluginRequest, type PublicError, type ServerFrame,
} from '@openatelier/contracts-backend'
import { parseArguments } from '@openatelier/contracts-backend/arguments'
import { apiWire, type Json } from '@openatelier/contracts-plugin'
import { pluginPeer } from './plugin-peer.ts'
import type { PluginService } from './plugins.ts'
import { PeerAccess, type Access } from './access.ts'

type Envelope = ReturnType<typeof parseClientFrame>
type Call = Extract<Envelope, { type: 'oa:call' }>
type Opening = Extract<Envelope, { type: 'oa:stream.open' }>
interface Stream {
  controller: AbortController
  release?(): void | Promise<void>
  receive?(value: Json): void
  ack?(): void
}

export function servePeer(ws: WebSocket, access: Access, expires: number, plugins?: PluginService) {
  const rights = new PeerAccess(access)
  const lifetime = new AbortController()
  const channel = pluginPeer(plugins, emit, lifetime.signal)
  const ids = new Set<string>()
  const streams = new Map<string, Stream>()
  const releasing = new Set<Promise<void>>()
  let calls = 0
  let ready = false
  const hello = setTimeout(() => disconnect(1002), 10_000)
  const expiry = setTimeout(() => disconnect(1008), Math.max(0, expires - Date.now()))

  function disconnect(code?: number) {
    if (lifetime.signal.aborted) return
    lifetime.abort()
    clearTimeout(hello)
    clearTimeout(expiry)
    for (const id of streams.keys()) finish(id)
    if (code) ws.close(code)
    else ws.terminate()
  }

  function emit(frame: ServerFrame | PluginReply, watch = false) {
    if (lifetime.signal.aborted || ws.readyState !== WebSocket.OPEN) return
    const text = JSON.stringify(frame)
    const buffered = Buffer.byteLength(text) + ws.bufferedAmount
    if (buffered > 64 * 1024 * 1024) {
      disconnect()
      return
    }
    if (watch && buffered > 4 * 1024 * 1024) throw new BackendError('oa:error.overflow')
    ws.send(text, (error) => {
      if (error) disconnect()
    })
  }

  function finish(id: string, error?: PublicError) {
    const stream = streams.get(id)
    if (!stream) return
    streams.delete(id)
    stream.controller.abort()
    const done = Promise.resolve().then(() => stream.release?.()).catch((reason) => {
      error ??= publicError(reason)
    }).then(() => {
      ids.delete(id)
      emit({ type: 'oa:stream.end', subscriptionId: id, error })
    }).finally(() => releasing.delete(done))
    releasing.add(done)
    return done
  }

  async function observe(frame: Opening, stream: Stream) {
    const { subscriptionId, method, args } = frame
    const signal = stream.controller.signal
    const row = access.table.get(method)
    if (row?.kind !== 'watch' && plugins) {
      if (!Array.isArray(args) || args.length > 1) throw new BackendError('oa:error.invalid')
      const input = args.length ? args[0] : {}
      if (row?.kind === 'duplex') {
        const port = plugins.connect(method, input, frame.pluginId, signal, {
          send(item) { emit({ type: 'oa:stream.item', subscriptionId, item }) },
          end(error) { finish(subscriptionId, error && publicError(error)) },
          get buffered() { return ws.bufferedAmount },
        }, async () => finish(subscriptionId, publicError(new BackendError('oa:error.forbidden'))))
        stream.release = () => port.closed()
        stream.receive = value => port.receive(value)
        if (!signal.aborted) emit({ type: 'oa:stream.opened', subscriptionId })
        return
      }
      const feed = plugins.subscribe(method, input, frame.pluginId)
      stream.ack = feed.ack
      stream.release = () => feed.release()
      for await (const item of feed) {
        if (signal.aborted) return
        emit({ type: 'oa:stream.item', subscriptionId, item })
      }
    } else {
      const watch = await rights.observe({ ...frame, args: parseArguments(method as OpenFrame['method'], args) } as OpenFrame,
        signal, item => emit({ type: 'oa:stream.item', subscriptionId, item }, true))
      if (signal.aborted) return watch.release()
      stream.release = watch.release
      await watch.run()
    }
    finish(subscriptionId)
  }

  function write(id: string, value: unknown) {
    const stream = streams.get(id)
    if (!stream) return
    try {
      if (!stream.receive) throw new BackendError('oa:error.conflict')
      stream.receive(value as Json)
    } catch (error) { finish(id, publicError(error)) }
  }

  async function dispatch(frame: Call | PluginRequest, id: string) {
    const once = frame.type === 'oa:call' || frame.type === apiWire.list || frame.type === apiWire.invoke
    if (once) calls++
    try {
      if (once && calls > 64) throw new BackendError('oa:error.overflow', 'Concurrent call limit reached')
      if (frame.type !== 'oa:call') return await channel.receive(frame)
      const method = frame.method as CallFrame['method']
      const args = parseArguments(method, frame.args)
      const value = await rights.call({ ...frame, method, args } as CallFrame, lifetime.signal)
      emit({ type: 'oa:result', requestId: id, ok: true, value })
    } catch (reason) {
      const error = publicError(reason)
      if (frame.type === 'oa:call') emit({ type: 'oa:result', requestId: id, ok: false, error })
      else emit({ type: apiWire.end, key: id, error })
    } finally {
      if (once) calls--
      ids.delete(id)
    }
  }

  function receive(input: unknown) {
    if (ready && input && typeof input === 'object' && 'type' in input &&
        typeof input.type === 'string' && input.type.startsWith('oa:api.')) {
      const plugin = pluginRequest(input)
      if (plugin.type === apiWire.release) return void channel.receive(plugin)
      if (ids.has(plugin.key)) return disconnect(1002)
      ids.add(plugin.key)
      return void dispatch(plugin, plugin.key)
    }
    const frame = parseClientFrame(input)
    if (frame.type === 'oa:hello') {
      if (ready) return disconnect(1002)
      clearTimeout(hello)
      ready = true
      return emit(frame)
    }
    if (!ready) return disconnect(1002)
    if (frame.type === 'oa:stream.close') return finish(frame.subscriptionId)
    if (frame.type === 'oa:stream.ack') return streams.get(frame.subscriptionId)?.ack?.()
    if (frame.type === 'oa:stream.send') return write(frame.subscriptionId, frame.value)
    const id = frame.type === 'oa:call' ? frame.requestId : frame.subscriptionId
    if (ids.has(id)) return disconnect(1002)
    const row = access.table.get(frame.method)
    if (!row || (row.kind === 'own') !== (frame.type === 'oa:call')) return disconnect(1002)
    if ('api' in row && (!plugins || frame.type === 'oa:call')) return disconnect(1002)
    ids.add(id)
    if (frame.type === 'oa:call') return void dispatch(frame, id)
    const stream = { controller: new AbortController() }
    streams.set(id, stream)
    void observe(frame, stream).catch(error => finish(id, publicError(error)))
  }

  ws.on('error', () => disconnect())
  ws.on('close', () => disconnect())
  ws.on('message', (data, binary) => {
    if (lifetime.signal.aborted || ws.readyState !== WebSocket.OPEN) return
    if (Date.now() >= expires) return disconnect(1008)
    if (binary) return disconnect(1002)
    try { receive(JSON.parse(data.toString())) } catch (error) { disconnect(1002) }
  })

  return async () => {
    disconnect()
    ws.terminate()
    await Promise.all([channel.close(), ...releasing])
  }
}
