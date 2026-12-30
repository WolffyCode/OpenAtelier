import type { guardClient, Program } from '@openatelier/backend-core-guard'
import { readEndpoints, recover } from '../host/records.ts'
import type { TerminalDown, TerminalInfo, TerminalPalette } from '@openatelier/contracts-backend'
import { terminalProtocol, type TerminalCreate } from '../protocol.ts'
import { Connection } from './connection.ts'
import type { Roster } from '../host/roster.ts'

const maxRunning = 64
const reconnectMs = 1500

type Endpoint = Awaited<ReturnType<typeof readEndpoints>>[number]
interface Layout {
  openTabs(): {
    getSnapshot(): { tabs: readonly { id: string; kind: string }[] } | null
    subscribe(changed: () => void, failed: (error: Error) => void): () => void
  }
}

interface Options {
  root: string
  prepare(): { version: string; program: Program }
  guard: Pick<ReturnType<typeof guardClient>, 'start' | 'get' | 'stop'>
  layout: Layout
  palette: TerminalPalette
  report(error: unknown): void
  opened?(cwd: string): void
}
interface Host {
  endpoint: Endpoint
  connection: Connection
  roster: Roster
  retiring?: Promise<void>
  disconnected: boolean
  connecting: boolean
  confirmedTabs: number | null
}

function name(version: string) { return `terminal:${version}` }

export async function openTerminalLink(options: Options) {
  const link = new TerminalLink(options)
  try {
    await link.start()
    return link
  } catch (error) {
    link.dispose()
    throw error
  }
}

export class TerminalLink {
  private readonly options: Options
  private runtime?: ReturnType<Options['prepare']>
  private readonly hosts = new Map<string, Host>()
  private readonly listeners = new Set<() => void>()
  private readonly creating = new Map<string, Promise<TerminalInfo>>()
  private readonly owners = new Map<string, Host>()
  private readonly lost = new Set<string>()
  private snapshot: TerminalInfo[] = []
  private readonly tabs: ReturnType<Layout['openTabs']>
  private readonly unsubscribe: () => void
  private tabRevision = 0
  private disposed = false
  private reconnect?: NodeJS.Timeout
  private rescan = false
  private syncing?: Promise<void> | undefined

  constructor(options: Options) {
    this.options = options
    this.tabs = options.layout.openTabs()
    this.unsubscribe = this.tabs.subscribe(
      () => {
        ++this.tabRevision
        return this.broadcastTabs().catch(options.report)
      },
      options.report,
    )
  }

  private tabIds() {
    const saved = this.tabs.getSnapshot()
    if (saved === null) return null
    return saved.tabs.filter(tab => tab.kind === 'oa:terminal').map(tab => tab.id)
  }

  private publish() {
    const items: TerminalInfo[] = []
    this.owners.clear()
    for (const host of this.hosts.values()) {
      for (const id of host.roster.hidden) this.owners.set(id, host)
      for (const item of host.roster.items) {
        this.owners.set(item.id, host)
        if (host.confirmedTabs === this.tabRevision) items.push(item)
      }
    }
    this.snapshot = items
    this.notify()
  }

  private notify() { for (const listener of this.listeners) listener() }

  private get current() { return [...this.hosts.values()].find(host => host.endpoint.version === this.runtime?.version) }

  /** False while the last roster may be out of date, including before the first one. */
  get connected() {
    const { current } = this
    return !!current && !current.disconnected && current.confirmedTabs !== null
  }

  private async retire({ version, pid, started }: Endpoint) {
    const { guard } = this.options
    const worker = await guard.get(name(version))
    if (worker?.pid !== pid || worker.started !== started || this.disposed) return
    await guard.stop(name(version))
  }

  private acceptRoster(host: Host) {
    if (this.hosts.get(host.endpoint.path) !== host || host.confirmedTabs !== this.tabRevision) return
    this.publish()
    if (host.retiring || host.endpoint.version === this.runtime?.version) return
    if (host.roster.items.length || host.roster.hidden.length) return
    host.retiring = this.retire(host.endpoint)
    void host.retiring.catch(this.options.report)
  }

  private confirmTabs(host: Host, revision: number) {
    if (revision !== this.tabRevision) return
    host.confirmedTabs = revision
    this.acceptRoster(host)
  }

  private connect(endpoint: Endpoint) {
    const revision = this.tabRevision
    const host: Host = {
      endpoint, disconnected: false, connecting: true, confirmedTabs: null,
      roster: this.hosts.get(endpoint.path)?.roster ?? { type: 'roster', items: [], hidden: endpoint.ids },
      connection: new Connection(endpoint, this.tabIds(), this.options.palette, (update) => {
        if (update.type === 'opened') {
          if (this.disposed || this.hosts.get(endpoint.path) !== host) return
          try { this.options.opened?.(update.cwd) } catch (error) { this.options.report(error) }
          return
        }
        host.roster = update
        this.acceptRoster(host)
      }, this.options.report),
    }
    // Each hello or tabs reply follows its full roster. An older reply cannot publish a newer revision.
    void host.connection.ready.then(() => {
      host.connecting = false
      this.confirmTabs(host, revision)
    }, (error) => {
      if (!this.disposed && endpoint.version !== this.runtime?.version) this.options.report(error)
    })
    this.hosts.set(endpoint.path, host)
    void host.connection.done.then(() => {
      if (this.hosts.get(endpoint.path) !== host) return
      host.disconnected = true
      this.notify()
      if (host.retiring) {
        this.hosts.delete(endpoint.path)
        this.publish()
        return
      }
      // A broken socket alone cannot mean the PTYs are gone. Keep routing ownership until discovery confirms it.
      if (this.syncing) this.rescan = true
      else this.retry(host.connecting ? reconnectMs : 0)
    })
    return host
  }

  /** Starts, and starts again until it succeeds. */
  retry(after = 0) {
    if (this.disposed) return
    clearTimeout(this.reconnect)
    this.reconnect = setTimeout(() => {
      void this.start().catch((error) => {
        this.options.report(error)
        this.retry(reconnectMs)
      })
    }, after)
  }

  start() {
    return this.syncing ??= this.discover().finally(() => {
      this.syncing = undefined
      if (this.rescan) this.retry(reconnectMs)
      this.rescan = false
    })
  }

  private async discover() {
    const { root, guard } = this.options
    // Preparation shares the connection retry loop. Pin the first complete copy for this backend.
    const { version, program } = this.runtime ??= this.options.prepare()
    let endpoints = await readEndpoints(root)
    if (this.disposed) return
    const lost = [...this.hosts.values()].filter(host => host.disconnected &&
      !endpoints.some(entry => entry.path === host.endpoint.path))
    if (!endpoints.some(entry => entry.version === version && entry.protocol === terminalProtocol)) {
      await guard.start(name(version), program)
      endpoints = await readEndpoints(root)
    } else if (lost.length) {
      // No new worker will run startup recovery when only a previous version died.
      await recover(root)
    }
    if (this.disposed) return
    const compatible = this.compatible(endpoints)
    if (!compatible.some(entry => entry.version === version)) throw new Error('没有找到终端进程的登记')
    for (const host of lost) {
      this.hosts.delete(host.endpoint.path)
      for (const { id, state } of host.roster.items) if (state === 'running') this.lost.add(id)
    }
    let current: Promise<void> | undefined
    for (const entry of compatible) {
      const existing = this.hosts.get(entry.path)
      const host = existing && !existing.disconnected ? existing : this.connect(entry)
      if (entry.version === version) {
        current = host.connection.ready
      } else if (host !== existing) {
        this.observePrevious(host)
      }
    }
    await current
    if (!this.disposed && lost.length) this.publish()
  }

  private compatible(endpoints: Endpoint[]) {
    return endpoints.filter((entry) => {
      if (entry.protocol === terminalProtocol || entry.protocol === terminalProtocol - 1) return true
      if (entry.protocol > terminalProtocol) {
        this.options.report(new Error(`终端进程协议更新（${entry.protocol}），保留但不连接`))
        return false
      }
      this.options.report(new Error(`终端进程协议过旧（${entry.protocol}），停止该进程及其终端`))
      void this.retire(entry).catch(this.options.report)
      return false
    })
  }

  private observePrevious(host: Host) {
    // A suspended process can accept a socket without ever answering hello. Retry only that handshake.
    const timer = setTimeout(() => host.connection.dispose(), reconnectMs)
    const clear = () => clearTimeout(timer)
    void host.connection.ready.then(clear, clear)
  }

  getSnapshot() { return this.snapshot }

  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private async broadcastTabs() {
    const command = { type: 'tabs' as const, tabs: this.tabIds() }
    const revision = this.tabRevision
    let current: Promise<void> | undefined
    for (const host of this.hosts.values()) {
      if (host.disconnected || host.retiring) continue
      const sent = host.connection.request(command).then(() => this.confirmTabs(host, revision))
      if (host.endpoint.version === this.runtime?.version) current = sent
      else void sent.catch(this.options.report)
    }
    await current
  }

  interrupted() {
    return this.snapshot.filter(item => item.state === 'running')
  }

  /** Whether this terminal went down with its process and has not been opened again. */
  isLost(id: string) { return this.lost.has(id) }

  has(id: string) { return this.owners.has(id) }

  private owner(id: string) {
    const host = this.owners.get(id)
    if (!host) throw new Error('终端不存在')
    return host.connection
  }

  private atCapacity(id: string) {
    const running = new Set(this.creating.keys())
    for (const { roster } of this.hosts.values()) {
      for (const id of roster.hidden) running.add(id)
      for (const item of roster.items) if (item.state === 'running') running.add(item.id)
    }
    running.delete(id)
    return running.size >= maxRunning
  }

  async create(options: TerminalCreate): Promise<TerminalInfo> {
    const { id } = options
    const pending = this.creating.get(id)
    if (pending) return pending
    const request = this.open(options)
    this.creating.set(id, request)
    try {
      const info = await request
      this.lost.delete(id)
      return info
    } finally { this.creating.delete(id) }
  }

  private async open(options: TerminalCreate) {
    const { id } = options
    const owner = this.owners.get(id)
    if (owner) {
      try {
        return await owner.connection.request<TerminalInfo>({ type: 'create', options, full: false })
      } catch (error) {
        // Only a roster that released this ID authorizes a new shell, never a socket error alone.
        if (this.owners.has(id) || this.disposed) throw error
        await owner.retiring
      }
    }
    const { current } = this
    if (!current) throw new Error('终端连接已断开')
    return current.connection.request<TerminalInfo>({ type: 'create', options, full: this.atCapacity(id) })
  }

  async attach(id: string, send: (frame: TerminalDown) => void) { return this.owner(id).attach(id, send) }
  async rename(id: string, title: string) { await this.owner(id).request({ type: 'rename', id, title }) }

  dispose() {
    this.disposed = true
    this.unsubscribe()
    clearTimeout(this.reconnect)
    for (const host of this.hosts.values()) host.connection.dispose()
    this.hosts.clear()
    this.owners.clear()
    this.listeners.clear()
  }
}
