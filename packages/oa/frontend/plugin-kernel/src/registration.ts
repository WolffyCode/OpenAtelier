import { BackendError, type PluginClient, type PluginStream } from '@openatelier/contracts-backend'
import type { Json, ApiDeclaration, Contribution, PluginRecord } from '@openatelier/contracts-plugin'
import type { LinkItem, TabRecord, Tile } from '@openatelier/frontend-canvas'
import { element, icon, menu, confirm, toast } from '@openatelier/frontend-ui-base'
import type { Activate, Business, Dispose, Extension, Models, Mount, PluginConnection, PluginWindow, Registration, Run, UI } from './types.ts'

export interface Entry extends Extension {
  plugin: RegistrationScope
  available?: (tab?: TabRecord) => boolean
  action?: Run
  view?: Mount
  models?: Models
  tile?: Pick<Tile, 'color' | 'same'>
  link?: Pick<LinkItem, 'color' | 'rule' | 'accepts'>
}

type Operations = {
  client(): PluginClient | undefined
  apis(): readonly ApiDeclaration[]
  window(): PluginWindow
  connection: PluginConnection
  report(record: PluginRecord): void
}

export function ensure(signal: AbortSignal) {
  if (signal.aborted) throw new BackendError('oa:error.cancelled')
}

/** A contribution cannot retain a backend subscription beyond either its view or its owner. */
export function scopedApi(record: PluginRecord, signal: AbortSignal, host: Pick<Operations, 'client' | 'apis' | 'report'>): Business {
  const pluginId = record.manifest.id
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
    const own = id.startsWith(pluginId + '.')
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
        if (this.record.kind === 'user' && !entry.contribution.point.startsWith('oa:user.')) throw new BackendError('oa:error.forbidden')
        const host = this.host
        const models = factory(this.record.kind === 'official' ? host.connection : {
          add() { throw new BackendError('oa:error.forbidden') }, reconnect() { throw new BackendError('oa:error.forbidden') },
        }, {
          close: (ids) => {
            if (this.record.kind !== 'official') throw new BackendError('oa:error.forbidden')
            ensure(this.signal)
            host.window().close(ids)
          },
          patch: (ids, patch) => {
            if (this.record.kind !== 'official') throw new BackendError('oa:error.forbidden')
            ensure(this.signal)
            host.window().patch(ids, patch)
          },
          status: (ids, title, status) => {
            if (this.record.kind !== 'official') throw new BackendError('oa:error.forbidden')
            ensure(this.signal)
            host.window().status(ids, title, status)
          },
        })
        this.cleanup.push(() => models.dispose())
        entry.models = models
      },
      tile: (id, tile) => {
        const entry = byId(id, 'tile', 'tab')
        if (entry.tile || typeof tile?.color !== 'string') throw new BackendError('oa:error.invalid')
        entry.tile = { color: tile.color, same: tile.same && ((a, b) => {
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
