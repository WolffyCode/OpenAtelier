/** The trusted composition root chooses built-ins. A package cannot grant itself a role or permission. */
import {
  acceptsPoint, apiIds, checkApiNames, isOpenPoint, parseCatalog, publicManifest, validateValue, type Json, type ApiDeclaration,
  type PluginCatalog, type PluginManifest, type PluginRecord,
} from '@openatelier/contracts-plugin'
import { BackendError, PluginFeed, type ManagementCatalog, type PluginProcess } from '@openatelier/contracts-backend'
import { inspectBundle, installed, maxPlugins, openRegistry, type Registry, type Receipt } from './store.ts'

type User = { receipt: Receipt; record: PluginRecord; process?: PluginProcess }
type Launch = (options: {
  record: PluginRecord
  source: string
  failed(reason: string): void
}) => Promise<PluginProcess>
type Change = { id: string | null; digest?: string; grants?: string[]; slot?: string; priority?: number }
const unavailable = () => new BackendError('oa:error.unavailable')

function requireAccess(allowed: unknown): asserts allowed {
  if (!allowed) throw new BackendError('oa:error.forbidden')
}

function user(receipt: Receipt): User {
  const { manifest, digest } = installed(receipt)
  const { priority, grants, failure } = receipt
  const record: PluginRecord = { kind: 'user', manifest, digest, priority, grants, enabled: false, state: 'disabled' }
  if (failure) {
    record.error = failure
    record.state = failure === 'startup' ? 'failed' : 'stopped'
  }
  return { receipt, record }
}

function missingCapability(manifest: PluginManifest, apis: ApiDeclaration[]) {
  for (const permission of manifest.permissions) {
    if (permission.startsWith('oa:user.') || isOpenPoint(permission)) continue
    if (permission === 'oa:frontend.run' || permission === 'oa:backend.run') continue
    if (!apis.some(api => api.permission === permission)) return `未知授权：${permission}`
  }
  for (const { api } of manifest.contributes) {
    if (!api || api.startsWith('oa:user.')) continue
    const entry = apis.find(item => item.id === api)
    if (!entry) return `未知接口：${api}`
    if (!manifest.permissions.includes(entry.permission)) return `缺少授权：${entry.permission}`
  }
}

function checkDependencies(manifest: PluginManifest, others: PluginManifest[], apis: ApiDeclaration[]) {
  const missing = missingCapability(manifest, apis)
  if (missing) throw new BackendError('oa:error.forbidden', missing)
  const requires = manifest.requires ?? []
  for (const id of requires) {
    if (!others.some(provider => provider.id === id)) throw new BackendError('oa:error.conflict', '缺少已启用的依赖插件')
  }
  const providers = [...others, manifest]
  const declarations = providers.flatMap(plugin => plugin.apis)
  checkApiNames(declarations)
  for (const item of manifest.contributes) {
    for (const [id, kind] of [[item.point, item.kind], [item.action, 'action']] as const) {
      if (!id || id.startsWith(manifest.id + '.')) continue
      requireAccess(acceptsPoint(id, kind, others) && manifest.permissions.includes(id))
      if (id.startsWith('oa:user.')) requireAccess(requires.some(plugin => id.startsWith(plugin + '.')))
    }
    if (item.api) {
      const api = declarations.find(entry => entry.id === item.api)
      requireAccess(api && manifest.permissions.includes(api.permission))
      if (api.type !== 'call') {
        throw new BackendError('oa:error.invalid', '声明的接口与调用方式不匹配')
      }
      if (!('method' in api) && item.payload !== undefined) validateValue(api.input, item.payload)
    }
  }
}

function builtin(manifest: PluginManifest, kind: PluginRecord['kind']): PluginRecord {
  return { kind, manifest, state: 'active', enabled: true, priority: 0 }
}

/** @param root Canonical data root held by the application's private lease.
 * @param official Trusted assembly entries, never parsed from user files.
 * @param launch Service-owned process launcher with a caller-bound gateway.
 * @param apis Active business declarations from the same table as their implementations.
 * @returns A catalog and serialized lifecycle controls that never expose the registry files.
 */
export function createPluginManager(root: string, official: PluginManifest[], launch: Launch, apis: ApiDeclaration[]) {
  const management = publicManifest.apis
  const ids = new Set(management.map(api => api.id))
  for (const api of apis) {
    if (ids.has(api.id)) throw new BackendError('oa:error.conflict', `能力声明冲突：${api.id}`)
    ids.add(api.id)
  }
  const core = { ...publicManifest, apis: [...apis, ...management] }
  const store = openRegistry(root)
  const fixed = [builtin(core, 'public'), ...official.map(manifest => builtin(manifest, 'official'))]
  const peers = new Set<PluginFeed<PluginCatalog>>()
  const releases = new Map<PluginRecord, Set<() => Promise<void>>>()

  function releaseOwned(record: PluginRecord) {
    const owned = releases.get(record)
    releases.delete(record)
    return Array.from(owned ?? [], release => release())
  }

  const users = new Map<string, User>()
  let preferences: Record<string,string> = {}
  let revision = 0
  let closed = false
  let blocked = false
  let chain = Promise.resolve()
  const records = () => [...fixed, ...Array.from(users.values(), current => current.record)]
  const active = () => records().filter(entry => entry.state === 'active')
  const manifests = () => active().map(entry => entry.manifest)

  function catalog(available = false): PluginCatalog {
    const plugins = records()
    if (available) {
      for (const { manifest, digest } of store.candidates(new Set(users.keys()))) {
        const error = missingCapability(manifest, core.apis)
        plugins.push({ kind: 'user', manifest, digest, enabled: false, state: 'available', priority: 0, ...(error && { error }) })
      }
    }
    return structuredClone(parseCatalog({
      revision, plugins, apis: manifests().flatMap(item => item.apis), preferences,
    }))
  }

  function settingsCatalog(): ManagementCatalog {
    let snapshot: PluginCatalog
    let settingsIssue: ManagementCatalog['settingsIssue']
    try {
      snapshot = catalog(true)
    } catch {
      // Staged files are optional and cannot invalidate a committed registry change.
      snapshot = catalog()
      settingsIssue = 'source'
    }
    if (blocked) settingsIssue = 'registry'
    const plugins = snapshot.plugins.filter(entry => entry.kind !== 'public')
    const apis = plugins.flatMap(entry => entry.enabled ? entry.manifest.apis : [])
    return { ...snapshot, plugins, apis, ...(settingsIssue && { settingsIssue }) }
  }

  function write(receipts: Receipt[], choices = preferences, disabled = fixed.filter(p => !p.enabled).map(p => p.manifest.id)) {
    const registry: Registry = { format: 'oa:plugins.1', revision: revision + 1, entries: receipts, preferences: choices, disabled }
    store.save(registry)
    revision++
    preferences = choices
  }

  function entries(replace?: User, receipt?: Receipt) {
    return Array.from(users.values()).flatMap((item) => {
      if (item !== replace) return [item.receipt]
      return receipt ? [receipt] : []
    })
  }

  function publish() {
    const snapshot = catalog()
    for (const feed of peers) feed.push(snapshot)
  }

  function serial<T>(job: () => Promise<T>) {
    const result = chain.then(job)
    chain = result.then(() => {}, () => {})
    return result
  }

  function markBlocked() {
    blocked = true
    fixed[0]!.error = '插件授权记录不可用，已停止变更'
  }

  function revoke(target: User, reason?: string) {
    const affected = new Set([target])
    for (const dependency of affected) {
      for (const current of users.values()) {
        if (current.record.enabled && current.record.manifest.requires?.includes(dependency.record.manifest.id)) {
          affected.add(current)
        }
      }
    }
    const next = new Map<User,Receipt>()
    for (const current of affected) {
      const failure = current === target ? reason : 'dependency'
      next.set(current, { ...current.receipt, enabled: false, failure })
    }
    try { write(Array.from(users.values(), value => next.get(value) ?? value.receipt)) } catch (error) {
      if (!reason) throw error
      markBlocked()
      revision++
    }
    const stops: Promise<void>[] = []
    for (const [current, receipt] of next) {
      const id = current.record.manifest.id
      users.set(id, user(receipt))
      stops.push(...releaseOwned(current.record))
      if (current.process) stops.push(current.process.close())
    }
    publish()
    return Promise.allSettled(stops)
  }

  async function enable(current: User, startup = false) {
    if (current.record.enabled) return
    const { manifest } = current.record
    checkDependencies(manifest, manifests(), core.apis)
    const receipt = { ...current.receipt, enabled: true, failure: undefined }
    const live = user(receipt)
    const source = receipt.files.backend
    let failed = false
    if (source !== null) {
      try {
        live.process = await launch({
          record: live.record, source,
          failed(reason) {
            failed = true
            void serial(async () => {
              if (!closed && users.get(manifest.id) === live) await revoke(live, reason)
            })
          },
        })
      } catch (error) {
        if (!closed) await revoke(current, 'startup')
        throw error
      }
    }
    try {
      if (closed || failed) throw unavailable()
      checkDependencies(manifest, manifests(), core.apis)
      if (!startup) write(entries(current, receipt))
      live.record.enabled = true
      live.record.state = 'active'
      users.set(manifest.id, live)
      if (startup) revision++
      publish()
    } catch (error) {
      await live.process?.close()
      throw error
    }
  }

  async function restore() {
    try {
      const state = store.load()
      revision = state.revision
      preferences = state.preferences
      for (const entry of fixed) {
        if (entry.kind === 'official' && state.disabled.includes(entry.manifest.id)) {
          entry.enabled = false
          entry.state = 'disabled'
        }
      }
      for (const receipt of state.entries) {
        const entry = user(receipt)
        const id = entry.record.manifest.id
        if (users.has(id)) throw new BackendError('oa:error.invalid')
        users.set(id, entry)
      }
      catalog()
    } catch {
      users.clear()
      preferences = {}
      revision = 0
      markBlocked()
      return
    }
    const waiting = new Set(Array.from(users.values()).filter(item => item.receipt.enabled))
    while (waiting.size && !closed) {
      const ready = [...waiting].filter(item =>
        !item.record.manifest.requires?.some(id => !active().some(entry => entry.manifest.id === id)))
      if (!ready.length) {
        for (const item of waiting) await revoke(item, 'dependency')
        break
      }
      for (const item of ready) {
        waiting.delete(item)
        if (closed) break
        try {
          await enable(item, true)
        } catch {
          if (!closed && users.get(item.record.manifest.id) === item) await revoke(item, 'startup')
        }
      }
    }
  }

  function inspect(bundle: unknown): PluginRecord {
    if (closed || blocked) throw unavailable()
    const { manifest, digest } = inspectBundle(bundle)
    if (users.has(manifest.id) || users.size >= maxPlugins) throw new BackendError('oa:error.conflict')
    checkDependencies(manifest, manifests(), core.apis)
    return { kind: 'user', manifest, digest, enabled: false, state: 'available', priority: 0 }
  }

  function install(id: string, input: Change, bundle?: unknown) {
    if (users.has(id) || users.size >= maxPlugins) throw new BackendError('oa:error.conflict')
    const source = bundle === undefined ? store.candidate(id) : inspectBundle(bundle)
    requireAccess(source.manifest.id === id && source.digest === input.digest)
    const grants = input.grants ?? []
    const priority = Math.min(10_000, 1 + Math.max(0, ...Array.from(users.values(), p => p.record.priority)))
    const receipt = { files: source.files, digest: source.digest, grants, priority, enabled: false }
    const entry = user(receipt)
    checkDependencies(source.manifest, manifests(), core.apis)
    write([...entries(), receipt])
    users.set(id, entry)
    publish()
  }

  async function manage(action: string, input: Change, revisionSeen?: number, bundle?: unknown): Promise<Json> {
    return serial(async () => {
      if (closed || blocked) throw unavailable()
      if (bundle !== undefined) requireAccess(action === apiIds.install && revisionSeen !== undefined)
      if (revisionSeen !== undefined && revisionSeen !== revision) throw new BackendError('oa:error.conflict')
      const { id, priority, slot } = input
      if (action === apiIds.prefer) {
        requireAccess(slot && isOpenPoint(slot, manifests()))
        const choices = { ...preferences }
        if (id === null) delete choices[slot]
        else {
          const entry = active().find(value => value.manifest.id === id)
          requireAccess(entry && entry.kind !== 'public' && entry.manifest.contributes.some(item => item.point === slot))
          choices[slot] = id
        }
        write(entries(), choices)
        publish()
        return { revision }
      }
      requireAccess(id)
      const builtin = fixed.find(entry => entry.manifest.id === id)
      if (builtin) {
        requireAccess(builtin.kind === 'official' && (action === apiIds.enable || action === apiIds.disable))
        const enabled = action === apiIds.enable
        if (enabled !== builtin.enabled) {
          if (!enabled && active().some(entry => entry.manifest.requires?.includes(id))) {
            throw new BackendError('oa:error.conflict', '请先停用依赖此插件的其他插件')
          }
          const disabled = fixed.filter(p => p === builtin ? !enabled : !p.enabled).map(p => p.manifest.id)
          write(entries(), preferences, disabled)
          builtin.enabled = enabled
          builtin.state = enabled ? 'active' : 'disabled'
          if (!enabled) await Promise.all(releaseOwned(builtin))
          publish()
        }
        return { revision }
      }
      if (action === apiIds.install) install(id, input, bundle)
      else {
        const current = users.get(id)
        if (!current) throw new BackendError('oa:error.not-found')
        switch (action) {
          case apiIds.enable: await enable(current); break
          case apiIds.disable: await revoke(current); break
          case apiIds.priority: {
            if (priority === undefined || !Number.isInteger(priority) || Math.abs(priority) > 10_000) throw new BackendError('oa:error.invalid')
            const receipt = { ...current.receipt, priority }
            write(entries(current, receipt))
            current.receipt = receipt
            current.record.priority = priority
            publish()
            break
          }
          case apiIds.uninstall: {
            if (current.record.enabled) await revoke(current)
            const choices = Object.fromEntries(Object.entries(preferences)
              .filter(([slot, owner]) => owner !== id && !slot.startsWith(id + '.')))
            write(entries(users.get(id)), choices)
            users.delete(id)
            publish()
            break
          }
          default: throw new BackendError('oa:error.not-found')
        }
      }
      return { revision }
    })
  }

  return {
    start: () => serial(restore), manage, catalog, settingsCatalog, inspect,
    changes() {
      if (closed) throw unavailable()
      const feed = new PluginFeed<PluginCatalog>(() => peers.delete(feed))
      peers.add(feed)
      feed.push(catalog())
      return feed
    },
    module(digest: string) {
      const current = [...users.values()].find(item => item.record.digest === digest && item.record.enabled)
      return current?.receipt.files.frontend ?? undefined
    },
    webPlugin(id: string) {
      const record = active().find(item => item.kind !== 'public' && item.manifest.id === id)
      requireAccess(record)
      return record
    },
    lookup(id: string) {
      const provider = active().find(p => p.manifest.apis.some(item => item.id === id))
      const api = provider?.manifest.apis.find(item => item.id === id)
      if (!provider || !api) throw new BackendError('oa:error.not-found')
      return { provider, api, process: users.get(provider.manifest.id)?.process }
    },
    track(caller: PluginRecord, release: () => Promise<void>) {
      let owned = releases.get(caller)
      if (!owned) releases.set(caller, owned = new Set())
      owned.add(release)
      return () => owned.delete(release)
    },
    allowed(caller: PluginRecord) {
      return !closed && caller.enabled && (caller.kind === 'official' ? fixed.includes(caller) : users.get(caller.manifest.id)?.record === caller)
    },
    async close() {
      closed = true
      await chain
      for (const peer of peers) peer.end()
      await Promise.allSettled([...releases.keys()].flatMap(releaseOwned))
      await Promise.allSettled(Array.from(users.values(), current => current.process?.close()))
      users.clear()
    },
  }
}
export type PluginManager = ReturnType<typeof createPluginManager>
