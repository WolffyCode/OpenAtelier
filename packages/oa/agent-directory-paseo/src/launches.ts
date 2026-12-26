/** What an agent's process starts with besides the daemon's own settings: its connection, plugins, servers and directories. */
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import type { PluginId, PluginItem } from '@openatelier/agent-contracts/extensions'
import type { CarriedPlugin, CarriedServer, EarlierConversations, ResourceSource } from '@openatelier/agent-contracts/host'
import type { Command } from '@openatelier/agent-contracts/public'
import { fieldsOf, textOf } from '@openatelier/agent-directory/parsing'
import { plainName, reachOf, readPluginServers, type PluginServer } from '@openatelier/agent-directory/plugin-package'
import type { Runtime } from '@openatelier/paseo-runtime'
import {
  connectMethod, holdMethod, isProviderOf, prepareMethod, refuseMethod, releaseMethod, renewMethod, sessionMetadataKey, supplierPlugin,
} from '@openatelier/paseo-runtime/supplier-names'
import type { PaseoAgent } from './agent.ts'
import { type Brought, launchOf } from './brought.ts'
import type { AgentSnapshot, PaseoClient as Client } from './client.ts'
import { ProviderFailure } from './failure.ts'
import { type Guard, valueOf, withLease } from './leases.ts'
import { changesOf, hasArrived, queuedMoves, recordArrival, seatOf } from './moves.ts'
import { type Standing, supplierIdOf } from './standing.ts'
import { connectedOf, connectionOf, supply } from './suppliers.ts'

/** How long what is handed over holds, and how often a request that still runs says so. The connection that handed it
 * over may be gone for 90 seconds before Paseo 0.22.4 ends its subscriptions, since it waits for the client to come back,
 * so this is what bounds a handover that was not released. */
const handedMs = 30_000
const renewMs = 10_000
/** How long a Session is waited for that was about to be started somewhere else, and how often it is looked at. */
const arrivalMs = 60_000
const arrivalPollMs = 100
/** What the daemon sends when it ends a plugin's subscription itself, and for each event of one. */
const closedMessage = 'plugin.rpc.closed'
const eventMessage = 'plugin.rpc.event'
type AcpServer = NonNullable<CarriedServer['server']>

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
   * @param agents The agents of the daemon, from any of which a Session may move here.
   */
  constructor(
    private readonly agent: PaseoAgent, private readonly resources: ResourceSource,
    private readonly runtime: Runtime<Client>, private readonly report: (error: unknown) => void,
    private readonly agents: Iterable<PaseoAgent> = [agent],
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
   * @param agentId The daemon's agent.
   * @param provider The daemon's provider it is started on, possibly one of another CLI.
   * @param signal Ends with the connection.
   */
  private bring(agentId: string, provider: string, signal: AbortSignal): void {
    if (!isProviderOf(this.agent.provider, provider)) return
    this.withDaemon(signal, async (guard) => {
      const found = (await guard.run(client => client.fetchAgent(agentId))).take()
      if (!found) return
      try {
        if (found.agent.provider === provider) {
          await supply(guard, this.runtime, this.agent, connectionOf(this.agent, found.agent), found.agent)
          await this.prepare(guard, found.agent, true)
        } else await this.bringMoved(guard, found.agent, provider)
      } catch (error) {
        const known = error instanceof ProviderFailure ? error.reason ?? error.message : undefined
        const reason = known ?? 'The Session could not be made ready'
        ;(await guard.run(client => client.invokePluginRpc(supplierPlugin, refuseMethod, { agentId, reason }))).take()
        throw error
      }
      await this.landed(guard, agentId, provider)
    })
  }

  /** Hands over what a Session brings that a message from the queue takes here now.
   * @param guard The request that answers the daemon.
   * @param source The Session as it is before.
   * @param provider The daemon's provider it goes to.
   */
  private async bringMoved(guard: Guard<Client>, source: AgentSnapshot, provider: string): Promise<void> {
    const { items } = (await guard.run(client => client.listAgentQueue(source.id))).take()
    const moving = items.find(({ providerSwitch }) => providerSwitch?.provider === provider)
    const from = seatOf(this.agents, source.provider)
    if (moving === undefined || from === undefined) return
    const { model, modeId } = moving.providerSwitch ?? {}
    const landing = queuedMoves(source.metadata).get(moving.id)
      ?? { provider, supplierId: supplierIdOf({ provider, metadata: source.metadata }), modeId: modeId ?? '' }
    const supplier = this.agent.suppliers.find(({ id }) => id === landing.supplierId)
    const { cwd, metadata } = source
    const { record, brought } = await changesOf(this.agent, from.agentId, source, landing, Date.now())
    await supply(guard, this.runtime, this.agent, supplier, { provider, cwd, model })
    await this.prepare(guard, { provider, metadata: { ...metadata, ...record, ...brought }, model }, true)
  }

  /** Has a move written down that was just made ready. Nobody else may look at the Session now, and until then it seems to be on
   * the connection it was made on.
   * @param guard The request that made it ready.
   * @param agentId The daemon's agent.
   * @param provider The daemon's provider it goes to, or is on.
   */
  private async landed(guard: Guard<Client>, agentId: string, provider: string): Promise<void> {
    for (let waited = 0; waited < arrivalMs; waited += arrivalPollMs) {
      await guard.run(() => delay(arrivalPollMs))
      const now = (await guard.run(client => client.fetchAgent(agentId))).take()?.agent
      if (now === undefined) return
      if (now.provider === provider && hasArrived(now)) {
        await recordArrival(guard, this.agent, this.agents, now)
        return
      }
      if (now.provider === provider) return
    }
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
      sessionId, provider: agent.provider, supplierId, ...(settings === undefined ? {} : { settings }), instructions,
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
          const { agentId, provider } = fieldsOf(message.payload.event)
          const asked = [textOf(agentId), textOf(provider)] as const
          if (asked[0] !== undefined && asked[1] !== undefined) this.bring(asked[0], asked[1], lost)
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
