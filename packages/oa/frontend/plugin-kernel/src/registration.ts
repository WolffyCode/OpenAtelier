import { BackendError, type PluginClient, type PluginStream } from '@openatelier/contracts-backend'
import type { Json, ApiDeclaration, Contribution, PluginRecord } from '@openatelier/contracts-plugin'
import type { LinkItem, TabRecord, Tile } from '@openatelier/frontend-canvas'
import { element, icon, menu, confirm, toast } from '@openatelier/frontend-ui-base'
import type {
  Activate, Business, Dispose, Extension, MarkWatcher, ModelEvents, Models, Mount, PluginConnection, PluginWindow, Registration, Run,
  Surfaces, UI,
} from './types.ts'

export interface Entry extends Extension {
  plugin: RegistrationScope
  available?: (tab?: TabRecord) => boolean
  action?: Run
  view?: Mount
  models?: Models
  tile?: Pick<Tile, 'color' | 'same' | 'choices'>
  link?: Pick<LinkItem, 'color' | 'rule' | 'accepts'>
  mark?: MarkWatcher
}

type Operations = {
  client(): PluginClient | undefined
  apis(): readonly ApiDeclaration[]
  window(): PluginWindow
  kind(id: string): string | undefined
  connection: PluginConnection
  surfaces: Surfaces
  report(record: PluginRecord): void
}

export function ensure(signal: AbortSignal) {
  if (signal.aborted) throw new BackendError('oa:error.cancelled')
}

/** A contribution cannot retain a backend subscription beyond either its view or its owner. */
export function scopedApi(record: PluginRecord, signal: AbortSignal, host: Pick<Operations, 'client' | 'apis' | 'report'>): Business {
  // Public window models use the authenticated page, even when the official view failed.
  const pluginId = record.kind === 'public' ? undefined : record.manifest.id
  function check(id: string, type: ApiDeclaration['type'], input: unknown) {
    ensure(signal)
    const client = host.client()
    if (!client) throw new BackendError('oa:error.offline')
    const api = host.apis().find(value => value.id === id)
    const grant = record.kind === 'user' ? record.grants : record.manifest.permissions
    if (!api || api.type !== type || !grant?.includes(api.permission) ||
        !record.manifest.permissions.includes(api.permission) || api.permission === 'oa:plugins.manage') {
      throw new BackendError('oa:error.forbidden')
    }
    const own = id.startsWith(record.manifest.id + '.')
    if (!own && id.startsWith('oa:user.') &&
      !record.manifest.requires?.some(owner => id.startsWith(owner + '.'))) throw new BackendError('oa:error.forbidden')
    const payload = input === undefined ? ('method' in api ? [] : {}) : input
    return { client, payload }
  }
  function bindStream(source: PluginStream<Json>) {
    let done: Promise<void> | undefined
    const release = () => {
      signal.removeEventListener('abort', close)
      return done ??= source.release()
    }
    const close = () => { void release().catch(() => host.report(record)) }
    signal.addEventListener('abort', close, { once: true })
    return {
      release,
      async *[Symbol.asyncIterator]() {
        try {
          for await (const item of source) {
            if (signal.aborted || done) break
            yield item
          }
        } finally { await release() }
      },
    }
  }
  return Object.freeze({
    async invoke(id: string, input?: unknown) {
      const { client, payload } = check(id, 'call', input)
      const result = await client.invoke(id, payload, pluginId)
      ensure(signal)
      return result
    },
    subscribe(id: string, input?: unknown) {
      const { client, payload } = check(id, 'subscribe', input)
      return bindStream(client.subscribe(id, payload, pluginId))
    },
    connect(id: string, input?: unknown) {
      const { client, payload } = check(id, 'duplex', input)
      const source = client.connect(id, payload, pluginId)
      return {
        ...bindStream(source), opened: source.opened,
        send(value: Json) {
          ensure(signal)
          source.send(value)
        },
      }
    },
  })
}

export function scopedUI(signal: AbortSignal): UI {
  function owned(dispose: Dispose) {
    if (signal.aborted) dispose()
    else signal.addEventListener('abort', dispose, { once: true })
    return dispose
  }
  return Object.freeze({
    element, icon,
    menu: (options: Parameters<typeof menu>[0]) => { ensure(signal); return owned(menu(options)) },
    toast: (...args: Parameters<typeof toast>) => { ensure(signal); return owned(toast(...args)) },
    confirm: async (options: Parameters<typeof confirm>[0]) => {
      ensure(signal)
      const accepted = await confirm(options)
      return !signal.aborted && accepted
    },
  })
}

/** Registration is synchronous and atomic. Constructors may bind only entries in the approved manifest. */
export class RegistrationScope {
  readonly entries: Entry[]
  readonly lifetime = new AbortController()
  readonly signal = this.lifetime.signal
  readonly record: PluginRecord
  private readonly cleanup: Dispose[] = []
  private readonly host: Operations
  private sealed = false

  constructor(record: PluginRecord, host: Operations) {
    this.record = record
    this.host = host
    this.entries = record.manifest.contributes.map(contribution => ({
      contribution, owner: record.manifest.id, plugin: this, signal: this.signal,
    }))
  }

  api(signal: AbortSignal) { return scopedApi(this.record, signal, this.host) }

  private connection(): PluginConnection {
    const { signal, host, record } = this
    const connection: PluginConnection = {
      get online() { ensure(signal); return host.connection.online },
      reconnect() { ensure(signal); host.connection.reconnect() },
      subscribe(listener) {
        ensure(signal)
        const remove = host.connection.subscribe((online, failure) => {
          if (signal.aborted) return
          try {
            const result = listener(online, failure && structuredClone(failure))
            return result?.catch(() => host.report(record))
          } catch { host.report(record) }
        })
        const stop = () => {
          signal.removeEventListener('abort', stop)
          remove()
        }
        if (signal.aborted) stop()
        else signal.addEventListener('abort', stop, { once: true })
        return stop
      },
    }
    return Object.freeze(connection)
  }

  private events(point: string): ModelEvents {
    const { signal, host } = this
    function owned(ids: ReadonlySet<string>) {
      const requested = new Set(ids)
      ensure(signal)
      for (const id of requested) {
        const kind = host.kind(id)
        if (!kind || kind + '.model' !== point) throw new BackendError('oa:error.forbidden')
      }
      return requested
    }
    const events: ModelEvents = {
      close: ids => host.window().close(owned(ids)),
      patch(ids, patch) {
        const fields = structuredClone(patch)
        if ('id' in fields || 'kind' in fields || 'hostId' in fields || 'reading' in fields) {
          throw new BackendError('oa:error.forbidden')
        }
        host.window().patch(owned(ids), fields)
      },
      status: (ids, title, status) => host.window().status(owned(ids), title, status),
      saved: async () => {
        ensure(signal)
        await host.window().saved()
      },
    }
    return Object.freeze(events)
  }

  activate(activate?: Activate) {
    const byId = (id: string, ...kinds: Contribution['kind'][]) => {
      ensure(this.signal)
      const current = this.entries.find(item => item.contribution.id === id)
      if (!current || this.sealed || !kinds.includes(current.contribution.kind)) throw new BackendError('oa:error.forbidden')
      return current
    }
    const context: Registration = {
      signal: this.signal,
      api: this.api(this.signal),
      ui: scopedUI(this.signal),
      ...(this.record.kind === 'public' && { surfaces: this.host.surfaces }),
      action: (id, action, available) => {
        const entry = byId(id, 'action')
        if (entry.action || typeof action !== 'function') throw new BackendError('oa:error.invalid')
        Object.assign(entry, { action, available })
      },
      view: (id, view, available) => {
        const entry = byId(id, 'view', 'panel', 'slot', 'settings', 'tab')
        if (entry.view || typeof view !== 'function') throw new BackendError('oa:error.invalid')
        Object.assign(entry, { view, available })
      },
      model: (id, factory) => {
        const entry = byId(id, 'model')
        if (entry.models || typeof factory !== 'function') throw new BackendError('oa:error.invalid')
        const point = entry.contribution.point
        if (!point.startsWith(entry.owner + '.')) throw new BackendError('oa:error.forbidden')
        const models = factory(Object.freeze({
          api: context.api, connection: this.connection(), events: this.events(point),
        }))
        this.cleanup.push(() => models.dispose())
        entry.models = models
      },
      tile: (id, tile) => {
        const entry = byId(id, 'tile', 'tab')
        if (entry.tile || typeof tile?.color !== 'string') throw new BackendError('oa:error.invalid')
        entry.tile = { color: tile.color, ...(tile.choices && { choices: tile.choices }), same: tile.same && ((a, b) => {
          if (this.signal.aborted) return false
          try { return tile.same!(structuredClone(a), structuredClone(b)) === true }
          catch { return false }
        }) }
      },
      link: (id, link) => {
        const entry = byId(id, 'link')
        if (entry.link || typeof link?.accepts !== 'function') throw new BackendError('oa:error.invalid')
        entry.link = { color: link.color, rule: link.rule, accepts: (tab) => {
          if (this.signal.aborted) return false
          try { return link.accepts(structuredClone(tab)) === true }
          catch { return false }
        } }
      },
      mark: (id, watch) => {
        const entry = byId(id, 'settings')
        if (entry.mark || typeof watch !== 'function') throw new BackendError('oa:error.invalid')
        entry.mark = watch
      },
      onDispose: (fn) => {
        ensure(this.signal)
        if (this.sealed || typeof fn !== 'function') throw new BackendError('oa:error.invalid')
        this.cleanup.push(fn)
      },
    }
    const result = activate?.(Object.freeze(context))
    if (typeof result === 'function') this.cleanup.push(result)
    else if (result !== undefined) {
      void Promise.resolve(result).catch(() => {})
      throw new BackendError('oa:error.invalid')
    }
    this.sealed = true
    for (const { contribution: c, action, view, models } of this.entries) {
      if (c.kind === 'action' && !action && !c.api && !c.action && !c.text) throw new BackendError('oa:error.invalid')
      if (c.kind === 'view' && !view && !c.text && !c.api && !c.action) throw new BackendError('oa:error.invalid')
      if (c.kind === 'model' && !models) throw new BackendError('oa:error.invalid')
    }
  }

  dispose() {
    if (this.signal.aborted) return
    this.lifetime.abort()
    for (const clean of this.cleanup.splice(0).reverse()) {
      try { clean() } catch { this.host.report(this.record) }
    }
  }
}
