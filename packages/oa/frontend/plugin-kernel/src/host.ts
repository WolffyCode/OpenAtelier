import {
  BackendError, parseAgentHistory, tabKind, type AgentHistory, type PluginClient, type PluginStream,
} from '@openatelier/contracts-backend'
import { apiIds, parseCatalog, pluginIcon, points, type PluginCatalog, type PluginRecord } from '@openatelier/contracts-plugin'
import type { ComponentEvents, ComponentView, LinkItem, TabRecord, Tile } from '@openatelier/frontend-canvas'
import { toast, type MenuItem } from '@openatelier/frontend-ui-base'
import { RankedActions, rank } from './actions.ts'
import { candidate, granted, strategy } from './policy.ts'
import { loadModule } from './module.ts'
import { RegistrationScope, ensure, scopedUI, type Entry } from './registration.ts'
import { view } from './view.ts'
import type { Models, ActionInput, Activate, Builtin, Context, Dispose, PluginConnection, PluginWindow } from './types.ts'

/** A window binds a private client, an immutable set of shipped modules, and a revocable user catalog. */
export function createPluginHost(connection: PluginConnection, builtins: Builtin[], report: (message: string) => void = toast) {
  const installed = new Map<string, RegistrationScope>()
  const subscribers = new Set<() => void>()
  const quarantined = new Map<string, string>()
  let closed = false
  let generation = 0
  let revision = -1
  let client: PluginClient | undefined
  let feed: PluginStream<PluginCatalog> | undefined
  let catalog: PluginCatalog | undefined
  let frame: PluginWindow | undefined
  let tabs: TabRecord[] = []
  let publishing = false
  let pending = false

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
  function notifications(scope: RegistrationScope) {
    for (const entry of scope.entries) {
      const c = entry.contribution
      if (c.kind !== 'notification' || c.point !== points.notifications) continue
      const publish = (message: string) => {
        if (!entry.signal.aborted) frame?.publish?.(c.id, c.label ?? scope.record.manifest.name, message.slice(0, 512))
      }
      if (c.api) {
        const id = c.api
        const follow = async () => {
          const source = scope.api(scope.signal).subscribe(id, c.payload ?? {})
          for await (const value of source) publish(typeof value === 'string' ? value : JSON.stringify(value))
        }
        void follow().catch(() => quarantine(entry))
      } else if (c.text) publish(c.text)
    }
  }
  function remove(owner: string) {
    const plugin = installed.get(owner)
    if (!plugin) return
    installed.delete(owner)
    for (const [name, child] of installed) if (child.record.manifest.requires?.includes(owner)) remove(name)
    plugin.dispose()
  }
  function failed(record: PluginRecord) {
    report('插件「' + record.manifest.name + '」已停止')
  }
  function quarantine(item: Entry) {
    if (item.signal.aborted) return
    const { record } = item.plugin
    if (record.kind === 'user') {
      quarantined.set(item.owner, record.digest!)
      remove(item.owner)
      queueMicrotask(emit)
    }
    failed(record)
  }
  function register(record: PluginRecord, activate?: Activate) {
    const plugin = new RegistrationScope(record, {
      window: windowHost, connection, report: failed,
      client: () => client, apis: () => catalog?.apis ?? [],
    })
    try {
      plugin.activate(activate)
      if (installed.has(record.manifest.id)) throw new BackendError('oa:error.conflict')
      installed.set(record.manifest.id, plugin)
      notifications(plugin)
    } catch (error) {
      if (installed.get(record.manifest.id) === plugin) installed.delete(record.manifest.id)
      plugin.dispose()
      throw error
    }
  }
  // Keep explicit disablement through first mount and disconnect. A failed startup also has enabled=false.
  const disabledTabs = new Set<string>()
  /** Only compiled-in implementations may claim an official record. Cold start reads status before mounting models. */
  function prepare(initial: PluginCatalog) {
    if (closed) return
    const snapshot = parseCatalog(initial)
    disabledTabs.clear()
    for (const { state, kind, manifest } of snapshot.plugins) {
      if (state !== 'disabled') continue
      if (kind === 'official') disabledTabs.add(manifest.id)
      else if (kind === 'user') {
        for (const item of manifest.contributes) if (item.point === points.tiles) disabledTabs.add(item.id)
      }
    }
    for (const { manifest, activate } of builtins) {
      const record = snapshot.plugins.find(item => item.kind === 'official' && item.manifest.id === manifest.id)
      if (!record?.enabled || record.state !== 'active') remove(manifest.id)
      else if (!installed.has(manifest.id)) register({ ...record, manifest }, activate)
    }
  }

  function all() { return [...installed.values()].flatMap(plugin => plugin.entries) }
  function usable(item: Entry, tab?: TabRecord) {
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
  function at(point: string, tab?: TabRecord) {
    const items = all().filter(e => e.contribution.point === point && usable(e, tab))
    return rank(items.map(entry => candidate(entry, tab)), catalog?.preferences[point]).map(item => item.value)
  }
  function tileKind(entry: Entry): Tile['kind'] {
    const id = entry.plugin.record.kind === 'official' ? entry.owner : entry.contribution.id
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
      open({ kind, id, state, beside }) {
        ensure(signal)
        if (item.plugin.record.kind === 'user' && !kind.startsWith(item.owner + '.') &&
          !item.plugin.record.grants?.includes(kind + '.new')) throw new BackendError('oa:error.forbidden')
        if (!tabKind(kind) || !at(points.tiles).some(tile => tileKind(tile) === kind)) throw new BackendError('oa:error.not-found')
        return windowHost().open({ kind, id, state, beside }, request.destination)
      },
      notify(message) {
        ensure(signal)
        if (typeof message !== 'string') throw new BackendError('oa:error.invalid')
        windowHost().notify(message.slice(0, 512))
      },
    }
  }

  function mountSingle(root: HTMLElement, entry: Entry, request: ActionInput, models?: Models, events?: ComponentEvents) {
    return view(root, entry, {
      context: (chosen, signal) => context(chosen, signal, request),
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
      const result = await ctx.api.invoke(c.api, c.payload ?? request.input ?? {})
      if (result !== null) ctx.notify(typeof result === 'string' ? result : JSON.stringify(result))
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
      activate: tab => invoke(entry, { tab, destination: tab.id }),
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
    if (tab.state === undefined && !tab.draft) return []
    return ['这个页签的插件没在运行，关掉会丢掉它存的内容。']
  }
  function reconcile(records: TabRecord[]) {
    tabs = records
    const buckets = new Map<Entry, TabRecord[]>()
    for (const tab of tabs) {
      const provider = modelEntry(tab)
      if (!provider) continue
      const list = buckets.get(provider) ?? []
      list.push(tab)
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
      const point = tab.kind.startsWith('oa:user.') ? tab.kind : tab.kind + '.view'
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
        observer = pool?.models?.observe?.(tab, events)
      }
      events.unavailable?.()
      for (const item of candidates) {
        if (item.signal.aborted) continue
        try {
          current = mountSingle(root, item, { tab }, provider?.models, events)
          owner = item
          if (shown && zoom !== undefined) current.onZoom?.(zoom)
          if (shown) current.onShow?.()
          if (dragging) current.onDragStart?.()
          return
        } catch { quarantine(item) }
      }
      const builtin = builtins.find(item => item.manifest.id === tab.kind)
      if (disabledTabs.has(tab.kind)) {
        events.unavailable?.({ kind: 'plugin-disabled', official: !!builtin, label: builtin?.manifest.name ?? tab.name ?? tab.kind })
      } else if (builtin) events.unavailable?.({ kind: 'failed' })
      else events.unavailable?.({ kind: 'no-plugin', label: tab.name ?? tab.kind })
    }
    subscribers.add(refresh)
    refresh()
    return {
      onShow() { shown = true; current?.onShow?.() },
      onHide() { shown = false; current?.onHide?.() },
      onZoom(value) { zoom = value; current?.onZoom?.(value) },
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
  function openChild(parent: TabRecord, child: AgentHistory['agents'][number]) {
    return modelEntry(parent)?.models?.openChild?.(parent, child) ?? false
  }

  function applySnapshot(snapshot: PluginCatalog) {
    if (closed || snapshot.revision <= revision) return
    revision = snapshot.revision
    catalog = snapshot
    prepare(snapshot)
    const active = snapshot.plugins.filter(record => record.kind === 'user' && record.enabled && record.state === 'active')
    for (const [id, digest] of quarantined) {
      if (!active.some(item => item.manifest.id === id && item.digest === digest)) quarantined.delete(id)
    }
    for (const [owner, scope] of installed) {
      if (scope.record.kind !== 'user') continue
      const record = active.find(item => item.manifest.id === owner)
      if (!record || record.digest !== scope.record.digest || !granted(record, activeManifest())) remove(owner)
      else scope.record.priority = record.priority
    }
    reconcile(tabs)
    emit()
    void install(snapshot, active)
  }
  let installing = 0
  async function install(snapshot: PluginCatalog, active: PluginRecord[]) {
    const token = ++installing
    const stale = () => closed || catalog !== snapshot || token !== installing
    const waiting = active.filter(item => !installed.has(item.manifest.id) && !quarantined.has(item.manifest.id))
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
        quarantined.set(record.manifest.id, record.digest!)
      }
    }
    if (stale()) return
    reconcile(tabs)
    emit()
  }
  function retry(id: string) {
    if (closed || !catalog || !quarantined.has(id)) return
    const active = catalog.plugins.filter(record => record.kind === 'user' && record.enabled && record.state === 'active')
    if (!active.some(item => item.manifest.id === id && item.digest === quarantined.get(id))) return
    quarantined.delete(id)
    void install(catalog, active)
  }
  function glyph(kind: string) {
    const manifest = at(points.tiles).find(entry => tileKind(entry) === kind)?.plugin.record.manifest ??
      builtins.find(item => item.manifest.id === kind)?.manifest
    return manifest ? pluginIcon(manifest).glyph : 'lucide/puzzle'
  }
  function disconnect() {
    generation++
    revision = -1
    catalog = undefined
    client = undefined
    const prior = feed
    feed = undefined
    if (prior) void prior.release().catch(() => {})
    for (const [id, scope] of installed) if (scope.record.kind === 'user') remove(id)
    emit()
  }
  async function connect(next: PluginClient, unavailable?: () => void) {
    if (client === next && feed) return
    disconnect()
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
  function attach(host: PluginWindow, refresh: () => void) {
    if (frame) throw new BackendError('oa:error.conflict')
    frame = host
    subscribers.add(refresh)
    return () => { frame = undefined; subscribers.delete(refresh) }
  }
  function renderExtension(root: HTMLElement, entry: Entry) {
    ensure(entry.signal)
    try { return mountSingle(root, entry, { tab: frame?.current() }) }
    catch (error) { quarantine(entry); throw error }
  }

  function menus(point: string, tab?: TabRecord): MenuItem[] {
    return at(point, tab).map(entry => ({
      label: entry.contribution.label ?? entry.plugin.record.manifest.name,
      icon: entry.contribution.icon,
      run: () => invoke(entry, { tab }),
    }))
  }
  return {
    retry, glyph, failed: (id: string) => quarantined.has(id),
    prepare, connect, disconnect, attach, dispatch, invoke, menus, renderExtension, at, tiles, links, openChild,
    mount, reconcile, unfinished,
    history: async (): Promise<AgentHistory> => {
      if (!client) throw new BackendError('oa:error.offline')
      const history = await client.invoke(apiIds.history, {})
      return parseAgentHistory(history)
    },
    dispose() {
      if (closed) return
      closed = true
      disconnect()
      for (const id of installed.keys()) remove(id)
      subscribers.clear()
      frame = undefined
      tabs = []
    },
  }
}
export type PluginHost = ReturnType<typeof createPluginHost>
