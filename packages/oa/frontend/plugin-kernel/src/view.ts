import { BackendError } from '@openatelier/contracts-backend'
import type { ComponentEvents, ComponentView, TabRecord } from '@openatelier/frontend-canvas'
import { element } from '@openatelier/frontend-ui-base'
import { ensure, type Entry } from './registration.ts'
import type { Context, Dispose, Mount, ViewContext } from './types.ts'

/** A view's model commands and callbacks expire when the view is removed, even if another view owns the same model. */
export function modelForView(model: object, signal: AbortSignal, failure: () => void, trustedBuiltin: boolean) {
  const allowed = ['getSnapshot', 'subscribe', 'setProvider', 'setDraft', 'send', 'stop', 'respond', 'refresh']
  const methods: Record<string, (...args: unknown[]) => unknown> = {}
  for (const name of allowed) {
    const method: unknown = Reflect.get(model, name)
    if (typeof method !== 'function') continue
    methods[name] = (...args: unknown[]) => {
      ensure(signal)
      if (name === 'subscribe') {
        const fn = args[0]
        if (typeof fn !== 'function') throw new BackendError('oa:error.invalid')
        const unsubscribe: Dispose = method.call(model, () => {
          if (signal.aborted) return
          try {
            const result = fn()
            if (result instanceof Promise) void result.catch(failure)
          } catch { failure() }
        })
        let active = true
        const off = () => {
          if (!active) return
          active = false
          signal.removeEventListener('abort', off)
          unsubscribe()
        }
        signal.addEventListener('abort', off, { once: true })
        return off
      }
      const value = method.apply(model, args)
      return name === 'getSnapshot' && !trustedBuiltin ? structuredClone(value) : value
    }
  }
  return Object.freeze(methods)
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
        void api.invoke(id, c.payload ?? {}).then((value) => {
          if (!signal.aborted) result.textContent = typeof value === 'string' ? value : JSON.stringify(value)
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
  context(entry: Entry, signal: AbortSignal): Context
  reconnect(): void
  failure(entry: Entry): void
}

/** Move rendering only. Disposing this handle doesn't cancel a command or release the owning model. */
export function view(root: HTMLElement, item: Entry, services: ViewServices, model?: object, events?: ComponentEvents) {
  const life = new AbortController()
  const { signal } = life
  const revoke = () => life.abort()
  item.signal.addEventListener('abort', revoke, { once: true })
  const host = element('div', 'oa-plugin-view')
  host.dataset.oaPlugin = item.owner
  host.dataset.oaView = item.contribution.id
  host.style.display = 'contents'
  const fail = () => { if (!signal.aborted) services.failure(item) }
  const context: ViewContext = {
    ...services.context(item, signal), root: host,
    model: model && modelForView(model, signal, fail, item.plugin.record.kind === 'official'),
    reconnect() { ensure(signal); services.reconnect() },
    read(scroll) {
      ensure(signal)
      if (scroll === undefined || (Number.isFinite(scroll) && scroll >= 0)) events?.update({ scroll })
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
    drop: (files: File[]) => delegate(() => clean?.drop?.(files)),
  }
}
