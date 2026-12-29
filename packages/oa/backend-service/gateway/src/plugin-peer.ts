/** Plugin traffic stays on the same negotiated socket and shares its lifetime. */
import {
  BackendError, publicError, type PluginRequest, type PluginReply, type PluginStream,
} from '@openatelier/contracts-backend'
import { apiWire, type Json } from '@openatelier/contracts-plugin'
import type { PluginService } from './plugins.ts'

export function pluginPeer(service: PluginService | undefined, emit: (reply: PluginReply) => void, signal: AbortSignal) {
  const streams = new Map<string, PluginStream<unknown>>()
  let calls = 0
  async function receive(frame: PluginRequest) {
    const { key, type } = frame
    if (type === apiWire.release) {
      const stream = streams.get(key)
      streams.delete(key)
      await stream?.release()
      return
    }
    try {
      if (!service) throw new BackendError('oa:error.unsupported')
      if (frame.type === apiWire.list || frame.type === apiWire.invoke) {
        if (calls >= 64) throw new BackendError('oa:error.overflow')
        calls++
        try {
          const value = frame.type === apiWire.list ? await service.list() : await service.invoke(frame.id, frame.input)
          emit({ type: apiWire.result, key, value })
        } finally { calls-- }
      } else {
        if (streams.size >= 32) throw new BackendError('oa:error.overflow')
        const stream = frame.type === apiWire.changes ? service.changes() : service.subscribe(frame.id, frame.input as Json)
        streams.set(key, stream)
        try {
          for await (const value of stream) {
            if (signal.aborted || !streams.has(key)) break
            emit({ type: apiWire.event, key, value })
          }
          emit({ type: apiWire.end, key })
        } finally {
          streams.delete(key)
          await stream.release()
        }
      }
    } catch (error) {
      emit({ type: apiWire.end, key, error: publicError(error) })
    }
  }
  async function close() {
    const released = Array.from(streams.values(), stream => stream.release())
    streams.clear()
    await Promise.allSettled(released)
  }
  return { receive, close }
}
