/** The agent plugins, MCP servers and instructions of this Host, and what a Session carries of them. */
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { realpath } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import { credentialKey, type CredentialProvider } from '@deepseek-ai/dsh-credentials'
import type {
  ExtensionState, McpServerEntry, McpServerId, McpServerInput, PartSupport, PluginContents, PluginEntry, PluginId, PluginPreview,
  PluginReach,
} from '@openatelier/agent-contracts/extensions'
import type { Carried, CarriedServer, Resources, ResourceSource } from '@openatelier/agent-contracts/host'
import type { AgentId } from '@openatelier/agent-contracts/public'
import type { ExtensionStore, StoredExtensions } from './extension-store.ts'
import { failure } from './failures.ts'
import { type PluginPackage, reachOf, readPluginPackage } from './plugin-package.ts'
import { Changes } from './subscriptions.ts'

type StoredPlugin = StoredExtensions['plugins'][number]
type StoredServer = StoredExtensions['mcpServers'][number]
type AcpServer = NonNullable<CarriedServer['server']>

/** Where the secrets of MCP servers are kept. */
export type SecretStore = Pick<CredentialProvider, 'readRecord' | 'modifyRecord' | 'deleteRecord'>

const secretScope = 'openatelier-mcp'
const emptyContents: PluginContents = { skills: [], commands: [], agents: [], hooks: [], mcpServers: [], other: [] }
/** Agents build tool names from it. */
const serverName = /^[\w-]{1,64}$/u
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
  const values = transport.variables.map(variable => (
    { name: variable.name, value: variable.secret ? secrets[variable.name] : variable.value }
  ))
  const known = values.flatMap(({ name: variable, value }) => (value === undefined ? [] : [{ name: variable, value }]))
  if (known.length !== values.length) return undefined
  return transport.type === 'stdio'
    ? { name, command: transport.command, args: [...transport.args], env: known }
    : { type: transport.type, name, url: transport.url, headers: known }
}

/** Owns the stored extensions. Packages are read again each time, since they stay where the user keeps them. */
export class Extensions implements ResourceSource {
  private readonly agents = new Map<AgentId, readonly PartSupport[]>()
  private readonly changes = new Changes()
  private revision = 0

  constructor(private readonly store: Pick<ExtensionStore, 'state' | 'update'>, private readonly secrets: SecretStore) {}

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

  async *follow(signal: AbortSignal): AsyncIterable<ExtensionState> {
    let shown: ExtensionState | undefined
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
    const { root, content } = await this.read(path)
    const { name, version, description, contents, runs, fingerprint } = content
    return {
      name, ...version === undefined ? {} : { version }, description, path: root, contents, reach: this.reach(contents), runs, fingerprint,
    }
  }

  async addPlugin(path: string, fingerprint: string): Promise<PluginEntry> {
    const { root, content } = await this.read(path)
    if (content.fingerprint !== fingerprint) throw failure('stale')
    const plugin = await this.store.update((state) => {
      const known = state.plugins.find(entry => entry.path === root)
      if (known) {
        known.fingerprint = fingerprint
        return known
      }
      const added = { id: brandString<PluginId>(randomUUID()), path: root, enabled: true, fingerprint }
      state.plugins.push(added)
      return added
    })
    this.publish()
    return this.entry(plugin)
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
    if (!serverName.test(name) || this.store.state.mcpServers.some(server => server.name === name && server.id !== given)) throw failure('invalid')
    if (given !== undefined && !this.store.state.mcpServers.some(server => server.id === given)) throw failure('not-found')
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
    const entry: McpServerEntry = { id, name, enabled, transport: { ...transport, variables } }
    if (!isDeepStrictEqual(secrets, earlier)) {
      await this.secrets.modifyRecord(secretKey(id), () => Promise.resolve({ kind: 'grant', payload: secrets }))
    }
    await this.store.update((state) => {
      const index = state.mcpServers.findIndex(server => server.id === id)
      const stored = structuredClone(entry) as StoredServer
      if (index < 0) state.mcpServers.push(stored)
      else state.mcpServers[index] = stored
    })
    this.publish()
    return entry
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
    const { plugins, mcpServers, instructions } = this.store.state
    const pluginIds = choice.pluginIds ?? plugins.filter(({ enabled }) => enabled).map(({ id }) => id)
    const chosen = await Promise.all(pluginIds.map(id => this.usable(plugins.find(plugin => plugin.id === id))))
    const servers = (choice.mcpServerIds ?? mcpServers.filter(({ enabled }) => enabled).map(({ id }) => id))
      .map(id => mcpServers.find(server => server.id === id))
    const takenServers = servers.filter(server => server !== undefined && isTaken(server.transport.type))
    const isPluginLost = choice.pluginIds !== undefined && chosen.includes(false)
    const isServerLost = choice.mcpServerIds !== undefined && takenServers.length !== servers.length
    if (isPluginLost || isServerLost) throw failure('invalid')
    return {
      pluginIds: pluginIds.filter((_id, index) => chosen[index]),
      mcpServerIds: takenServers.flatMap(server => (server ? [server.id] : [])),
      instructions: instructions.trim() !== '',
    }
  }

  async resolve({ pluginIds, mcpServerIds, instructions }: Carried): Promise<Resources> {
    const { state } = this.store
    const plugins = state.plugins.filter(({ id }) => pluginIds.includes(id))
    const servers = state.mcpServers.filter(({ id }) => mcpServerIds.includes(id))
    return {
      plugins: await Promise.all(plugins.map(plugin => this.entry(plugin))),
      mcpServers: await Promise.all(servers.map(async (stored) => {
        const server = serverFor(stored, await this.secretsOf(stored.id))
        return { id: stored.id, name: stored.name, ...server === undefined ? {} : { server } }
      })),
      instructions: instructions ? state.instructions : '',
    }
  }

  private publish(): void {
    this.revision++
    this.changes.publish()
  }

  private async state(): Promise<ExtensionState> {
    const { plugins, mcpServers, instructions } = this.store.state
    return { plugins: await Promise.all(plugins.map(plugin => this.entry(plugin))), mcpServers, instructions }
  }

  private async usable(plugin: StoredPlugin | undefined): Promise<boolean> {
    return plugin !== undefined && (await this.entry(plugin)).status === 'ready'
  }

  private reach(contents: PluginContents): PluginReach[] {
    return [...this.agents].map(([agentId, support]) => ({ agentId, parts: reachOf(contents, support) }))
  }

  private async read(path: string): Promise<{ root: string; content: PluginPackage }> {
    if (!isAbsolute(path)) throw failure('invalid')
    try {
      const root = await realpath(path)
      return { root, content: await readPluginPackage(root) }
    } catch (error) {
      throw failure('invalid', error)
    }
  }

  private async entry({ id, path, enabled, fingerprint }: StoredPlugin): Promise<PluginEntry> {
    const base = { id, path, enabled, name: path.slice(path.lastIndexOf('/') + 1), description: '', contents: emptyContents, reach: [], runs: [] }
    let content: PluginPackage
    try {
      content = await readPluginPackage(path)
    } catch (error) {
      const isThere = await realpath(path).then(() => true, () => false)
      const problem = error instanceof Error ? error.message : String(error)
      return { ...base, status: isThere ? 'invalid' : 'missing', problem }
    }
    const { name, version, description, contents, runs } = content
    return {
      ...base, name, ...version === undefined ? {} : { version }, description, contents, runs, reach: this.reach(contents),
      status: content.fingerprint === fingerprint ? 'ready' : 'changed',
    }
  }

  private async secretsOf(id: McpServerId): Promise<Readonly<Record<string, string>>> {
    const record = await this.secrets.readRecord(secretKey(id))
    return record?.kind === 'grant' ? record.payload as Record<string, string> : {}
  }
}
