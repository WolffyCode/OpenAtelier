/**
 * Agent plugins, MCP servers and shared instructions that OpenAtelier hands to every agent.
 * @module @openatelier/agent-contracts/extensions
 */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { AgentId, HostId } from './public.ts'

/** Identifies an agent plugin added on one Host. It does not change when the package's contents do. */
export type PluginId = Branded<'openatelier.pluginId'>

/** Identifies an MCP server added in OpenAtelier, as opposed to one an agent reads from its own settings. */
export type McpServerId = Branded<'openatelier.mcpServerId'>

/** What a standard plugin package may contain. `programs` are the executables under `bin/`. */
export type PluginPart = 'skills' | 'commands' | 'agents' | 'hooks' | 'mcp-servers' | 'lsp-servers' | 'output-styles' | 'programs'

/** `converted` works through another feature of the agent, such as a command offered as a skill. */
export type Support = 'native' | 'converted' | 'unsupported'

/** The kinds of hook handler a package may declare. */
export type HookHandler = 'command' | 'http' | 'mcp-tool' | 'prompt' | 'agent'

/** Whether hooks for one event run. An event absent from the list never runs. */
export interface HookEventSupport {
  /** Event name as the package spells it, such as `PreToolUse`. */
  readonly event: string
  readonly support: Support
  readonly handlers: readonly HookHandler[]
  /** Required reading when unsupported or converted: what differs, for the user. */
  readonly reason?: string
}

/** Whether an agent takes one part of a package. A part absent from the list is unsupported. */
export interface PartSupport {
  readonly part: PluginPart
  readonly support: Support
  readonly reason?: string
  /** Only for `hooks`. */
  readonly events?: readonly HookEventSupport[]
}

/** One named entry of a package, such as a skill. */
export interface PluginItem { readonly name: string; readonly description: string }

/** One hook declaration of a package. */
export interface PluginHook { readonly event: string; readonly matcher?: string; readonly handler: HookHandler }

/** What the Host read from a package. Parts only some agents take are listed by name in `other`. */
export interface PluginContents {
  readonly skills: readonly PluginItem[]
  readonly commands: readonly PluginItem[]
  readonly agents: readonly PluginItem[]
  readonly hooks: readonly PluginHook[]
  readonly mcpServers: readonly PluginItem[]
  readonly other: readonly PluginPart[]
}

/** How one agent takes one package: only the parts the package has, each with its reason when it does not work. */
export interface PluginReach { readonly agentId: AgentId; readonly parts: readonly PartSupport[] }

/** An agent plugin added from a local directory in Claude Code's plugin layout. */
export interface PluginEntry {
  readonly id: PluginId
  readonly name: string
  readonly version?: string
  readonly description: string
  /** Absolute directory on the Host. The package is read in place, never copied into an agent's own settings. */
  readonly path: string
  /** Whether new Sessions carry it unless their creation says otherwise. */
  readonly enabled: boolean
  readonly status: 'ready' | 'invalid' | 'missing'
  /** Why the package cannot be used. */
  readonly problem?: string
  readonly contents: PluginContents
  readonly reach: readonly PluginReach[]
}

/** A named value of an MCP server. A secret's value never leaves the Host once saved. */
export type McpVariable =
  | { readonly name: string; readonly secret: false; readonly value: string }
  | { readonly name: string; readonly secret: true }

/** How an MCP server is reached. Variables are the environment of a command, or the headers of a request. */
export type McpTransport<V> =
  | { readonly type: 'stdio'; readonly command: string; readonly args: readonly string[]; readonly variables: readonly V[] }
  | { readonly type: 'http' | 'sse'; readonly url: string; readonly variables: readonly V[] }

/** An MCP server added in OpenAtelier. */
export interface McpServerEntry {
  readonly id: McpServerId
  readonly name: string
  readonly enabled: boolean
  readonly transport: McpTransport<McpVariable>
}

/** A secret without a value keeps the one already saved. */
export interface McpServerInput {
  /** Absent for a new server. */
  readonly id?: McpServerId
  readonly name: string
  readonly enabled: boolean
  readonly transport: McpTransport<{ readonly name: string; readonly secret: boolean; readonly value?: string }>
}

/** Everything OpenAtelier hands to agents on one Host, replaced as a whole on every change. */
export interface ExtensionState {
  readonly plugins: readonly PluginEntry[]
  readonly mcpServers: readonly McpServerEntry[]
  /** Text given to every agent in addition to its own instruction files. Empty when unset. */
  readonly instructions: string
}

/**
 * Manage what new Sessions carry. A change reaches Sessions created afterwards; a Session already open keeps what it
 * was created with.
 */
export interface AgentExtensions {
  follow(hostId: HostId, signal: AbortSignal): AsyncIterable<ExtensionState>
  /** Read a package from a local directory. An unreadable one is rejected as `invalid` and not added. */
  addPlugin(hostId: HostId, path: string, signal: AbortSignal): Promise<PluginEntry>
  setPluginEnabled(hostId: HostId, id: PluginId, enabled: boolean, signal: AbortSignal): Promise<void>
  /** Forget the package. Its directory is left alone. */
  removePlugin(hostId: HostId, id: PluginId, signal: AbortSignal): Promise<void>
  saveMcpServer(hostId: HostId, input: McpServerInput, signal: AbortSignal): Promise<McpServerEntry>
  removeMcpServer(hostId: HostId, id: McpServerId, signal: AbortSignal): Promise<void>
  setInstructions(hostId: HostId, text: string, signal: AbortSignal): Promise<void>
}
