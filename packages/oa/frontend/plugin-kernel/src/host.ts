import {
  BackendError, tabKind, type AgentHistory, type Args, type methods, type PluginClient, type PluginStream,
} from '@openatelier/contracts-backend'
import { apiIds, parseCatalog, pluginIcon, points, type PluginCatalog, type PluginManifest, type PluginRecord } from '@openatelier/contracts-plugin'
import type { ComponentEvents, ComponentView, LinkItem, TabRecord, Tile } from '@openatelier/frontend-canvas'
import { toast, type MenuItem } from '@openatelier/frontend-ui-base'
import { RankedActions, rank } from './actions.ts'
import { candidate, granted, strategy } from './policy.ts'
import { loadModule } from './module.ts'
import { RegistrationScope, ensure, scopedUI, type Entry } from './registration.ts'
import { view } from './view.ts'
import type {
  Models, ActionInput, Activate, Builtin, Context, Dispose, PluginConnection, PluginWindow, ProviderUpdate, Surfaces,
  ViewContext,
} from './types.ts'

/** A window binds a private client, an immutable set of shipped modules, and a revocable user catalog. */
export function createPluginHost(connection: PluginConnection, builtins: Builtin[], report: (message: string) => void = toast) {
  const shared = new Map<string, RegistrationScope>()
  const installed = new Map<string, RegistrationScope>()
  const subscribers = new Set<() => void>()
  const quarantined = new Map<string, string>()
  let closed = false
  let generation = 0
  let revision = -1
  let client: PluginClient | undefined
  let feed: PluginStream<PluginCatalog> | undefined
  let catalog: PluginCatalog | undefined
  // Outlives the connection, for what must still be explained while the backend is away.
  let known: PluginCatalog | undefined
  const tabKinds = new Map<string, string>()
  // Only a fully installed catalogue can tell a user tab that its plugin is missing.
  let userViews: 'loading' | 'offline' | 'ready' = 'loading'
  let frame: PluginWindow | undefined
  let tabs: TabRecord[] = []
  let publishing = false
  let pending = false

  const surfaces: Surfaces = {
    at: point => at(point, frame?.current()),
    broken, starting, retry,
    subscribe(update) {
      subscribers.add(update)
      return () => { subscribers.delete(update) }
    },
    mount(root, item, given) {
      const entry = all().find(value => value === item)
      if (!entry) throw new BackendError('oa:error.cancelled')
      return mountSingle(root, entry, { tab: frame?.current() }, { given })
    },
    layer: (name, box) => windowHost().layer(name, box),
  }
  function windowHost() {
    if (!frame || closed) throw new BackendError('oa:error.cancelled')
    return frame
  }
  function emit() {
    if (closed) return
    if (publishing) { pending = true; return }
    publishing = true
    try {
      for (const refresh of [...subscribers]) {
        try { refresh() } catch { report('插件界面刷新失败') }
      }
    } finally {
      publishing = false
      if (pending) { pending = false; queueMicrotask(emit) }
    }
  }
  function activeManifest() {
    const fixed = catalog?.plugins.filter(record => record.kind === 'public').map(record => record.manifest) ?? []
    return [...fixed, ...[...installed.values()].map(plugin => plugin.record.manifest)]
  }
  function remove(owner: string) {
    const plugin = installed.get(owner)
    if (!plugin) return
    installed.delete(owner)
    for (const [name, child] of installed) if (child.record.manifest.requires?.includes(owner)) remove(name)
    plugin.dispose()
  }
  /** Until the plugin is switched off, replaced or retried, no later catalogue starts it again. */
  function isolate(record: PluginRecord) { quarantined.set(record.manifest.id, record.digest ?? '') }
  function failed(record: PluginRecord) {
    report('插件「' + record.manifest.name + '」已停止')
  }
  function quarantine(item: Entry) {
    if (item.signal.aborted) return
    const { record } = item.plugin
    if (record.kind === 'user') {
      isolate(record)
      remove(item.owner)
      queueMicrotask(emit)
    }
    failed(record)
  }
  function register(record: PluginRecord, activate?: Activate) {
    const registry = record.kind === 'public' ? shared : installed
    const plugin = new RegistrationScope(record, {
      window: windowHost, connection, surfaces, report: failed,
      client: () => client, apis: () => catalog?.apis ?? [], kind: id => tabKinds.get(id),
    })
    try {
      plugin.activate(activate)
      if (registry.has(record.manifest.id)) throw new BackendError('oa:error.conflict')
      registry.set(record.manifest.id, plugin)
    } catch (error) {
      if (registry.get(record.manifest.id) === plugin) registry.delete(record.manifest.id)
      plugin.dispose()
      throw error
    }
  }
  function registerPublic(manifest: PluginManifest, activate: Activate) {
    register({ manifest, kind: 'public', priority: 0, enabled: true, state: 'active' }, activate)
  }
  // Kept through first mount and disconnect. A failed startup also has enabled=false.
  const disabledTabs = new Map<string, string>()
  /** Only compiled-in implementations may claim an official record. Cold start reads status before mounting models. */
  function prepare(initial: PluginCatalog) {
    if (closed) return
    const snapshot = parseCatalog(initial)
    // Models may connect after admission and before the first publication of the catalogue.
    if (!client) catalog = snapshot
    prepareCatalog(snapshot)
  }
  function prepareCatalog(snapshot: PluginCatalog) {
    known = snapshot
    disabledTabs.clear()
    for (const { state, kind, manifest } of snapshot.plugins) {
      if (kind !== 'user' || state !== 'disabled') continue
      for (const item of manifest.contributes) if (item.point === points.tiles) disabledTabs.set(item.id, manifest.name)
    }
    for (const { manifest, activate, public: fixed } of builtins) {
      if (fixed) {
        if (!shared.has(manifest.id)) registerPublic(manifest, activate)
        continue
      }
      const record = snapshot.plugins.find(item => item.kind === 'official' && item.manifest.id === manifest.id)
      if (!record) remove(manifest.id)
      else if (!installed.has(manifest.id) && !quarantined.has(manifest.id)) startOfficial({ ...record, manifest }, activate)
    }
  }
  /** One that cannot start must not take the window with it, which is where it is repaired. */
  function startOfficial(record: PluginRecord, activate: Activate) {
    try { register(record, activate) } catch (error) {
      reportError(error)
      isolate(record)
      failed(record)
    }
  }

  function all() { return [...shared.values(), ...installed.values()].flatMap(plugin => plugin.entries) }
  function usable(item: Entry, tab?: TabRecord) {
    const { record } = item.plugin
    if (record.kind === 'public' && item.contribution.point === points.tiles) {
      if (!at(item.owner + '.view', tab).some(entry => entry.contribution.kind === 'view')) return false
    }
    if (record.kind === 'user' && item.contribution.kind === 'view' && item.contribution.point.endsWith('.view')) {
      const core = shared.get(item.contribution.point.slice(0, -'.view'.length))
      if (core && !core.record.manifest.permissions.every(id => record.grants?.includes(id))) return false
    }
    const action = item.contribution.action
    if (!action || item.contribution.kind === 'action' || item.contribution.kind === 'link') return true
    return all().some((e) => {
      const c = e.contribution
      if (e.owner === item.owner && c.id === action && ['action', 'panel', 'slot', 'tab'].includes(c.kind)) {
        return candidate(e, tab).available()
      }
      return c.kind === 'action' && c.point === action && candidate(e, tab).available()
    })
  }
  function at(point: string, tab?: TabRecord): Entry[] {
    const items = all().filter(e => e.contribution.point === point && usable(e, tab))
    return rank(items.map(entry => candidate(entry, tab)), catalog?.preferences[point]).map(item => item.value)
  }
  function tileKind(entry: Entry): Tile['kind'] {
    const id = entry.plugin.record.kind === 'user' ? entry.contribution.id : entry.owner
    if (!tabKind(id)) throw new BackendError('oa:error.invalid')
    return id
  }
  function visibleTab(item: Entry, tab?: TabRecord) {
    if (!tab) return
    const replacement = !tab.kind.startsWith('oa:user.') && item.contribution.point === tab.kind + '.view'
    if (item.plugin.record.kind === 'official' || replacement) return structuredClone(tab)
    return { id: tab.id, kind: tab.kind }
  }
  function context(item: Entry, signal: AbortSignal, request: ActionInput): Context {
    return {
      signal,
      ui: scopedUI(signal),
      api: item.plugin.api(signal),
      tab: visibleTab(item, request.tab),
      input: request.input,
      open({ kind, id, state, beside, target }) {
        ensure(signal)
        if (item.plugin.record.kind === 'user' && !kind.startsWith(item.owner + '.') &&
          !item.plugin.record.grants?.includes(kind + '.new')) throw new BackendError('oa:error.forbidden')
        if (!tabKind(kind) || !at(points.tiles).some(tile => tileKind(tile) === kind)) throw new BackendError('oa:error.not-found')
        if (target && (kind !== 'oa:chat' || item.contribution.point !== points.openAgent || !request.tab?.hostId ||
          typeof target.agentId !== 'string' || !target.agentId)) throw new BackendError('oa:error.forbidden')
        return windowHost().open({ kind, id, state, beside, ...(target && { target: { agentId: target.agentId } }) }, request.destination)
      },
      notify(message) {
        ensure(signal)
        if (typeof message !== 'string') throw new BackendError('oa:error.invalid')
        windowHost().notify(message.slice(0, 512))
      },
    }
  }

  function mountSingle(root: HTMLElement, entry: Entry, request: ActionInput, { models, events, given }: {
    models?: Models
    events?: ComponentEvents
    given?: Pick<ViewContext, 'page' | 'settings'>
  } = {}) {
    return view(root, entry, {
      given,
      context: (chosen, signal) => context(chosen, signal, request),
      chat(root, signal, dropped) {
        const { tab } = request
        if (tab?.kind !== 'oa:chat' || entry.contribution.point !== points.chatView || !models) return
        const { record } = entry.plugin
        const grants = record.kind === 'user' ? record.grants : record.manifest.permissions
        if (!['oa:app.read', 'oa:agents.read', 'oa:agents.write'].every(permission =>
          record.manifest.permissions.includes(permission) && grants?.includes(permission))) return
        return windowHost().chat?.(tab.id, root, signal, dropped)
      },
      reconnect: () => connection.reconnect(),
      failure: quarantine,
    }, models, events)
  }
  async function execute(item: Entry, request: ActionInput, path: string[]): Promise<unknown> {
    ensure(item.signal)
    const c = item.contribution
    const ctx = context(item, item.signal, request)
    if (item.action) {
      try {
        const result = await item.action(ctx)
        ensure(item.signal)
        return result
      } catch (error) { quarantine(item); throw error }
    }
    if (c.action) {
      const target = item.plugin.entries.find(other => other.contribution.id === c.action)
      if (target && !candidate(target, request.tab).available()) throw new BackendError('oa:error.unavailable')
      if (target?.contribution.kind === 'tab') return ctx.open({ kind: tileKind(target) })
      if (target?.contribution.kind === 'action' && target.contribution.point !== c.action) {
        return dispatch(target.contribution.point, request, path)
      }
      if (target && (target.contribution.kind === 'panel' || target.contribution.kind === 'slot')) {
        if (path.includes(target.contribution.id)) throw new BackendError('oa:error.invalid')
        return execute(target, request, [...path, target.contribution.id])
      }
      return dispatch(c.action, request, path)
    }
    if (c.kind === 'tab' || c.kind === 'tile') return ctx.open({ kind: tileKind(item) })
    if (item.view || c.kind === 'panel' || c.kind === 'settings' || c.kind === 'slot') {
      return windowHost().dialog(c.label ?? item.plugin.record.manifest.name, root => renderExtension(root, item))
    }
    if (c.api) {
      const result = await ctx.api.invoke(c.api, c.payload === undefined ? request.input : c.payload)
      if (result !== null && result !== undefined) ctx.notify(typeof result === 'string' ? result : JSON.stringify(result))
      return result
    }
    if (c.text) return ctx.notify(c.text)
    throw new BackendError('oa:error.unsupported')
  }
  async function dispatch(point: string, request: ActionInput = {}, path: string[] = []): Promise<unknown> {
    if (path.includes(point) || path.length > 32) throw new BackendError('oa:error.invalid')
    const next = [...path, point]
    const actions = new RankedActions<ActionInput>()
    for (const entry of all()) {
      const c = entry.contribution
      if (c.kind !== 'action' || c.point !== point) continue
      actions.register(point, { ...candidate(entry, request.tab), value: arg => execute(entry, arg, next) })
    }
    return actions.run(point, request, strategy(catalog, point), catalog?.preferences[point])
  }
  function invoke(entry: Entry, request: ActionInput = {}) {
    if (!candidate(entry, request.tab).available()) return
    void execute(entry, request, []).catch(() => {
      if (!entry.signal.aborted) report('插件操作未完成')
    })
  }

  function tiles(): Tile[] {
    return at(points.tiles, frame?.current()).map(entry => ({
      kind: tileKind(entry),
      label: entry.contribution.label ?? entry.plugin.record.manifest.name,
      ...pluginIcon(entry.plugin.record.manifest),
      activate: (tab, input) => invoke(entry, { tab, destination: tab.id, input }),
      ...(entry.tile?.choices && { choices: entry.tile.choices }),
      ...(entry.tile?.same && { same: entry.tile.same }),
    }))
  }

  function links(tab: TabRecord): LinkItem[] {
    return at(points.links, tab).filter(entry => entry.owner === tab.kind || tab.kind.startsWith(entry.owner + '.')).map(entry => ({
      id: entry.contribution.id, label: entry.contribution.label ?? entry.plugin.record.manifest.name,
      icon: entry.contribution.icon ?? 'link-chain', color: entry.link?.color ?? 'sky',
      accepts: entry.link?.accepts ?? (target => target.kind === entry.contribution.action),
      rule: entry.link?.rule ?? 'new',
    }))
  }
  function modelEntry(tab: TabRecord) {
    const point = tab.kind + '.model'
    return at(point, tab).find(entry => entry.models)
  }
  function unfinished(tab: TabRecord) {
    const running = all().some(entry => entry.contribution.point === points.tiles && tileKind(entry) === tab.kind)
    if (running) return modelEntry(tab)?.models?.unfinished?.(structuredClone(tab)) ?? []
    if (tab.state === undefined) return []
    return ['这个页签的插件没在运行，关闭会丢掉它存的内容。']
  }
  function reconcile(records: TabRecord[]) {
    tabs = records
    tabKinds.clear()
    const buckets = new Map<Entry, TabRecord[]>()
    for (const tab of tabs) {
      tabKinds.set(tab.id, tab.kind)
      const provider = modelEntry(tab)
      if (!provider) continue
      const list = buckets.get(provider) ?? []
      list.push(structuredClone(tab))
      buckets.set(provider, list)
    }
    for (const entry of all()) {
      try { entry.models?.reconcile(buckets.get(entry) ?? []) } catch { quarantine(entry) }
    }
  }
  function mount(root: HTMLElement, initial: TabRecord, events: ComponentEvents): ComponentView {
    let owner: Entry | undefined
    let current: ComponentView | undefined
    let observer: Dispose | undefined
    let pool: Entry | undefined
    let ended = false
    let shown = false
    let dragging = false
    let zoom: number | undefined
    function refresh() {
      if (ended) return
      const tab = tabs.find(record => record.id === initial.id && record.kind === initial.kind) ?? initial
      const userTab = tab.kind.startsWith('oa:user.')
      const point = userTab ? tab.kind : tab.kind + '.view'
      const tile = at(points.tiles, tab).find(item => tileKind(item) === tab.kind)
      const candidates = tile ? at(point, tab).filter(item => item.contribution.kind === 'view') : []
      if (!candidates.length && tile?.plugin.record.kind === 'user') candidates.push(tile)
      const provider = modelEntry(tab)
      if (owner && owner === candidates[0] && pool === provider) return
      current?.dispose()
      current = undefined
      owner = undefined
      if (pool !== provider) {
        observer?.()
        pool = provider
        observer = pool?.models?.observe?.(structuredClone(tab), events)
      }
      events.unavailable?.()
      for (const item of candidates) {
        if (item.signal.aborted) continue
        try {
          current = mountSingle(root, item, { tab }, { models: provider?.models, events })
          owner = item
          if (shown && zoom !== undefined) current.onZoom?.(zoom)
          if (shown) current.onShow?.()
          if (dragging) current.onDragStart?.()
          return
        } catch { quarantine(item) }
      }
      const disabled = disabledTabs.get(tab.kind)
      if (disabled !== undefined) events.unavailable?.({ kind: 'plugin-disabled', label: disabled })
      else if (builtins.some(item => item.manifest.id === tab.kind)) events.unavailable?.({ kind: 'failed' })
      else if (!userTab || userViews === 'ready') events.unavailable?.({ kind: 'no-plugin', label: tab.name ?? tab.kind })
      else if (userViews === 'offline') events.unavailable?.({ kind: 'offline' })
    }
    subscribers.add(refresh)
    refresh()
    return {
      onShow() { shown = true; current?.onShow?.() },
      onHide() { shown = false; current?.onHide?.() },
      onZoom(value, reason) { zoom = value; current?.onZoom?.(value, reason) },
      onDragStart() { dragging = true; current?.onDragStart?.() },
      onDragEnd() { dragging = false; current?.onDragEnd?.() },
      focus() { current?.focus?.() },
      drop(files) { current?.drop?.(files) },
      dispose() {
        ended = true
        subscribers.delete(refresh)
        current?.dispose()
        observer?.()
      },
    }
  }
  function openChild(parent: TabRecord, child: AgentHistory['entries'][number]['agent']) {
    return modelEntry(parent)?.models?.openChild?.(parent, child) ?? false
  }

  function applySnapshot(snapshot: PluginCatalog) {
    if (closed || snapshot.revision <= revision) return
    revision = snapshot.revision
    catalog = snapshot
    userViews = 'loading'
    prepareCatalog(snapshot)
    const active = approved(snapshot)
    for (const [id, digest] of quarantined) {
      const isSame = snapshot.plugins.some(({ manifest, enabled, state, digest: current }) =>
        manifest.id === id && enabled && state === 'active' && (current ?? '') === digest)
      if (!isSame) quarantined.delete(id)
    }
    for (const [owner, scope] of installed) {
      if (scope.record.kind !== 'user') continue
      const record = active.find(item => item.manifest.id === owner)
      if (!record || record.digest !== scope.record.digest || !granted(record, activeManifest())) remove(owner)
      else scope.record.priority = record.priority
    }
    reconcile(tabs)
    emit()
    void install(snapshot)
  }
  function approved(snapshot: PluginCatalog) {
    return snapshot.plugins.filter(record => record.kind === 'user' && record.enabled && record.state === 'active')
  }
  /** Their code is on its way. */
  function starting() {
    return catalog ? approved(catalog).filter(({ manifest: { id } }) => !installed.has(id) && !quarantined.has(id)) : []
  }
  let installing = 0
  async function install(snapshot: PluginCatalog) {
    const token = ++installing
    const stale = () => closed || catalog !== snapshot || token !== installing
    const waiting = starting()
    while (waiting.length && !stale()) {
      const index = waiting.findIndex(record => granted(record, activeManifest()))
      if (index < 0) break
      const [record] = waiting.splice(index, 1)
      if (!record) break
      try {
        const activate = record.manifest.frontend ? await loadModule(record) : undefined
        if (stale()) return
        if (granted(record, activeManifest())) register(record, activate)
      } catch {
        if (stale()) return
        failed(record)
        isolate(record)
      }
    }
    if (stale()) return
    userViews = 'ready'
    reconcile(tabs)
    emit()
  }
  function retry(id: string) {
    if (closed || !known || !quarantined.has(id)) return false
    const isOfficial = known.plugins.some(item => item.manifest.id === id && item.kind === 'official')
    if (!isOfficial && !catalog) return false
    quarantined.delete(id)
    if (isOfficial) {
      prepareCatalog(known)
      reconcile(tabs)
      emit()
    }
    // Plugins that need this one could not start without it either.
    if (catalog) void install(catalog)
    return true
  }
  function broken() {
    return (known?.plugins ?? []).filter(({ manifest, state }) =>
      quarantined.has(manifest.id) || state === 'failed' || state === 'stopped')
  }
  function glyph(kind: string) {
    const manifest = at(points.tiles).find(entry => tileKind(entry) === kind)?.plugin.record.manifest ??
      builtins.find(item => item.manifest.id === kind)?.manifest
    return manifest ? pluginIcon(manifest).glyph : 'lucide/puzzle'
  }
  function disconnect() {
    catalog = undefined
    releaseConnection('offline')
  }
  function releaseConnection(state: 'offline' | 'loading') {
    userViews = state
    generation++
    revision = -1
    if (client) catalog = undefined
    client = undefined
    const prior = feed
    feed = undefined
    if (prior) void prior.release().catch(() => {})
    for (const [id, scope] of installed) if (scope.record.kind === 'user') remove(id)
    emit()
  }
  async function connect(next: PluginClient, unavailable?: () => void) {
    if (client === next && feed) return
    releaseConnection(userViews === 'offline' ? 'offline' : 'loading')
    if (closed) return
    client = next
    const token = generation
    try {
      feed = next.changes()
      for await (const snapshot of feed) {
        if (closed || token !== generation) return
        applySnapshot(parseCatalog(snapshot))
      }
      if (!closed && token === generation) throw new BackendError('oa:error.offline')
    } catch {
      if (closed || token !== generation) return
      disconnect()
      report('插件目录已断开，已恢复内置功能')
      unavailable?.()
    }
  }
  /** @param own - What the window itself contributes. It is public, and leaves with the window. */
  function attach(host: PluginWindow, refresh: () => void, own: Omit<Builtin, 'public'>[] = []) {
    if (frame) throw new BackendError('oa:error.conflict')
    frame = host
    const registered: string[] = []
    function detach() {
      frame = undefined
      subscribers.delete(refresh)
      for (const id of registered) {
        shared.get(id)?.dispose()
        shared.delete(id)
      }
    }
    try {
      for (const { manifest, activate } of own) {
        registerPublic(manifest, activate)
        registered.push(manifest.id)
      }
    } catch (error) {
      detach()
      throw error
    }
    subscribers.add(refresh)
    return detach
  }
  function renderExtension(root: HTMLElement, entry: Entry) {
    ensure(entry.signal)
    try { return mountSingle(root, entry, { tab: frame?.current() }) }
    catch (error) { quarantine(entry); throw error }
  }

  function menus(point: string, tab?: TabRecord): MenuItem[] {
    return at(point, tab).map(entry => ({
      label: entry.contribution.label ?? entry.plugin.record.manifest.name,
      icon: entry.contribution.icon ?? pluginIcon(entry.plugin.record.manifest).glyph,
      run: () => invoke(entry, { tab }),
    }))
  }
  return {
    retry, glyph, failed: (id: string) => quarantined.has(id),
    prepare, connect, disconnect, attach, dispatch, invoke, menus, renderExtension, at, tiles, links, openChild,
    mount, reconcile, unfinished,
    providers(update: ProviderUpdate) {
      const entry = at(points.chatModel).find(item => item.models)
      entry?.models?.providers?.(update)
    },
    async history(options: Args<typeof methods.history>[0]): Promise<AgentHistory> {
      if (!client) throw new BackendError('oa:error.offline')
      const result: unknown = await client.invoke(apiIds.history, [options])
      return result as AgentHistory
    },
    dispose() {
      if (closed) return
      closed = true
      disconnect()
      for (const id of installed.keys()) remove(id)
      for (const scope of shared.values()) scope.dispose()
      shared.clear()
      subscribers.clear()
      frame = undefined
      tabs = []
      tabKinds.clear()
    },
  }
}
export type PluginHost = ReturnType<typeof createPluginHost>
