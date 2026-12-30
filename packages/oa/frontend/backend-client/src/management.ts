/** The top-level host captures the channel before running any installed interface module. */
import {
  BackendError, managementWire as wire, PluginFeed, type ManagementCatalog, type ManagementFrame,
  type ManagementRequest, type PluginManagement,
} from '@openatelier/contracts-backend'
import { apiIds, parseCatalog, type PluginRecord } from '@openatelier/contracts-plugin'

type Pending = {
  done: PromiseWithResolvers<ManagementCatalog | PluginRecord>
  timer: ReturnType<typeof setTimeout>
  write: boolean
  inspect: boolean
}

/** @param input Decoded management frame payload.
 * @returns Validated catalog with only the two host diagnostics.
 */
export function parseManagementCatalog(input: ManagementCatalog): ManagementCatalog {
  const { settingsIssue, ...catalog } = input
  if (settingsIssue === undefined) return parseCatalog(catalog)
  if (settingsIssue !== 'source' && settingsIssue !== 'registry') throw new BackendError('oa:error.invalid')
  return { ...parseCatalog(catalog), settingsIssue }
}

/** The channel belongs only to the settings host and ends when the document leaves. */
export function openManagement(grant: string | undefined) {
  const Socket = WebSocket
  const send = Socket.prototype.send
  const listen = EventTarget.prototype.addEventListener
  const path = Event.prototype.composedPath
  const matches = Element.prototype.matches
  const stringify = JSON.stringify
  const parse = JSON.parse
  const address = 'ws://' + location.host + '/oa:wire/' + location.port + '/management'
  const readers = new Set<PluginFeed<ManagementCatalog>>()
  const interruptions = new Set<() => void>()
  const pending = new Map<number, Pending>()
  const used = new WeakSet<Event>()
  let socket: WebSocket | undefined
  let ticket = grant
  let last: ManagementCatalog | undefined
  let key = 0
  let retry = 0
  let ready = false
  let resuming = false
  let stopped: BackendError | undefined
  let next: ReturnType<typeof setTimeout> | undefined

  function interrupted(error: BackendError) {
    for (const call of pending.values()) {
      clearTimeout(call.timer)
      call.done.reject(call.write ? new BackendError('oa:error.unconfirmed') : error)
    }
    pending.clear()
    ready = false
    last = undefined
  }

  function close(error = new BackendError('oa:error.offline')) {
    if (stopped) return
    stopped = error
    ticket = undefined
    clearTimeout(next)
    interrupted(error)
    for (const reader of readers) reader.end(error)
    socket?.close(4001)
  }

  function receive(message: ManagementFrame) {
    if (message.type === wire.ready) {
      if (ready || !/^[\w-]{43}$/.test(message.resume)) throw new BackendError('oa:error.invalid')
      ticket = message.resume
      ready = true
      retry = 0
      return
    }
    if (!ready) throw new BackendError('oa:error.invalid')
    if (message.type === wire.change) {
      const value = parseManagementCatalog(message.value)
      if (last && value.revision < last.revision) return
      last = value
      for (const reader of readers) reader.push(value)
      return
    }
    if (message.type !== wire.reply && message.type !== wire.preview) throw new BackendError('oa:error.invalid')
    const job = pending.get(message.key)
    if (!job) return
    if ('error' in message) job.done.reject(new BackendError(message.error.code))
    else if (message.type === wire.preview) {
      if (!job.inspect) throw new BackendError('oa:error.invalid')
      const [record] = parseCatalog({ revision: 0, plugins: [message.record], apis: [], preferences: {} }).plugins
      if (!record || record.kind !== 'user' || record.state !== 'available' || !record.digest) throw new BackendError('oa:error.invalid')
      job.done.resolve(record)
    } else {
      if (job.inspect) throw new BackendError('oa:error.invalid')
      const value = parseManagementCatalog(message.value)
      if (!last || value.revision >= last.revision) last = value
      job.done.resolve(last)
    }
    clearTimeout(job.timer)
    pending.delete(message.key)
  }

  function connect() {
    if (stopped) return
    if (!ticket || !/^[\w-]{43}$/.test(ticket)) return close(new BackendError('oa:error.unauthorized'))
    const peer = new Socket(address)
    socket = peer
    const timer = setTimeout(() => { if (socket === peer && !ready) peer.close() }, 5000)
    listen.call(peer, 'open', () => {
      if (stopped || socket !== peer || !ticket) return
      send.call(peer, stringify({ type: wire.open, ticket }))
    })
    listen.call(peer, 'message', (event) => {
      if (stopped || socket !== peer || !(event instanceof MessageEvent) || !event.isTrusted) return
      try {
        receive(parse(event.data))
        clearTimeout(timer)
      } catch { close(new BackendError('oa:error.invalid')) }
    })
    listen.call(peer, 'close', (event) => {
      clearTimeout(timer)
      if (stopped || socket !== peer) return
      if (event instanceof CloseEvent && event.code === 1008) {
        return close(new BackendError(resuming && !ready ? 'oa:error.rejected' : 'oa:error.unauthorized'))
      }
      if (event instanceof CloseEvent && event.code === 1011) return close(new BackendError('oa:error.unavailable'))
      if (ready) resuming = true
      interrupted(new BackendError('oa:error.offline'))
      for (const listener of interruptions) listener()
      const delay = [250, 500, 1000, 2000, 4000][retry++]
      if (delay === undefined) return close(new BackendError('oa:error.rejected'))
      next = setTimeout(connect, delay)
    })
  }

  function request(message: Extract<ManagementRequest, { type: typeof wire.inspect }>): Promise<PluginRecord>
  function request(message: Extract<ManagementRequest, { type: typeof wire.list | typeof wire.apply }>): Promise<ManagementCatalog>
  async function request(message: Exclude<ManagementRequest, { type: typeof wire.open }>) {
    if (stopped) throw stopped
    if (!socket || !ready || socket.readyState !== 1) throw new BackendError('oa:error.offline')
    const done = Promise.withResolvers<ManagementCatalog | PluginRecord>()
    const write = message.type === wire.apply
    send.call(socket, stringify(message))
    const timer = setTimeout(() => {
      pending.delete(message.key)
      done.reject(new BackendError(write ? 'oa:error.unconfirmed' : 'oa:error.timeout'))
    }, 15_000)
    pending.set(message.key, { done, timer, write, inspect: message.type === wire.inspect })
    return done.promise
  }

  const client: PluginManagement = {
    inspect: bundle => request({ type: wire.inspect, key: ++key, bundle }),
    catalog: () => request({ type: wire.list, key: ++key }),
    changes() {
      if (stopped) throw stopped
      const feed = new PluginFeed<ManagementCatalog>(() => readers.delete(feed))
      readers.add(feed)
      if (last) feed.push(last)
      return feed
    },
    onInterrupted(listener) {
      interruptions.add(listener)
      return () => { interruptions.delete(listener) }
    },
    async apply(event, id, input, revision) {
      const confirm = id === apiIds.install || id === apiIds.uninstall
      const selector = confirm ? '[data-oa-plugin-confirm]' : '[data-oa-plugin-settings],[data-oa-plugin-confirm]'
      const trusted = event instanceof Event && event.isTrusted && event.type === 'click' && !used.has(event) &&
        navigator.userActivation.isActive &&
        path.call(event).some(node => node instanceof Element && matches.call(node, selector))
      if (!trusted) throw new BackendError('oa:error.forbidden')
      used.add(event)
      if (!last || last.revision !== revision) throw new BackendError('oa:error.conflict')
      return request({ type: wire.apply, key: ++key, id, input, revision })
    },
  }
  connect()
  return { client: Object.freeze(client), close: () => close() }
}
