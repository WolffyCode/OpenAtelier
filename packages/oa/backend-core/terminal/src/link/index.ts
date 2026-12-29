import type { guardClient, Program } from '@openatelier/backend-core-guard'
import { readEndpoints, recover } from '../host/records.ts'
import { terminalProtocol, type Palette, type TerminalCommand, type TerminalCreate, type TerminalDown, type TerminalInfo } from '../protocol.ts'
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
  version: string
  program: Program
  guard: Pick<ReturnType<typeof guardClient>, 'start' | 'get' | 'stop'>
  layout: Layout
  palette: Palette
  report(error: unknown): void
}
interface Host {
  endpoint: Endpoint
  connection: Connection
  roster: Roster
  retiring: boolean
  disconnected: boolean
  connecting: boolean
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
  private readonly hosts = new Map<string, Host>()
  private readonly listeners = new Set<() => void>()
  private readonly creating = new Map<string, Promise<TerminalInfo>>()
  private readonly owners = new Map<string, Host>()
  private snapshot: TerminalInfo[] = []
  private readonly tabs: ReturnType<Layout['openTabs']>
  private readonly unsubscribe: () => void
  private palette: Palette
  private disposed = false
  private reconnect?: NodeJS.Timeout
  private rescan = false
  private syncing?: Promise<void> | undefined

  constructor(options: Options) {
    this.options = options
    this.palette = options.palette
    this.tabs = options.layout.openTabs()
    this.unsubscribe = this.tabs.subscribe(
      () => this.broadcast({ type: 'tabs', tabs: this.tabIds() }).catch(options.report),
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
        items.push(item)
      }
    }
    this.snapshot = items
    for (const listener of this.listeners) listener()
  }

  private async retire(host: Host) {
    const { version, pid, started } = host.endpoint
    const { guard } = this.options
    const worker = await guard.get(name(version))
    if (worker?.pid !== pid || worker.started !== started || this.disposed) return
    await guard.stop(name(version))
  }

  private connect(endpoint: Endpoint) {
    const host: Host = {
      endpoint, retiring: false, disconnected: false, connecting: true,
      roster: this.hosts.get(endpoint.path)?.roster ?? { type: 'roster', items: [], hidden: endpoint.ids },
      connection: new Connection(endpoint, this.tabIds(), this.palette, (roster) => {
        if (this.hosts.get(endpoint.path) !== host) return
        host.roster = roster
        this.publish()
        if (!host.retiring && endpoint.version !== this.options.version && !roster.items.length && !roster.hidden.length) {
          host.retiring = true
          void this.retire(host).catch(this.options.report)
        }
      }, this.options.report),
    }
    this.hosts.set(endpoint.path, host)
    void host.connection.done.then(() => {
      if (this.hosts.get(endpoint.path) !== host) return
      host.disconnected = true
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

  private retry(after: number) {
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
    const { root, guard, version, program } = this.options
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
    const compatible = endpoints.filter(entry => entry.protocol === terminalProtocol)
    if (!compatible.some(entry => entry.version === version)) throw new Error('没有找到终端进程的登记')
    for (const host of lost) this.hosts.delete(host.endpoint.path)
    let current: Promise<void> | undefined
    for (const entry of compatible) {
      const existing = this.hosts.get(entry.path)
      const host = existing && !existing.disconnected ? existing : this.connect(entry)
      if (entry.version === version) {
        current = host.connection.ready.then(() => { host.connecting = false })
      } else if (host !== existing) {
        this.observePrevious(host)
      }
    }
    await current
    if (!this.disposed && lost.length) this.publish()
  }

  private observePrevious(host: Host) {
    // A suspended process can accept a socket without ever answering hello. Retry only that handshake.
    const timer = setTimeout(() => host.connection.dispose(), reconnectMs)
    void host.connection.ready.then(() => {
      host.connecting = false
    }, (error) => {
      if (!this.disposed) this.options.report(error)
    }).finally(() => clearTimeout(timer))
  }

  getSnapshot() { return this.snapshot }

  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private async broadcast(command: Extract<TerminalCommand, { type: 'tabs' | 'palette' }>) {
    const connected = [...this.hosts.values()].filter(host => !host.disconnected && !host.retiring)
    await Promise.all(connected.map((host) => {
      const request = host.connection.request(command)
      if (!host.connecting) return request
      void request.catch(this.options.report)
    }))
  }

  setPalette(palette: Palette) {
    this.palette = palette
    return this.broadcast({ type: 'palette', palette })
  }

  interrupted(nextProtocol?: number) {
    if (nextProtocol === terminalProtocol) return []
    return this.snapshot.filter(item => item.state === 'running')
  }

  private owner(id: string) {
    const host = this.owners.get(id)
    if (!host) throw new Error('终端不存在')
    return host.connection
  }

  private atCapacity() {
    const running = new Set(this.creating.keys())
    for (const { roster } of this.hosts.values()) {
      for (const id of roster.hidden) running.add(id)
      for (const item of roster.items) if (item.state === 'running') running.add(item.id)
    }
    return running.size >= maxRunning
  }

  async create(options: TerminalCreate): Promise<TerminalInfo> {
    const { id } = options
    const pending = this.creating.get(id)
    if (pending) return pending
    const destination = this.owners.get(id) ?? [...this.hosts.values()].find(host => host.endpoint.version === this.options.version)
    if (!destination) throw new Error('终端连接已断开')
    const request = destination.connection.request<TerminalInfo>({ type: 'create', options, full: this.atCapacity() })
    this.creating.set(id, request)
    try { return await request } finally { this.creating.delete(id) }
  }

  async attach(id: string, send: (frame: TerminalDown) => void) { return this.owner(id).attach(id, send) }
  async close(id: string) { await this.owner(id).request({ type: 'close', id }) }
  async rename(id: string, title: string) { await this.owner(id).request({ type: 'rename', id, title }) }
  async insert(id: string, text: string, timeoutMs: number) {
    return this.owner(id).request<boolean>({ type: 'insert', id, text, timeoutMs })
  }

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
