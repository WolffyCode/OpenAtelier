/** The agent plugins, skills, MCP servers and instructions of this Host, and what a Session carries of them. */
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { realpath } from 'node:fs/promises'
import { basename, isAbsolute } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { credentialKey, type CredentialProvider } from '@deepseek-ai/dsh-credentials'
import type {
  ExtensionState, MarketOrigin, McpServerEntry, McpServerId, McpServerInput, PartSupport, PluginContents, PluginEntry, PluginId,
  PluginPreview, PluginReach, SkillEntry, SkillId, SkillPreview,
} from '@openatelier/agent-contracts/extensions'
import type {
  Adoption, Carried, CarriedPlugin, CarriedServer, ExtensionLibrary, FetchedPackage, ListedServer, Resources, ResourceSource,
} from '@openatelier/agent-contracts/host'
import type { AgentId } from '@openatelier/agent-contracts/public'
import type { EarlierStore } from './earlier-texts.ts'
import type { ExtensionStore, StoredExtensions } from './extension-store.ts'
import { failure } from './failures.ts'
import { filledIn, mergedTransport, missingFrom, newerServer, serverEntry, serverNameFrom } from './market-servers.ts'
import { newerThan } from './newer.ts'
import type { PluginCopies, SkillCopies, Staged } from './plugin-copies.ts'
import { plainName, type PluginPackage, reachOf, readPluginPackage, UnusablePackage } from './plugin-package.ts'
import { Skills } from './skills.ts'
import { Changes } from './subscriptions.ts'

type StoredPlugin = StoredExtensions['plugins'][number]
type StoredServer = StoredExtensions['mcpServers'][number]
type AcpServer = NonNullable<CarriedServer['server']>
/** Where a plugin comes from: a directory the user chose, or a market, which names the directory of the copy. */
type PluginOrigin = { readonly path: string } | { readonly market: MarketOrigin; readonly folder: string }

/** Where the secrets of MCP servers are kept. */
export type SecretStore = Pick<CredentialProvider, 'readRecord' | 'modifyRecord' | 'deleteRecord'>

const secretScope = 'openatelier-mcp'
const emptyContents: PluginContents = { skills: [], commands: [], agents: [], hooks: [], mcpServers: [], other: [] }
/** Agents build tool names from it. The daemon brings a server called `paseo`, and those of plugins are called `plugin_…`. */
const serverName = /^(?!(?:paseo|openatelier)$|plugin_)[\w-]{1,64}$/u
const headerName = /^[\w!#$%&'*+.^`|~-]+$/u

/** Read afresh, since a wait can end it. */
function isAborted({ aborted }: AbortSignal): boolean { return aborted }

function secretKey(id: McpServerId) {
  return credentialKey(secretScope, `server-${id}`)
}

function checkTransport({ transport }: McpServerInput): void {
  const names = transport.variables.map(({ name }) => name)
  const isCommand = transport.type === 'stdio'
  const isReachable = isCommand ? transport.command.trim() !== '' : /^https?:\/\//u.test(transport.url) && URL.canParse(transport.url)
  const areNamed = names.every(name => (isCommand ? name !== '' && !/[=\0]/u.test(name) : headerName.test(name)))
  if (!isReachable || !areNamed || new Set(names).size !== names.length) throw failure('invalid')
}

/** The form agents take, with the values of the secrets. */
function serverFor(server: StoredServer, secrets: Readonly<Record<string, string>>): AcpServer | undefined {
  const { name, transport } = server
  if (missingFrom(server).length > 0) return undefined
  const values = transport.variables.map(variable => (
    { name: variable.name, value: variable.secret ? secrets[variable.name] : variable.value }
  ))
  const known = values.flatMap(({ name: variable, value }) => (value === undefined ? [] : [{ name: variable, value }]))
  if (known.length !== values.length) return undefined
  return transport.type === 'stdio'
    ? { name, command: transport.command, args: [...transport.args], env: known }
    : { type: transport.type, name, url: transport.url, headers: known }
}

/** Owns the stored extensions, and the copies of the plugins and skills among them. */
export class Extensions implements ResourceSource, ExtensionLibrary {
  private readonly agents = new Map<AgentId, readonly PartSupport[]>()
  private readonly changes = new Changes()
  private revision = 0
  /** Plugins whose source held something else when a reader last began to follow. */
  private outdated: ReadonlySet<PluginId> = new Set()
  private readonly skills: Skills

  constructor(
    private readonly store: Pick<ExtensionStore, 'path' | 'state' | 'update'>, private readonly secrets: SecretStore,
    private readonly copies: PluginCopies, private readonly skillCopies: SkillCopies, readonly earlier: EarlierStore,
  ) {
    this.skills = new Skills(store, skillCopies)
  }

  /** Takes note of an agent for as long as it is registered.
   * @param ids Agents of one provider.
   * @param support The plugin parts they take.
   * @returns Forgets them.
   */
  serve(ids: readonly AgentId[], support: readonly PartSupport[]): () => void {
    for (const id of ids) this.agents.set(id, support)
    this.publish()
    return () => {
      for (const id of ids) this.agents.delete(id)
      this.publish()
    }
  }

  /** Whether a source holds something else is looked up once, as the following begins. */
  async *follow(signal: AbortSignal): AsyncIterable<ExtensionState> {
    let shown: ExtensionState | undefined
    // Every file of the sources is read, so not again for each change made here.
    const { plugins } = this.store.state
    const looks = Promise.all(plugins.map(plugin => this.copies.isOutdated(plugin)))
    const [isOutdated] = await Promise.all([looks, this.skills.lookAtSources()])
    this.outdated = new Set(plugins.filter((_plugin, index) => isOutdated[index]).map(({ id }) => id))
    while (!signal.aborted) {
      const { revision } = this
      const state = await this.state()
      if (!isDeepStrictEqual(state, shown)) yield state
      shown = state
      try {
        await this.changes.until(() => this.revision !== revision, signal)
      } catch (error) {
        // Only the reader leaving ends the wait early.
        if (!isAborted(signal)) throw error
      }
    }
  }

  async inspectPlugin(path: string): Promise<PluginPreview> {
    return this.read(path, root => this.copies.staged(root, async ({ directory, fingerprint }) => (
      { ...this.described(await readPluginPackage(directory)), path: root, fingerprint }
    )))
  }

  async addPlugin(path: string, fingerprint: string): Promise<PluginEntry> {
    const plugin = await this.read(path, root => this.copies.staged(root, async (copy) => {
      if (copy.fingerprint !== fingerprint) throw failure('stale')
      return this.keep(copy, { path: root }, this.store.state.plugins.find(entry => entry.path === root))
    }))
    this.publish()
    return this.entry(plugin)
  }

  async inspectSkill(path: string): Promise<SkillPreview> {
    return this.read(path, root => this.skills.inspect(root))
  }

  async addSkill(path: string, fingerprint: string): Promise<SkillEntry> {
    const skill = await this.read(path, root => this.skills.add(root, fingerprint))
    this.publish()
    return skill
  }

  async removeSkill(id: SkillId): Promise<void> {
    await this.skills.remove(id)
    this.publish()
  }

  added(): ReturnType<ExtensionLibrary['added']> {
    const { plugins, skills, mcpServers } = this.store.state
    const from = <Id extends PluginId | SkillId | McpServerId>(
      kind: 'plugin' | 'skill' | 'mcp', entries: readonly { readonly id: Id; readonly market?: MarketOrigin }[],
    ) => entries.flatMap(({ id, market }) => (market === undefined ? [] : [{ id, kind, market }]))
    return [...from('plugin', plugins), ...from('skill', skills), ...from('mcp', mcpServers)]
  }

  async adoptPackage(fetched: FetchedPackage): Promise<Adoption> {
    try {
      const adoption = await (fetched.kind === 'skill' ? this.skills.adopt(fetched) : this.adoptPlugin(fetched))
      this.publish()
      return adoption
    } catch (error) {
      if (error instanceof UnusablePackage) return { kind: 'refused', why: error.why, detail: error.message }
      throw error
    }
  }

  async adoptServer(listed: ListedServer, replaces?: McpServerId, agreed?: string): Promise<Adoption> {
    const { mcpServers } = this.store.state
    const stored = mcpServers.find(({ id }) => id === replaces)
    const newer = stored === undefined ? undefined : newerServer(listed, stored)
    if (newer !== undefined && newer.fingerprint !== agreed) return { kind: 'differs', newer }
    const isFree = (name: string): boolean => serverName.test(name) && !mcpServers.some(server => server.name === name)
    const server: StoredServer = {
      id: stored?.id ?? brandString<McpServerId>(randomUUID()), name: stored?.name ?? serverNameFrom(listed.name, isFree),
      enabled: stored?.enabled ?? false, transport: mergedTransport(listed, stored), market: listed.market,
      ...listed.needs.length > 0 ? { needs: [...listed.needs] } : {},
    }
    await this.putServer(server)
    this.publish()
    return { kind: 'added', id: server.id }
  }

  async setPluginEnabled(id: PluginId, enabled: boolean): Promise<void> {
    await this.store.update((state) => {
      const plugin = state.plugins.find(entry => entry.id === id)
      if (!plugin) throw failure('not-found')
      plugin.enabled = enabled
    })
    this.publish()
  }

  async removePlugin(id: PluginId): Promise<void> {
    await this.store.update((state) => { state.plugins = state.plugins.filter(entry => entry.id !== id) })
    this.publish()
  }

  async saveMcpServer(input: McpServerInput): Promise<McpServerEntry> {
    checkTransport(input)
    const { id: given, name, enabled, transport } = input
    if (!serverName.test(name)) throw failure('invalid')
    if (this.store.state.mcpServers.some(server => server.name === name && server.id !== given)) throw failure('conflict')
    const stored = this.store.state.mcpServers.find(server => server.id === given)
    if (given !== undefined && !stored) throw failure('not-found')
    const id = given ?? brandString<McpServerId>(randomUUID())
    const earlier = await this.secretsOf(id)
    const secrets: Record<string, string> = {}
    const variables: McpServerEntry['transport']['variables'][number][] = transport.variables.map(({ name: variable, secret, value }) => {
      if (!secret) return { name: variable, secret, value: value ?? '' }
      const kept = value ?? earlier[variable]
      if (kept === undefined) throw failure('invalid')
      secrets[variable] = kept
      return { name: variable, secret }
    })
    const { market, needs } = stored ?? {}
    const server = structuredClone({
      id, name, enabled, transport: { ...transport, variables },
      ...market === undefined ? {} : { market }, ...needs === undefined ? {} : { needs },
    }) as StoredServer
    if (!isDeepStrictEqual(secrets, earlier)) await this.keepSecrets(id, secrets)
    await this.putServer(server)
    this.publish()
    return serverEntry(server)
  }

  async fillMcpServer(id: McpServerId, values: Readonly<Record<string, string>>): Promise<void> {
    const server = this.store.state.mcpServers.find(entry => entry.id === id)
    if (!server) throw failure('not-found')
    const given = (server.needs ?? []).flatMap((need) => {
      const value = values[need.name]?.trim() ?? ''
      return value === '' ? [] : [{ need, value: filledIn(need, value) }]
    })
    const secrets = Object.fromEntries(given.filter(({ need }) => need.isSecret).map(({ need, value }) => [need.name, value]))
    const variables = given.map(({ need: { name, isSecret }, value }) => (
      isSecret ? { name, secret: true as const } : { name, secret: false as const, value }
    ))
    const others = server.transport.variables.filter(({ name }) => !variables.some(variable => variable.name === name))
    await this.keepSecrets(id, { ...await this.secretsOf(id), ...secrets })
    await this.putServer({ ...server, transport: { ...server.transport, variables: [...others, ...variables] } })
    this.publish()
  }

  async removeMcpServer(id: McpServerId): Promise<void> {
    await this.store.update((state) => { state.mcpServers = state.mcpServers.filter(server => server.id !== id) })
    await this.secrets.deleteRecord(secretKey(id))
    this.publish()
  }

  async setInstructions(text: string): Promise<void> {
    await this.store.update((state) => { state.instructions = text })
    this.publish()
  }

  /** Settles what a new Session carries.
   * @param choice The user's choice. Without one everything enabled is carried, as far as it can be used.
   * @param isTaken Whether the agent takes a server reached this way.
   * @returns The ids the Session keeps.
   * @throws When something chosen by name cannot be carried.
   */
  async choose(
    choice: { readonly pluginIds?: readonly PluginId[]; readonly mcpServerIds?: readonly McpServerId[] },
    isTaken: (type: McpServerEntry['transport']['type']) => boolean,
  ): Promise<Carried> {
    const { plugins, mcpServers } = this.store.state
    const pluginIds = choice.pluginIds ?? plugins.filter(({ enabled }) => enabled).map(({ id }) => id)
    const chosen = await Promise.all(pluginIds.map(id => this.usable(plugins.find(plugin => plugin.id === id))))
    const servers = (choice.mcpServerIds ?? mcpServers.filter(({ enabled }) => enabled).map(({ id }) => id))
      .map(id => mcpServers.find(server => server.id === id))
    const takenServers = servers.filter(server => server?.enabled === true && isTaken(server.transport.type))
    const isPluginLost = choice.pluginIds !== undefined && chosen.includes(false)
    const isServerLost = choice.mcpServerIds !== undefined && takenServers.length !== servers.length
    if (isPluginLost || isServerLost) throw failure('invalid')
    return {
      pluginIds: pluginIds.filter((_id, index) => chosen[index]),
      mcpServerIds: takenServers.flatMap(server => (server ? [server.id] : [])),
    }
  }

  async resolve({ pluginIds, mcpServerIds }: Carried): Promise<Resources> {
    const { state } = this.store
    const plugins = state.plugins.filter(({ id }) => pluginIds.includes(id))
    const servers = state.mcpServers.filter(({ id }) => mcpServerIds.includes(id))
    return {
      plugins: await Promise.all(plugins.map(async (plugin): Promise<CarriedPlugin> => {
        const { id, name, enabled, status, contents } = await this.entry(plugin)
        return { id, name, enabled, contents, ...enabled && status === 'ready' ? { directory: this.copies.directoryOf(plugin) } : {} }
      })),
      mcpServers: await Promise.all(servers.map(async (stored): Promise<CarriedServer> => {
        const { id, name, enabled } = stored
        const server = enabled ? serverFor(stored, await this.secretsOf(id)) : undefined
        return { id, name, enabled, ...server === undefined ? {} : { server } }
      })),
      instructions: state.instructions.trim(),
    }
  }

  private publish(): void {
    this.revision++
    this.changes.publish()
  }

  private async state(): Promise<ExtensionState> {
    const { plugins, mcpServers, instructions } = this.store.state
    const shown = plugins.map(async (plugin): Promise<PluginEntry> => (
      { ...await this.entry(plugin), ...this.outdated.has(plugin.id) ? { hasUpdate: true } : {} }
    ))
    return {
      plugins: await Promise.all(shown), skills: await this.skills.entries(), mcpServers: mcpServers.map(serverEntry), instructions,
      places: { plugin: this.copies.root, skill: this.skillCopies.root, mcp: this.store.path },
    }
  }

  private async usable(plugin: StoredPlugin | undefined): Promise<boolean> {
    return plugin?.enabled === true && (await this.entry(plugin)).status === 'ready'
  }

  private reach(contents: PluginContents): PluginReach[] {
    return [...this.agents].map(([agentId, support]) => ({ agentId, parts: reachOf(contents, support) }))
  }

  /** Reads a directory the user chose. What `use` shows, agrees to and keeps is one copy of it, so they are the same. */
  private async read<T>(path: string, use: (root: string) => Promise<T>): Promise<T> {
    if (!isAbsolute(path)) throw failure('invalid')
    try {
      return await use(await realpath(path))
    } catch (error) {
      if (error instanceof RemoteError) throw error
      if (!(error instanceof UnusablePackage)) throw failure('invalid', error)
      throw failure(error.why === 'name-taken' ? 'conflict' : 'invalid', error, undefined, { reason: error.message })
    }
  }

  private adoptPlugin({ directory, market, replaces, agreed }: FetchedPackage): Promise<Adoption> {
    return this.copies.staged(directory, async (copy) => {
      const known = this.store.state.plugins.find(({ id }) => id === replaces)
      const newer = known === undefined ? undefined : await newerThan({
        kept: known.fingerprint, agreed, copy, read: readPluginPackage, inUse: this.copies.directoryOf(known),
      })
      if (newer) return { kind: 'differs', newer }
      return { kind: 'added', id: (await this.keep(copy, { market, folder: basename(copy.directory) }, known)).id }
    })
  }

  private async keep(copy: Staged, origin: PluginOrigin, known: StoredPlugin | undefined): Promise<StoredPlugin> {
    const { name } = await readPluginPackage(copy.directory)
    const { fingerprint } = copy
    const plugin: StoredPlugin = {
      id: known?.id ?? brandString<PluginId>(randomUUID()), name, enabled: known?.enabled ?? false, fingerprint, ...origin,
    }
    await this.copies.keep(copy, plugin.id)
    await this.store.update((state) => {
      // Agents call its commands and servers by the name.
      if (state.plugins.some(({ id, name: other }) => plainName(other) === plainName(name) && id !== plugin.id)) throw new UnusablePackage(name, 'name-taken')
      const index = state.plugins.findIndex(({ id }) => id === plugin.id)
      if (index < 0) state.plugins.push(plugin)
      else state.plugins[index] = plugin
    })
    this.outdated = new Set([...this.outdated].filter(id => id !== plugin.id))
    return plugin
  }

  private async putServer(server: StoredServer): Promise<void> {
    await this.store.update((state) => {
      const index = state.mcpServers.findIndex(({ id }) => id === server.id)
      if (index < 0) state.mcpServers.push(server)
      else state.mcpServers[index] = server
    })
  }

  private async keepSecrets(id: McpServerId, secrets: Readonly<Record<string, string>>): Promise<void> {
    await this.secrets.modifyRecord(secretKey(id), () => Promise.resolve({ kind: 'grant', payload: secrets }))
  }

  private described({ name, version, description, contents, runs, allows }: PluginPackage) {
    return {
      name, ...version === undefined ? {} : { version }, description, contents, reach: this.reach(contents), runs,
      ...allows.length > 0 ? { allows } : {},
    }
  }

  /** @returns The plugin as its copy is. Whether its source changed is told only where the user sees it. */
  private async entry(plugin: StoredPlugin): Promise<PluginEntry> {
    const { id, name, path, market, enabled } = plugin
    const directory = this.copies.directoryOf(plugin)
    const base = {
      id, name, enabled, directory, description: market?.description ?? '', contents: emptyContents, reach: [], runs: [],
      ...path === undefined ? {} : { path }, ...market === undefined ? {} : { market },
    }
    try {
      return { ...base, ...this.described(await readPluginPackage(directory)), name, status: 'ready' }
    } catch (error) {
      const isThere = await realpath(directory).then(() => true, () => false)
      return { ...base, status: isThere ? 'invalid' : 'missing', problem: error instanceof Error ? error.message : String(error) }
    }
  }

  private async secretsOf(id: McpServerId): Promise<Readonly<Record<string, string>>> {
    const record = await this.secrets.readRecord(secretKey(id))
    return record?.kind === 'grant' ? record.payload as Record<string, string> : {}
  }
}
