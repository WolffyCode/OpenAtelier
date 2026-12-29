/** One authenticated socket owns its request IDs, cancellation signal and observations. */
import { WebSocket } from 'ws'
import {
  BackendError, methods, parseClientFrame, publicError, timelineFrame, pluginRequest, type PluginReply,
  type CallFrame, type ClientFrame, type OpenFrame, type PublicError, type ServerFrame, type TimelineWatch,
} from '@openatelier/contracts-backend'
import { apiWire } from '@openatelier/contracts-plugin'
import { pluginPeer } from './plugin-peer.ts'
import type { PluginService } from './plugins.ts'
import { PeerAccess, type Access } from './access.ts'

interface Stream {
  watch?: TimelineWatch
  controller: AbortController
}

/**
 * @param ws - Authenticated connection before protocol negotiation.
 * @param access - Shared backend scope.
 * @param expires - Absolute session expiry in milliseconds.
 * @returns An idempotent disposer that awaits all owned releases.
 */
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

  function emit(frame: ServerFrame | PluginReply) {
    if (lifetime.signal.aborted || ws.readyState !== WebSocket.OPEN) return
    const text = JSON.stringify(frame)
    const bytes = Buffer.byteLength(text)
    if (frame.type === 'oa:stream.item' && bytes + ws.bufferedAmount > 4 * 1024 * 1024) {
      throw new BackendError('oa:error.overflow')
    }
    if (bytes + ws.bufferedAmount > 32 * 1024 * 1024) return disconnect()
    ws.send(text, (error) => {
      if (error) disconnect()
    })
  }

  function overflow(frame: CallFrame | OpenFrame, message: string) {
    const error = publicError(new BackendError('oa:error.overflow', message))
    if (frame.type === 'oa:call') {
      emit({ type: 'oa:result', requestId: frame.requestId, ok: false, error })
    } else {
      emit({ type: 'oa:stream.end', subscriptionId: frame.subscriptionId, error })
    }
  }

  function finish(id: string, error?: PublicError) {
    const stream = streams.get(id)
    if (!stream) return
    streams.delete(id)
    stream.controller.abort()
    const done = Promise.resolve().then(() => stream.watch?.release()).catch((reason) => {
      error ??= publicError(reason)
    }).then(() => {
      emit({ type: 'oa:stream.end', subscriptionId: id, error })
    }).finally(() => releasing.delete(done))
    releasing.add(done)
  }

  async function observe(frame: OpenFrame) {
    if (streams.size + releasing.size >= 32) return overflow(frame, 'Concurrent observation limit reached')
    const id = frame.subscriptionId
    const [[agentId]] = frame.args
    const stream: Stream = { controller: new AbortController() }
    streams.set(id, stream)
    try {
      await rights.authorize(frame, stream.controller.signal)
      if (stream.controller.signal.aborted) return
      stream.watch = access.backend[methods.watch](...frame.args)
      let snapshot = false
      for await (const item of stream.watch) {
        if (stream.controller.signal.aborted) return
        if (item.kind === 'oa:snapshot') {
          const agent = item.value.agents?.[agentId]
          if (agent) access.verify(agentId, agent)
          snapshot = true
        }
        if (!snapshot) throw new BackendError('oa:error.invalid')
        emit(timelineFrame(id, agentId, item))
      }
      if (!snapshot) throw new BackendError('oa:error.offline')
      finish(id)
    } catch (error) {
      finish(id, publicError(error))
    }
  }

  async function call(frame: CallFrame) {
    if (calls >= 64) return overflow(frame, 'Concurrent call limit reached')
    const { requestId } = frame
    calls++
    try {
      const value = await rights.call(frame, lifetime.signal)
      emit({ type: 'oa:result', requestId, ok: true, value })
    } catch (error) {
      emit({ type: 'oa:result', requestId, ok: false, error: publicError(error) })
    } finally {
      calls--
    }
  }

  ws.on('error', () => disconnect())
  ws.on('close', () => disconnect())
  ws.on('message', (data, binary) => {
    if (lifetime.signal.aborted || ws.readyState !== WebSocket.OPEN) return
    if (Date.now() >= expires) return disconnect(1008)
    if (binary) return disconnect(1002)
    let frame: ClientFrame
    try {
      const input = JSON.parse(data.toString())
      if (ready && typeof input?.type === 'string' && input.type.startsWith('oa:api.')) {
        const plugin = pluginRequest(input)
        if (plugin.type !== apiWire.release) {
          if (ids.has(plugin.key) || ids.size >= 65_536) return disconnect(1002)
          ids.add(plugin.key)
        }
        void channel.receive(plugin)
        return
      }
      frame = parseClientFrame(input)
    } catch (error) {
      return disconnect(1002)
    }
    if (frame.type === 'oa:hello') {
      if (ready) return disconnect(1002)
      clearTimeout(hello)
      ready = true
      return emit(frame)
    }
    if (!ready) return disconnect(1002)
    if (frame.type === 'oa:stream.close') return finish(frame.subscriptionId)
    const id = frame.type === 'oa:call' ? frame.requestId : frame.subscriptionId
    if (ids.has(id)) return disconnect(1002)
    if (ids.size >= 65_536) return overflow(frame, 'Connection ID limit reached. Reconnect to continue.')
    ids.add(id)
    if (frame.type === 'oa:call') void call(frame)
    else void observe(frame)
  })

  return async () => {
    disconnect()
    ws.terminate()
    await Promise.all([channel.close(), ...releasing])
  }
}
