/** What an agent's process starts with besides the daemon's own settings: its connection, plugins, servers and directories. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { McpServerId, PluginId, PluginItem } from '@openatelier/agent-contracts/extensions'
import type { Carried, CarriedPlugin, CarriedServer, ResourceSource } from '@openatelier/agent-contracts/host'
import type { Command, SessionState } from '@openatelier/agent-contracts/public'
import { fieldsOf, listOf } from '@openatelier/agent-directory/parsing'
import { plainName, reachOf, readPluginServers, type PluginServer } from '@openatelier/agent-directory/plugin-package'
import { launchMetadataKey, prepareMethod, sessionMetadataKey, supplierPlugin } from '@openatelier/paseo-runtime/supplier-names'
import type { JsonValue } from '@getpaseo/protocol/agent-types'
import type { PaseoAgent } from './agent.ts'
import type { AgentSnapshot, PaseoClient as Client } from './client.ts'
import type { Guard } from './leases.ts'

type Metadata = Readonly<Record<string, unknown>>
type AcpServer = NonNullable<CarriedServer['server']>

/** What a Session brings to its agent, kept in the agent's metadata. */
export interface Launch extends Carried { readonly directories: readonly string[] }


/** @param launch What a Session brings.
 * @returns The metadata that remembers it, and has the runtime's plugin refuse a start nothing was handed over for.
 */
export function launchMetadata({ pluginIds, mcpServerIds, directories }: Launch): Record<string, JsonValue> {
  return { [launchMetadataKey]: { pluginIds: [...pluginIds], mcpServerIds: [...mcpServerIds], directories: [...directories] } }
}

/** @param metadata An agent's metadata.
 * @returns What its Session brings.
 */
export function launchOf(metadata: Metadata | undefined): Launch {
  const kept = fieldsOf(metadata?.[launchMetadataKey])
  const texts = (value: unknown) => listOf(value).filter(item => typeof item === 'string')
  return {
    pluginIds: texts(kept.pluginIds).map(id => brandString<PluginId>(id)),
    mcpServerIds: texts(kept.mcpServerIds).map(id => brandString<McpServerId>(id)),
    directories: texts(kept.directories),
  }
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
  /** @param agent The agent served.
   * @param resources What the ids of a Session stand for.
   */
  constructor(private readonly agent: PaseoAgent, private readonly resources: ResourceSource) {}

  /** Goes before anything that may start the agent's process.
   * @param guard The request that needs it.
   * @param agent The agent, or one about to be created.
   */
  async prepare(guard: Guard<Client>, agent: { readonly cwd: string; readonly metadata?: Metadata | undefined }): Promise<void> {
    const { cwd, metadata } = agent
    const launch = launchOf(metadata)
    const sessionId = metadata?.[sessionMetadataKey]
    if (typeof sessionId !== 'string') {
      return
    }
    const { plugins, mcpServers, instructions } = await this.resources.resolve(launch)
    const loaded = plugins.flatMap(({ directory }) => (directory === undefined ? [] : [directory]))
    const input = {
      sessionId, instructions,
      arguments: [...this.agent.launchArguments?.({ cwd, plugins: loaded, directories: launch.directories }) ?? []],
      mcpServers: {
        ...await this.serversOf(plugins),
        ...Object.fromEntries(mcpServers.flatMap(({ name, server }) => (server ? [[name, daemonServer(server)] as const] : []))),
      },
    }
    ;(await guard.run(client => client.invokePluginRpc(supplierPlugin, prepareMethod, input))).take()
  }

  /** @param metadata The agent's metadata.
   * @returns What the reader of the Session is shown of it.
   */
  async shown(metadata: AgentSnapshot['metadata']): Promise<Pick<SessionState, 'plugins' | 'mcpServers' | 'directories'>> {
    const launch = launchOf(metadata)
    const { plugins, mcpServers } = await this.resources.resolve(launch)
    return {
      directories: launch.directories,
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
