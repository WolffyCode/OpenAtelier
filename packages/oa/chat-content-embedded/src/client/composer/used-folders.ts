/** Folder suggestions and selection adapted from Paseo v0.22.4. See packages/oa/NOTICE. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { proseWithoutKeys, type BackendCalls, type HostBackend, type ProviderOverride } from '@openatelier/backend-contract'

type Answer = Awaited<ReturnType<BackendCalls['project.suggest']>>
type Suggestion = Answer['suggestions'][number]
type Cli = 'Claude' | 'Codex'
interface Agent {
  readonly id: string
  readonly unlisted?: boolean
  readonly removed?: boolean
  readonly suppliers: readonly { readonly id: string; readonly unlisted?: boolean }[]
}
interface Source {
  readonly provider: string
  readonly cli: Cli
  readonly directory?: string
}
interface Reading {
  readonly source: Source
  readonly suggestions: readonly Suggestion[]
  readonly errors: readonly string[]
  readonly pending?: Promise<void>
  readonly answeredAt?: number
}
interface Folder extends Suggestion {
  readonly checked: boolean
  readonly commands: readonly Cli[]
  readonly pathLabel: string
  readonly failure?: string | null
}
interface Panel {
  readonly rows: readonly Folder[]
  readonly reading: readonly Cli[]
  readonly errors: readonly { cli: Cli; message: string }[]
  readonly empty?: 'none' | 'failed'
  readonly selected: number
  readonly canAdd: boolean
  readonly adding: boolean
  readonly online: boolean
}
interface Options {
  readonly home: string
  readonly project: Pick<HostBackend['project'], 'suggest'>
  /** The folder picker registers a folder locally. Rejection leaves the folder in the list. */
  addProject(path: string): Promise<{ ok: true } | { ok: false; error: string | null }>
}

const cacheMs = 5 * 60 * 1000
const recentMs = 30 * 24 * 60 * 60 * 1000
const frequent = 3
const limit = 50

function sourcesFor(agents: readonly Agent[], providers: Readonly<Record<string, ProviderOverride>>, home: string): Source[] {
  const sources: Source[] = []
  const directories = new Set<string>()
  for (const agent of agents) {
    if (agent.unlisted || agent.removed) continue
    for (const { id, unlisted } of agent.suppliers) {
      if (unlisted || providers[id]?.enabled === false) continue
      if (agent.id === 'codex') {
        sources.push({ provider: id, cli: 'Codex' })
        continue
      }
      if (agent.id !== 'claude-code') continue
      const setting = providers[id]?.env?.CLAUDE_CONFIG_DIR || providers.claude?.env?.CLAUDE_CONFIG_DIR || '~/.claude'
      const absolute = setting.startsWith('~/') ? home + setting.slice(1) : setting
      const directory = absolute.replace(/\/+$/u, '') || '/'
      if (directories.has(directory)) continue
      directories.add(directory)
      sources.push({ provider: id, cli: 'Claude', directory })
    }
  }
  return sources
}

function mergeProviderSuggestions(readings: readonly Reading[], listed: ReadonlySet<string>) {
  const byRoot = new Map<string, Suggestion & { commands: Cli[] }>()
  for (const { source, suggestions } of readings) {
    for (const suggestion of suggestions) {
      const { rootPath, sessionCount, providerIds, lastActivityAt } = suggestion
      if (listed.has(rootPath)) continue
      const previous = byRoot.get(rootPath)
      if (!previous) {
        byRoot.set(rootPath, { ...suggestion, commands: [source.cli] })
        continue
      }
      byRoot.set(rootPath, {
        ...previous, sessionCount: previous.sessionCount + sessionCount,
        lastActivityAt: previous.lastActivityAt > lastActivityAt ? previous.lastActivityAt : lastActivityAt,
        providerIds: [...new Set([...previous.providerIds, ...providerIds])].sort(),
        commands: [...new Set([...previous.commands, source.cli])],
      })
    }
  }
  return [...byRoot.values()].sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt))
}

function reason(error: unknown): string {
  if (error && typeof error === 'object' && 'userMessage' in error && typeof error.userMessage === 'string') {
    return proseWithoutKeys(error.userMessage)
  }
  return proseWithoutKeys(error instanceof Error ? error.message : String(error))
}

/** One host's folder picker. Opening the ordinary project menu does not start discovery. */
export class UsedFolders {
  private readings = new Map<string, Reading>()
  private readonly choices = new Map<string, boolean>()
  private readonly failures = new Map<string, string | null>()
  private listed = new Set<string>()
  private visible = false
  private adding = false
  private online = true
  readonly current = createSnapshotStore<Panel | undefined>(undefined)

  /** @param options - selected host and the same registration action used by the folder picker. */
  constructor(private readonly options: Options) {}

  /** Start independent reads, publishing each answer as it arrives. */
  open(agents: readonly Agent[], providers: Readonly<Record<string, ProviderOverride>>, listed: ReadonlySet<string>): Promise<void> {
    if (this.adding) return Promise.resolve()
    this.visible = true
    this.listed = new Set(listed)
    const next = new Map<string, Reading>()
    for (const source of sourcesFor(agents, providers, this.options.home)) {
      const cached = this.readings.get(source.provider)
      if (cached && cached.source.directory === source.directory && cached.source.cli === source.cli) {
        next.set(source.provider, cached)
      } else {
        next.set(source.provider, { source, suggestions: [], errors: [] })
      }
    }
    this.readings = next
    return this.read()
  }

  /** Late provider replies still populate the cache, without opening or updating a closed panel. */
  close(): void {
    if (this.adding) return
    this.visible = false
    this.choices.clear()
    this.failures.clear()
    this.current.set(undefined)
  }

  async setOnline(online: boolean): Promise<void> {
    if (online === this.online) return
    this.online = online
    if (!online) {
      for (const [id, reading] of this.readings) {
        // Invalidate the pending request before a late answer can replace a newer one after reconnect.
        if (reading.pending) this.readings.set(id, { source: { ...reading.source }, suggestions: reading.suggestions, errors: [] })
      }
    }
    if (this.visible && online) await this.read()
    else this.publish()
  }

  check(path: string, checked: boolean): void {
    if (!this.visible || this.adding || !this.online) return
    this.choices.set(path, checked)
    this.publish()
  }

  /** Freeze the current selection and order. A newly preselected result waits for the next click. */
  async add(): Promise<void> {
    const panel = this.current.getSnapshot()
    if (!panel?.canAdd) return
    this.adding = true
    this.publish()
    try {
      for (const { rootPath, checked } of panel.rows) {
        if (!this.online) break
        if (!checked) continue
        this.failures.delete(rootPath)
        try {
          const result = await this.options.addProject(rootPath)
          if (result.ok) this.listed.add(rootPath)
          else this.failures.set(rootPath, result.error === null ? null : proseWithoutKeys(result.error))
        } catch (error) {
          this.failures.set(rootPath, reason(error))
        }
        this.publish()
      }
    } finally {
      this.adding = false
      this.publish()
    }
    if (this.online && !this.failures.size && !this.current.getSnapshot()?.selected) this.close()
  }

  private async read(): Promise<void> {
    const now = Date.now()
    const since = new Date(now)
    since.setUTCFullYear(since.getUTCFullYear() - 1)
    const waiting: Promise<void>[] = []
    for (const [id, reading] of this.readings) {
      if (!this.online) break
      if (reading.pending) {
        waiting.push(reading.pending)
        continue
      }
      if (reading.answeredAt !== undefined && now - reading.answeredAt < cacheMs) continue
      const pending = this.readOne(reading, since.toISOString())
      this.readings.set(id, { source: reading.source, suggestions: reading.suggestions, errors: [], pending })
      waiting.push(pending)
    }
    this.publish()
    await Promise.all(waiting)
  }

  private async readOne(previous: Reading, since: string): Promise<void> {
    const { source } = previous
    let answer: Reading
    try {
      const result = await this.options.project.suggest({ providers: [source.provider], since, limit })
      const errors = result.providerErrors.map(error => proseWithoutKeys(error.message))
      if (errors.length) {
        // A partial answer updates known folders without counting the same provider's earlier rows twice.
        const rows = new Map(previous.suggestions.map(item => [item.rootPath, item]))
        for (const item of result.suggestions) rows.set(item.rootPath, item)
        answer = { source, suggestions: [...rows.values()], errors }
      } else {
        answer = { source, suggestions: result.suggestions, errors, answeredAt: Date.now() }
      }
    } catch (error) {
      // A refresh that fails, or loses the connection, does not take away the folders already shown.
      answer = { source, suggestions: previous.suggestions, errors: [reason(error)] }
    }
    if (this.readings.get(source.provider)?.source !== source) return
    this.readings.set(source.provider, answer)
    this.publish()
  }

  private publish(): void {
    if (!this.visible) return
    const readings = [...this.readings.values()]
    const errors = readings.flatMap(({ source, errors }) => errors.map(message => ({ cli: source.cli, message })))
    const reading = [...new Set(readings.filter(item => item.pending !== undefined).map(item => item.source.cli))]
    const now = Date.now()
    const home = this.options.home
    const rows = mergeProviderSuggestions(readings, this.listed).map((item): Folder => {
      const path = item.rootPath
      const recent = now - Date.parse(item.lastActivityAt) <= recentMs
      const checked = this.choices.get(path) ?? (recent && item.sessionCount >= frequent)
      const pathLabel = path.startsWith(home + '/') ? '~' + path.slice(home.length) : path
      const failure = this.failures.get(path)
      return { ...item, checked, pathLabel, ...(failure !== undefined && { failure }) }
    })
    const selected = rows.filter(row => row.checked).length
    this.current.set({
      rows, errors, reading, selected, online: this.online, adding: this.adding,
      canAdd: this.online && !this.adding && selected > 0,
      ...(!rows.length && !reading.length && this.online && { empty: errors.length ? 'failed' : 'none' }),
    })
  }
}
