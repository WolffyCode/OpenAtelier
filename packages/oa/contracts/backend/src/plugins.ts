/** Business operations share the authenticated channel with conversations. */
import { z } from 'zod'
import { apiWire, type Json, type PluginCatalog } from '@openatelier/contracts-plugin'
import { BackendError, type RemoteError } from './errors.ts'

export interface PluginStream<T> extends AsyncIterable<T> {
  /** Revoke this subscription without affecting the owning plugin. */
  release(): Promise<void>
}

export interface PluginDuplex<In, Out> extends PluginStream<Out> {
  readonly opened: Promise<void>
  send(value: In): void
}

export interface PluginClient {
  catalog(): Promise<PluginCatalog>
  /** Each subscription starts with a complete snapshot and follows changes in revision order. */
  changes(): PluginStream<PluginCatalog>
  invoke(id: string, input?: unknown, pluginId?: string): Promise<Json | undefined>
  subscribe(id: string, input?: unknown, pluginId?: string): PluginStream<Json>
  connect(id: string, input?: unknown, pluginId?: string): PluginDuplex<Json, Json>
}

const key = z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/)
const id = z.string().min(4).max(256).startsWith('oa:')
const endpoint = { key, id, pluginId: id.optional(), input: z.unknown().refine(value => value !== undefined) }
const request = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal(apiWire.list), key }),
  z.strictObject({ type: z.literal(apiWire.changes), key }),
  z.strictObject({ type: z.literal(apiWire.invoke), ...endpoint }),
  z.strictObject({ type: z.literal(apiWire.release), key }),
])

export type PluginRequest = z.infer<typeof request>
export type PluginReply =
  | { type: typeof apiWire.result | typeof apiWire.event; key: string; value: unknown }
  | { type: typeof apiWire.end; key: string; error?: RemoteError }

/** Parse the bounded envelope. Only the service holding the active API declaration validates arguments. */
export function pluginRequest(value: unknown): PluginRequest {
  const parsed = request.safeParse(value)
  if (!parsed.success) throw new BackendError('oa:error.invalid')
  return parsed.data
}

type Delivery = 'bounded' | 'feed' | 'ordered' | 'watch'

/** Single-reader delivery. Catalog and user process streams retain their bounded queue. */
export class PluginFeed<T> implements PluginStream<T>, AsyncIterator<T> {
  private queue: { value: T; bytes: number }[] = []
  private bytes = 0
  private reader = false
  private pending?: { resolve(item: IteratorResult<T>): void; reject(reason: Error): void }
  private ended = false
  private failure?: Error
  private close: () => void
  private readonly mode: Delivery

  constructor(close: () => void, privateMode: Delivery = 'bounded') {
    this.close = close
    this.mode = privateMode
  }

  push(value: T) {
    if (this.ended) return
    const bytes = this.mode === 'bounded' ? new TextEncoder().encode(JSON.stringify(value)).length : 0
    if (this.mode === 'bounded' && bytes + this.bytes > 4 * 1024 * 1024) return this.end(new BackendError('oa:error.overflow'))
    if (this.pending) {
      this.pending.resolve({ value, done: false })
      this.pending = undefined
    } else {
      if (this.mode === 'feed') this.queue.length = 0
      this.queue.push({ value, bytes })
      this.bytes += bytes
    }
  }

  end(error?: Error) {
    if (this.ended) return
    this.ended = true
    this.failure = error
    if (error) {
      // A watch must deliver every preceding update, but a failed feed cannot serve stale state.
      if (this.mode !== 'watch') this.queue = []
      this.pending?.reject(error)
    } else this.pending?.resolve({ value: undefined, done: true })
    this.pending = undefined
    this.close()
  }

  async release() {
    this.queue = []
    this.end()
  }

  [Symbol.asyncIterator]() {
    if (this.reader) throw new BackendError('oa:error.conflict')
    this.reader = true
    return this
  }

  async next(): Promise<IteratorResult<T>> {
    if (this.pending) throw new BackendError('oa:error.conflict')
    const entry = this.queue.shift()
    if (entry) {
      this.bytes -= entry.bytes
      return { value: entry.value, done: false }
    }
    if (this.failure) throw this.failure
    if (this.ended) return { value: undefined, done: true }
    return new Promise((resolve, reject) => { this.pending = { resolve, reject } })
  }

  async return(): Promise<IteratorResult<T>> {
    await this.release()
    return { value: undefined, done: true }
  }
}
