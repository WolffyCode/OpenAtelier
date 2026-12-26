/** What an agent's process starts with besides the daemon's own settings: its connection, plugins, servers and directories. */
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { McpServerId, PluginId, PluginItem } from '@openatelier/agent-contracts/extensions'
import type { Carried, CarriedPlugin, CarriedServer, EarlierConversations, ResourceSource } from '@openatelier/agent-contracts/host'
import type { Command, SessionState, SupplierId } from '@openatelier/agent-contracts/public'
import { fieldsOf, listOf, textOf } from '@openatelier/agent-directory/parsing'
import { plainName, reachOf, readPluginServers, type PluginServer } from '@openatelier/agent-directory/plugin-package'
import type { Runtime } from '@openatelier/paseo-runtime'
import {
  connectMethod, holdMethod, isProviderOf, launchMetadataKey, prepareMethod, releaseMethod, renewMethod, sessionMetadataKey, supplierPlugin,
} from '@openatelier/paseo-runtime/supplier-names'
import type { JsonValue } from '@getpaseo/protocol/agent-types'
import type { PaseoAgent } from './agent.ts'
import type { PaseoClient as Client } from './client.ts'
import { type Guard, valueOf, withLease } from './leases.ts'
import { type Standing, supplierIdOf } from './standing.ts'
import { connectedOf, connectionOf, supply } from './suppliers.ts'

type Metadata = Readonly<Record<string, unknown>>

/** How long what is handed over holds, and how often a request that still runs says so. The connection that handed it
 * over may be gone for 90 seconds before Paseo 0.22.4 ends its subscriptions, since it waits for the client to come back,
 * so this is what bounds a handover that was not released. */
const handedMs = 30_000
const renewMs = 10_000
/** What the daemon sends when it ends a plugin's subscription itself, and for each event of one. */
const closedMessage = 'plugin.rpc.closed'
const eventMessage = 'plugin.rpc.event'
type AcpServer = NonNullable<CarriedServer['server']>

/** What a Session brings to its agent, kept in the agent's metadata. */
export interface Launch extends Carried {
  readonly directories: readonly string[]
  readonly personaId?: string
  /** Models of one connection, of no use on another one the Session moves to. */
  readonly fallback?: { readonly supplierId: SupplierId; readonly modelIds: readonly string[] }
}

/** What the reader of a Session is shown of it. */
export type Brought = Pick<SessionState, 'plugins' | 'mcpServers' | 'directories' | 'personaId' | 'fallbackModelIds'>

/** @param launch What a Session brings.
 * @returns The metadata that remembers it, and has the runtime's plugin refuse a start nothing was handed over for.
 */
export function launchMetadata({ pluginIds, mcpServerIds, directories, personaId, fallback }: Launch): Record<string, JsonValue> {
  return {
    [launchMetadataKey]: {
      pluginIds: [...pluginIds], mcpServerIds: [...mcpServerIds], directories: [...directories],
      ...(personaId === undefined ? {} : { personaId }),
      ...(fallback ? { fallback: { supplierId: fallback.supplierId, modelIds: [...fallback.modelIds] } } : {}),
    },
  }
}

/** @param metadata An agent's metadata.
 * @returns What its Session brings.
 */
export function launchOf(metadata: Metadata | undefined): Launch {
  const kept = fieldsOf(metadata?.[launchMetadataKey])
  const texts = (value: unknown) => listOf(value).filter(item => typeof item === 'string')
  const personaId = textOf(kept.personaId)
  const fallback = fieldsOf(kept.fallback)
  const supplierId = textOf(fallback.supplierId)
  return {
    pluginIds: texts(kept.pluginIds).map(id => brandString<PluginId>(id)),
    mcpServerIds: texts(kept.mcpServerIds).map(id => brandString<McpServerId>(id)),
    directories: texts(kept.directories),
    ...(personaId === undefined ? {} : { personaId }),
    ...(supplierId === undefined ? {} : {
      fallback: { supplierId: brandString<SupplierId>(supplierId), modelIds: texts(fallback.modelIds) },
    }),
  }
}

/** @param standing An agent.
 * @returns The models its Session can go on with on the connection it is on now.
 */
function fallbackModels(standing: Standing): readonly string[] {
  const { fallback } = launchOf(standing.metadata)
  return fallback && fallback.supplierId === supplierIdOf(standing) ? fallback.modelIds : []
}

/** @param pairs Named values.
 * @returns Them as an object.
 */
function record(pairs: readonly { readonly name: string; readonly value: string }[]): Record<string, string> {
  return Object.fromEntries(pairs.map(({ name, value }) => [name, value]))
}

/** @param server An MCP server as ACP describes it.
 * @returns It as the daemon takes it.
 */
function daemonServer(server: AcpServer): PluginServer {
  if ('command' in server) {
    return { type: 'stdio', command: server.command, args: server.args, env: record(server.env) }
  }
  return { type: server.type === 'sse' ? 'sse' : 'http', url: server.url, headers: record(server.headers) }
}

/** @param enabled Whether the user has it turned on.
 * @param otherwise What else keeps it from the agent.
 * @returns Why the agent does not get it.
 */
function problemOf<T>(enabled: boolean, otherwise: T): T | 'disabled' {
  return enabled ? otherwise : 'disabled'
}

/** Settles what each start of an agent brings, and hands it to the daemon's memory right before. */
export class PaseoLaunches {
  /** The hold of each connection, by its generation. */
  private readonly holds = new Map<number, Promise<string>>()
  /** What renews a request's handover of a Session, by the request and the Session. */
  private readonly renewals = new Map<string, ReturnType<typeof setInterval>>()
  /** What the daemon was told of the connections last, and on which of the Host's connections to it. */
  private told: { readonly generation: number; readonly connections: string } | undefined
  /** Each telling goes by the connections as they are once the one before is over. */
  private telling: Promise<void> = Promise.resolve()

  /** @param agent The agent served.
   * @param resources What the ids of a Session stand for.
   * @param runtime Shared private daemon.
   * @param report Host warning for a renewal that failed: the handover then lapses sooner and the start is refused.
   */
  constructor(
    private readonly agent: PaseoAgent, private readonly resources: ResourceSource,
    private readonly runtime: Runtime<Client>, private readonly report: (error: unknown) => void,
  ) {}

  /** Keeps the daemon told of the connections, which it goes by in what it starts by itself, and ready to be asked by it.
   * @param signal Ends it.
   */
  async follow(signal: AbortSignal): Promise<void> {
    const stop = this.agent.followSuppliers?.(() => {
      // Without a daemon the next one is told as soon as it is there.
      if (this.runtime.health.state === 'online') this.withDaemon(signal, guard => this.connect(guard))
    })
    signal.addEventListener('abort', () => { stop?.() }, { once: true })
    try {
      for await (const { state } of this.runtime.observe(signal)) {
        if (state === 'online') this.withDaemon(signal, async (guard) => { await this.holdOf(guard) })
      }
    } catch (error) {
      if (!signal.aborted) this.report(error)
    }
  }

  /** @param signal Ends it.
   * @param work Something the daemon needs without a caller that waits for it, so a failure is reported.
   */
  private withDaemon(signal: AbortSignal, work: (guard: Guard<Client>) => Promise<void>): void {
    withLease(this.runtime, signal, work, ({ outcome }) => { valueOf(outcome) }).catch((error: unknown) => {
      if (!signal.aborted) this.report(error)
    })
  }

  /** @param guard A request on the connection to the daemon that is told. */
  private connect(guard: Guard<Client>): Promise<void> {
    const { generation } = guard.lease
    const telling = this.telling.then(async () => {
      const connections = await connectedOf(this.agent)
      const now = { generation, connections: JSON.stringify(connections) }
      if (isDeepStrictEqual(this.told, now)) return
      const input = { base: this.agent.provider, connections }
      ;(await guard.run(client => client.invokePluginRpc(supplierPlugin, connectMethod, input))).take()
      this.told = now
    })
    this.telling = telling.catch(() => undefined)
    return telling
  }

  /** Hands over what a Session brings that the daemon is about to start by itself, as to tell it that an agent it follows is done.
   * @param agentId The daemon's agent, possibly of another CLI.
   * @param signal Ends with the connection.
   */
  private bring(agentId: string, signal: AbortSignal): void {
    this.withDaemon(signal, async (guard) => {
      const found = (await guard.run(client => client.fetchAgent(agentId))).take()
      if (!found || !isProviderOf(this.agent.provider, found.agent.provider)) return
      await supply(guard, this.runtime, this.agent, connectionOf(this.agent, found.agent), found.agent)
      await this.prepare(guard, found.agent, true)
    })
  }

  /** The conversations of Sessions that go on from another one, until their first message. */
  get earlier(): EarlierConversations {
    return this.resources.earlier
  }

  /** Goes before anything that may start the agent's process.
   * @param guard The request that needs it.
   * @param agent The agent, or one about to be created.
   * @param isAsked Whether the daemon asked for it: when it is taken is not known then, so it holds for its time and is not renewed.
   */
  async prepare(guard: Guard<Client>, agent: Standing & { readonly model?: string | null | undefined }, isAsked = false): Promise<void> {
    const { metadata, model } = agent
    const launch = launchOf(metadata)
    const sessionId = metadata?.[sessionMetadataKey]
    if (typeof sessionId !== 'string') {
      return
    }
    const supplierId = supplierIdOf(agent)
    const { plugins, mcpServers, instructions } = await this.resources.resolve(launch)
    const loaded = plugins.flatMap(({ directory }) => (directory === undefined ? [] : [directory]))
    const settings = this.agent.launchSettings?.(supplierId)
    const input = {
      sessionId, ...(settings === undefined ? {} : { settings }), instructions,
      arguments: this.agent.launchArguments?.({
        supplierId, plugins: loaded, directories: launch.directories, fallbackModelIds: fallbackModels(agent),
        ...(launch.personaId === undefined ? {} : { personaId: launch.personaId }), ...(model ? { modelId: model } : {}),
      }) ?? [],
      mcpServers: {
        ...await this.serversOf(plugins),
        ...Object.fromEntries(mcpServers.flatMap(({ name, server }) => (server ? [[name, daemonServer(server)] as const] : []))),
      },
    }
    const holdId = await this.holdOf(guard)
    const requestId = guard.id
    const given = { ...input, sessionId, requestId, holdId, forMs: handedMs }
    if (!isAsked) this.keep(guard, sessionId)
    ;(await guard.run(client => client.invokePluginRpc(supplierPlugin, prepareMethod, given))).take()
  }

  /** Keeps what a request hands over for as long as it runs; one that is left over is forgotten with its connection, or after
   * its time. A request may hand the same Session over again, as when a restart failed and the Session is put back: one timer
   * renews it, since the end of the request replaces what was left for it under the same key.
   * @param guard The request.
   * @param sessionId The Session.
   */
  private keep(guard: Guard<Client>, sessionId: string): void {
    const requestId = guard.id
    const renewalKey = `${requestId}\n${sessionId}`
    if (!this.renewals.has(renewalKey)) {
      this.renewals.set(renewalKey, setInterval(() => { this.renew(guard, sessionId) }, renewMs))
    }
    guard.atEnd(`release:${sessionId}`, (client, isLive) => {
      clearInterval(this.renewals.get(renewalKey))
      this.renewals.delete(renewalKey)
      return isLive ? client.invokePluginRpc(supplierPlugin, releaseMethod, { sessionId, requestId }) : Promise.resolve()
    })
  }

  /** Says that a request still runs, so what it handed over for a Session holds on.
   * @param guard The request.
   * @param sessionId The Session.
   */
  private renew(guard: Guard<Client>, sessionId: string): void {
    if (!guard.isLive()) {
      return
    }
    const renewal = { sessionId, requestId: guard.id, forMs: handedMs }
    // A connection that was lost took what it handed over with it, so only a failure on a live one is news.
    guard.use(client => client.invokePluginRpc(supplierPlugin, renewMethod, renewal)).catch((error: unknown) => {
      if (guard.isLive()) {
        this.report(error)
      }
    })
  }

  /** @param guard A request on a connection.
   * @returns The hold of that connection, opened with its first request once the daemon knows the agent's connections: what is
   * handed over on it ends with it.
   */
  private holdOf(guard: Guard<Client>): Promise<string> {
    const { generation, lost } = guard.lease
    const known = this.holds.get(generation)
    if (known) {
      return known
    }
    const holdId = randomUUID()
    const ready = this.connect(guard).then(async () => {
      await this.open(guard, holdId, forget)
      return holdId
    })
    const forget = () => {
      if (this.holds.get(generation) === ready) {
        this.holds.delete(generation)
      }
    }
    ready.catch(forget)
    lost.addEventListener('abort', forget, { once: true })
    this.holds.set(generation, ready)
    return ready
  }

  /** @param guard The first request on a connection.
   * @param holdId The hold of that connection.
   * @param forget A hold that the daemon ended by itself, as when its plugin was loaded anew, took what was handed over on it
   * along: the next request opens another one.
   */
  private async open(guard: Guard<Client>, holdId: string, forget: () => void): Promise<void> {
    const { lost } = guard.lease
    const opened = guard.use(client => client.observePluginRpc(supplierPlugin, holdMethod, { holdId }, { signal: lost }))
    const ended = () => {
      this.told = undefined
      forget()
      opened.release().catch(this.report)
    }
    opened.subscribe({
      snapshot: () => {},
      update: (message) => {
        if (message.type === closedMessage) {
          ended()
        } else if (message.type === eventMessage) {
          const agentId = textOf(fieldsOf(message.payload.event).agentId)
          if (agentId !== undefined) this.bring(agentId, lost)
        }
      },
      error: ended,
    })
    await opened.ready
  }

  /** @param standing The agent.
   * @returns What the reader of the Session is shown of it.
   */
  async shown(standing: Standing): Promise<Brought> {
    const launch = launchOf(standing.metadata)
    const fallbackModelIds = fallbackModels(standing)
    const { plugins, mcpServers } = await this.resources.resolve(launch)
    return {
      directories: launch.directories,
      ...(launch.personaId === undefined ? {} : { personaId: launch.personaId }),
      ...(fallbackModelIds.length === 0 ? {} : { fallbackModelIds }),
      plugins: plugins.map(({ id, name, enabled, directory, contents }) => ({
        id, name, parts: reachOf(contents, directory === undefined ? [] : this.agent.pluginParts),
        ...(directory === undefined ? { problem: problemOf(enabled, 'unusable') } : {}),
      })),
      mcpServers: mcpServers.map(({ id, name, enabled, server }) => ({
        id, name, ...(server ? {} : { problem: problemOf(enabled, 'secret-missing') }),
      })),
    }
  }

  /** The daemon asks a draft for commands without plugins, so theirs are read from the packages.
   * @param pluginIds Plugins of a Session, created or not.
   * @returns What their commands and skills are called, as far as the agent loads them.
   */
  async pluginCommands(pluginIds: readonly PluginId[]): Promise<Command[]> {
    if (pluginIds.length === 0) {
      return []
    }
    const { plugins } = await this.resources.resolve({ pluginIds, mcpServerIds: [] })
    return plugins.filter(({ directory }) => directory !== undefined).flatMap(({ id, name, contents }) => {
      const command = (item: PluginItem, kind: Command['kind']): Command[] => {
        const called = this.agent.pluginCommandName?.(name, item.name)
        return called === undefined ? [] : [{
          name: called, aliases: [], description: item.description.trim(), kind, pluginId: id, runner: 'agent',
        }]
      }
      return [...contents.commands.flatMap(item => command(item, 'command')), ...contents.skills.flatMap(item => command(item, 'skill'))]
    })
  }

  /** @param plugins Plugins of the Session.
   * @returns The MCP servers of those that can be used, for an agent that takes servers although it cannot load a plugin
   * itself. Their names hold the plugin's, so they meet no other server's.
   */
  private async serversOf(plugins: readonly CarriedPlugin[]): Promise<Record<string, PluginServer>> {
    const isConverted = this.agent.pluginParts.some(({ part, support }) => part === 'mcp-servers' && support === 'converted')
    const servers = await Promise.all(plugins.map(async ({ name, directory }) => {
      const found = isConverted && directory !== undefined ? await readPluginServers(directory) : {}
      return Object.entries(found).map(([server, how]) => [`plugin_${plainName(name)}_${plainName(server)}`, how] as const)
    }))
    return Object.fromEntries(servers.flat())
  }
}
