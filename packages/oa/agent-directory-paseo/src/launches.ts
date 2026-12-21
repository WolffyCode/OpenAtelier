/** What an agent's process starts with besides the daemon's own settings: its connection, plugins, servers and directories. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { McpServerId, PluginEntry, PluginId, PluginItem } from '@openatelier/agent-contracts/extensions'
import type { Carried, CarriedServer, ResourceSource } from '@openatelier/agent-contracts/host'
import type { Command, SessionState } from '@openatelier/agent-contracts/public'
import { fieldsOf, listOf } from '@openatelier/agent-directory/parsing'
import { reachOf, readPluginServers, type PluginServer } from '@openatelier/agent-directory/plugin-package'
import { launchMetadataKey, prepareMethod, sessionMetadataKey, supplierPlugin } from '@openatelier/paseo-runtime/supplier-names'
import type { JsonValue } from '@getpaseo/protocol/agent-types'
import type { PaseoAgent } from './agent.ts'
import type { AgentSnapshot, PaseoClient as Client } from './client.ts'
import type { Guard } from './leases.ts'

type Metadata = Readonly<Record<string, unknown>>
type AcpServer = NonNullable<CarriedServer['server']>

/** What a Session brings to its agent, kept in the agent's metadata. */
export interface Launch extends Carried { readonly directories: readonly string[] }

const nothing: Launch = { pluginIds: [], mcpServerIds: [], instructions: false, directories: [] }

/** @param launch What a Session brings.
 * @returns Whether it brings anything.
 */
function isEmpty({ pluginIds, mcpServerIds, instructions, directories }: Launch): boolean {
  return pluginIds.length + mcpServerIds.length + directories.length === 0 && !instructions
}

/** @param launch What a Session brings.
 * @returns The metadata that remembers it. A Session that brings nothing has none.
 */
export function launchMetadata(launch: Launch): Record<string, JsonValue> {
  if (isEmpty(launch)) {
    return {}
  }
  const { pluginIds, mcpServerIds, instructions, directories } = launch
  return {
    [launchMetadataKey]: { pluginIds: [...pluginIds], mcpServerIds: [...mcpServerIds], instructions, directories: [...directories] },
  }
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
    instructions: kept.instructions === true, directories: texts(kept.directories),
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

/** Settles what each start of an agent brings, and hands it to the daemon's memory right before. */
export class PaseoLaunches {
  /** @param agent The agent served.
   * @param resources What the ids of a Session stand for.
   */
  constructor(private readonly agent: PaseoAgent, private readonly resources: ResourceSource) {}

  /** Goes before anything that may start the agent's process, and does nothing for a Session that brings nothing.
   * @param guard The request that needs it.
   * @param metadata The agent's metadata, or that of one about to be created.
   */
  async prepare(guard: Guard<Client>, metadata: Metadata | undefined): Promise<void> {
    const launch = launchOf(metadata)
    const sessionId = metadata?.[sessionMetadataKey]
    if (isEmpty(launch) || typeof sessionId !== 'string') {
      return
    }
    const { plugins, mcpServers, instructions } = await this.resources.resolve(launch)
    const ready = plugins.filter(({ status }) => status === 'ready')
    const input = {
      sessionId, instructions,
      arguments: [...this.agent.launchArguments?.({ plugins: ready.map(({ path }) => path), directories: launch.directories }) ?? []],
      mcpServers: {
        ...await this.serversOf(ready),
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
    if (isEmpty(launch)) {
      return {}
    }
    const { plugins, mcpServers } = await this.resources.resolve(launch)
    return {
      directories: launch.directories,
      plugins: plugins.map(({ id, name, status, contents }) => ({
        id, name, parts: reachOf(contents, status === 'ready' ? this.agent.pluginParts : []),
      })),
      mcpServers: mcpServers.map(({ id, name, server }) => ({ id, name, ...(server ? {} : { problem: 'secret-missing' as const }) })),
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
    const { plugins } = await this.resources.resolve({ ...nothing, pluginIds })
    return plugins.filter(({ status }) => status === 'ready').flatMap(({ id, name, contents }) => {
      const command = (item: PluginItem, kind: Command['kind']): Command[] => {
        const called = this.agent.pluginCommandName?.(name, item.name)
        return called === undefined ? [] : [{
          name: called, aliases: [], description: item.description.trim(), kind, pluginId: id, runner: 'agent',
        }]
      }
      return [...contents.commands.flatMap(item => command(item, 'command')), ...contents.skills.flatMap(item => command(item, 'skill'))]
    })
  }

  /** @param plugins Plugins that can be used.
   * @returns Their MCP servers, for an agent that takes those although it cannot load a plugin itself.
   */
  private async serversOf(plugins: readonly PluginEntry[]): Promise<Record<string, PluginServer>> {
    const isConverted = this.agent.pluginParts.some(({ part, support }) => part === 'mcp-servers' && support === 'converted')
    const servers = isConverted ? await Promise.all(plugins.map(({ path }) => readPluginServers(path))) : []
    return Object.assign({}, ...servers) as Record<string, PluginServer>
  }
}
