import { BackendError, readingPosition } from '@openatelier/contracts-backend'
import type { ComponentEvents, ComponentView, TabRecord } from '@openatelier/frontend-canvas'
import { element } from '@openatelier/frontend-ui-base'
import { ensure, type Entry } from './registration.ts'
import type { Context, Dispose, Models, Mount, ViewContext } from './types.ts'

/** Keep callback identity within a view, not across two views sharing a model. */
function viewArguments(signal: AbortSignal, failure: () => void) {
  const wrappers = new WeakMap<object, object>()
  const receivers = new WeakMap<object, object>()

  function callback(fn: Function) {
    const saved = wrappers.get(fn)
    if (saved) return saved
    function invoke(this: object, ...args: unknown[]) {
      if (signal.aborted) return
      try {
        const result = Reflect.apply(fn, receivers.get(this) ?? this, args)
        // Observe rejection without putting a second promise in the model's rendering path.
        if (result instanceof Promise) void result.catch(failure)
        return result
      } catch { failure() }
    }
    wrappers.set(fn, invoke)
    return invoke
  }

  return function protect(value: unknown) {
    if (typeof value === 'function') return callback(value)
    if (!value || typeof value !== 'object' || Object.prototype.toString.call(value) !== '[object Object]') return value
    const saved = wrappers.get(value)
    if (saved) return saved
    // Look up methods once. Run them on the original instance so private fields remain accessible.
    let group: object | undefined
    const seen = new Set<PropertyKey>()
    for (let owner = value; owner && owner !== Object.prototype; owner = Object.getPrototypeOf(owner)) {
      for (const key of Reflect.ownKeys(owner)) {
        if (seen.has(key) || (key === 'constructor' && owner !== value)) continue
        seen.add(key)
        const descriptor = Object.getOwnPropertyDescriptor(owner, key)!
        if (typeof descriptor.value !== 'function') continue
        group ??= Object.create(value) as object
        Object.defineProperty(group, key, { ...descriptor, value: callback(descriptor.value) })
      }
    }
    if (!group) return value
    receivers.set(group, value)
    wrappers.set(value, group)
    return group
  }
}

/** A view's model commands and callbacks expire when the view is removed, even if another view owns the same model. */
export function modelForView<T extends object>(model: T, exposed: readonly string[], signal: AbortSignal,
  failure: () => void, trustedBuiltin: boolean): Partial<T> {
  const protect = viewArguments(signal, failure)
  function subscribe(method: (fn: () => void) => Dispose, listener: unknown) {
    if (typeof listener !== 'function') throw new BackendError('oa:error.invalid')
    // A model keeps its listeners in a set. The same function subscribed twice still has two subscriptions.
    const unsubscribe = method(() => { (listener as () => void)() })
    let active = true
    const off = () => {
      if (!active) return
      active = false
      signal.removeEventListener('abort', off)
      unsubscribe()
    }
    // Some models deliver the first update inside subscribe itself.
    if (signal.aborted) off()
    else signal.addEventListener('abort', off, { once: true })
    return off
  }
  function commands(owner: object, names: readonly string[]) {
    const methods: Record<string, unknown> = Object.create(null)
    for (const name of names) {
      const member: unknown = Reflect.get(owner, name)
      if (member && typeof member === 'object') {
        methods[name] = commands(member, Object.keys(member))
        continue
      }
      if (typeof member !== 'function') continue
      methods[name] = (...args: unknown[]) => {
        ensure(signal)
        for (let i = 0; i < args.length; i++) args[i] = protect(args[i])
        if (owner === model && name === 'subscribe') return subscribe(member.bind(owner), args[0])
        const result = member.apply(owner, args)
        return owner === model && name === 'getSnapshot' && !trustedBuiltin ? structuredClone(result) : result
      }
    }
    return Object.freeze(methods)
  }
  return commands(model, exposed) as Partial<T>
}

/** Pure manifest views can present a statement or an explicitly requested business result. */
function declared(item: Entry): Mount {
  const { contribution: c } = item
  return ({ root, ui, api, signal }) => {
    const panel = ui.element('div', 'oa-plugin-body')
    const result = ui.element('output')
    const invoke = ui.element('button', 'oa-retry', c.label ?? item.plugin.record.manifest.name)
    if (c.text) panel.append(ui.element('p', '', c.text))
    if (c.api) {
      const id = c.api
      invoke.onclick = () => {
        if (signal.aborted || invoke.disabled) return
        invoke.disabled = true
        void api.invoke(id, c.payload).then((value) => {
          if (!signal.aborted) result.textContent = typeof value === 'string' ? value : JSON.stringify(value) ?? ''
        }, () => {
          if (!signal.aborted) result.textContent = '调用未完成'
        }).finally(() => { invoke.disabled = false })
      }
      panel.append(invoke, result)
    } else if (!c.text) panel.append(c.label ?? item.plugin.record.manifest.name)
    root.append(panel)
    return () => panel.remove()
  }
}

export type ViewServices = {
  given?: Pick<ViewContext, 'page' | 'settings'>
  chat?(root: HTMLElement, signal: AbortSignal, dropped: WeakSet<File>): ViewContext['chat']
  context(entry: Entry, signal: AbortSignal): Context
  reconnect(): void
  failure(entry: Entry): void
}

// A built-in plugin stays after a failure, and a broken view can fail on every frame. Mounting it again starts afresh.
const reported = new WeakSet<Entry['plugin']>()

/** Move rendering only. Disposing this handle doesn't cancel a command or release the owning model. */
export function view(root: HTMLElement, item: Entry, services: ViewServices, models?: Models, events?: ComponentEvents) {
  const life = new AbortController()
  const { signal } = life
  const revoke = () => life.abort()
  item.signal.addEventListener('abort', revoke, { once: true })
  const host = element('div', 'oa-plugin-view')
  host.dataset.oaPlugin = item.owner
  host.dataset.oaView = item.contribution.id
  host.style.display = 'contents'
  const fail = () => {
    if (signal.aborted || reported.has(item.plugin)) return
    reported.add(item.plugin)
    services.failure(item)
  }
  const base = services.context(item, signal)
  const model = base.tab && models?.model(base.tab)
  const dropped = new WeakSet<File>()
  const chat = services.chat?.(host, signal, dropped)
  const context: ViewContext = {
    ...(chat && { chat }),
    ...services.given,
    ...base, root: host,
    model: model && models && modelForView(model, models.exposed, signal, fail, item.plugin.record.kind === 'official'),
    closeSelf() { ensure(signal); events?.closeSelf() },
    reconnect() { ensure(signal); services.reconnect() },
    read(reading) {
      ensure(signal)
      if (reading === undefined) return events?.update({ reading })
      const { data } = readingPosition.strip().safeParse(reading)
      if (data) events?.update({ reading: data })
    },
    openLinked(point, kind) {
      ensure(signal)
      if (!item.plugin.entries.some(e => e.contribution.kind === 'link' && e.contribution.id === point)) {
        throw new BackendError('oa:error.forbidden')
      }
      if (kind.startsWith(item.owner + '.')) events?.open(point, { kind: kind as TabRecord['kind'] })
    },
  }
  let clean: ComponentView | undefined
  function dispose() {
    item.signal.removeEventListener('abort', revoke)
    try { clean?.dispose() } finally { host.remove() }
  }
  signal.addEventListener('abort', () => {
    try { dispose() } catch { services.failure(item) }
  }, { once: true })
  root.append(host)
  try {
    const result = (item.view ?? declared(item))(Object.freeze(context))
    if (result !== undefined && typeof result !== 'function' && typeof result?.dispose !== 'function') {
      void Promise.resolve(result).catch(() => {})
      throw new BackendError('oa:error.invalid')
    }
    if (typeof result === 'function') clean = { dispose: result }
    else if (result) clean = result
    reported.delete(item.plugin)
    if (signal.aborted) dispose()
  } catch (error) {
    revoke()
    throw error
  }
  function delegate(method: () => void) {
    if (signal.aborted) return
    try { method() } catch { fail() }
  }
  return {
    dispose: revoke,
    focus: () => delegate(() => clean?.focus?.()),
    onShow: () => delegate(() => clean?.onShow?.()),
    onHide: () => delegate(() => clean?.onHide?.()),
    onZoom: (zoom: number, reason?: 'resize') => delegate(() => clean?.onZoom?.(zoom, reason)),
    onDragStart: () => delegate(() => clean?.onDragStart?.()),
    onDragEnd: () => delegate(() => clean?.onDragEnd?.()),
    drop: (files: File[]) => delegate(() => {
      for (const file of files) dropped.add(file)
      clean?.drop?.(files)
    }),
  }
}
