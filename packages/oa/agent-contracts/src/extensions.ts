/**
 * Agent plugins, MCP servers and shared instructions that OpenAtelier hands to every agent.
 * @module @openatelier/agent-contracts/extensions
 */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { AgentId, DirectoryTrust, HostId } from './public.ts'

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

/** Whether hooks for one event run. */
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
  /** Only for `hooks` of an agent that does not run them all. An event absent from the list never runs. */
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

/** What agents run from a package without asking, as `DirectoryTrust.runs` lists it. */
export type PluginRun = Omit<DirectoryTrust['runs'][number], 'plugin'>

/** A package read before it is added, for the user to decide on. */
export interface PluginPreview {
  readonly name: string
  readonly version?: string
  readonly description: string
  /** Its real path. */
  readonly path: string
  readonly contents: PluginContents
  readonly reach: readonly PluginReach[]
  readonly runs: readonly PluginRun[]
  /** What the user agrees to. It changes with what the package runs, the files of its own that it names included. */
  readonly fingerprint: string
}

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
  /** `changed`: it runs something else than what the user agreed to, and is not carried until it is added again. */
  readonly status: 'ready' | 'invalid' | 'missing' | 'changed'
  /** Why the package cannot be used. */
  readonly problem?: string
  readonly contents: PluginContents
  readonly reach: readonly PluginReach[]
  readonly runs: readonly PluginRun[]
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
 * Manage what Sessions carry. Which plugins and servers a Session carries is settled when it is created. What one of
 * them says now applies whenever the agent of such a Session starts again, and one removed or turned `changed` is then
 * left out.
 */
export interface AgentExtensions {
  follow(hostId: HostId, signal: AbortSignal): AsyncIterable<ExtensionState>
  /** Read a package from a local directory without adding it. One that cannot be used is rejected as `invalid`. */
  inspectPlugin(hostId: HostId, path: string, signal: AbortSignal): Promise<PluginPreview>
  /**
   * Add a package the user agreed to, by the `fingerprint` of its preview, or agree to one that changed. `stale` when it
   * changed since the preview.
   */
  addPlugin(hostId: HostId, path: string, fingerprint: string, signal: AbortSignal): Promise<PluginEntry>
  setPluginEnabled(hostId: HostId, id: PluginId, enabled: boolean, signal: AbortSignal): Promise<void>
  /** Forget the package. Its directory is left alone. */
  removePlugin(hostId: HostId, id: PluginId, signal: AbortSignal): Promise<void>
  saveMcpServer(hostId: HostId, input: McpServerInput, signal: AbortSignal): Promise<McpServerEntry>
  removeMcpServer(hostId: HostId, id: McpServerId, signal: AbortSignal): Promise<void>
  setInstructions(hostId: HostId, text: string, signal: AbortSignal): Promise<void>
}
