/**
 * Agent plugins, skills, MCP servers and shared instructions that OpenAtelier keeps for agents.
 * @module @openatelier/agent-contracts/extensions
 */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { AgentId, HostId } from './public.ts'

/** Identifies an agent plugin added on one Host. It does not change when the package's contents do. */
export type PluginId = Branded<'openatelier.pluginId'>

/** Identifies an MCP server added in OpenAtelier, as opposed to one an agent reads from its own settings. */
export type McpServerId = Branded<'openatelier.mcpServerId'>

/** Identifies a single skill added on one Host. */
export type SkillId = Branded<'openatelier.skillId'>

/** Where something added from a market came from, as the market said it then. */
export interface MarketOrigin {
  readonly sourceId: string
  /** Names it within the source. */
  readonly entryId: string
  /** What the user knows it by, which may differ from the name agents use. */
  readonly title: string
  readonly description: string
  /** Who made it, by their own account. */
  readonly author?: string
  /** An `https:` address where its source can be read. */
  readonly page?: string
  /** A version number, or the start of a commit. */
  readonly version: string
  /** Changes with the content; compared to tell whether the source has something newer. */
  readonly revision: string
}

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

/**
 * What agents run from a package: on its own, as soon as a command or skill of it is used, or instead of the program of
 * the same name. Whatever it runs sees the environment of the agent, the key of the Session's connection included.
 */
export interface PluginRun {
  /** `command`: a command the package has run on its own, named by its setting. */
  readonly kind: 'hook' | 'mcp-server' | 'command'
  readonly name: string
  readonly command: string
  /**
   * Values given to it by name: the environment of a command, the headers of a request. What may be a key is masked,
   * the name of a variable a value refers to is not.
   */
  readonly variables?: readonly { readonly name: string; readonly value: string }[]
  /**
   * Variables of the agent's own environment whose values are put into `command` or `variables`. That environment
   * holds the key of the Session's connection. With `isSecret` the name is one of a password or key, which is then
   * handed to whatever `command` runs or reaches.
   */
  readonly takes?: readonly { readonly name: string; readonly isSecret: boolean }[]
}

/** A command or skill that lets the agent use tools without asking while it is carried out. */
export interface PluginAllowance { readonly name: string; readonly tools: string }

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
  readonly allows?: readonly PluginAllowance[]
  /** What the user agrees to. It changes with every file of the package. */
  readonly fingerprint: string
}

/** A single skill read before it is added. */
export type SkillPreview = Pick<PluginPreview, 'name' | 'description' | 'path' | 'runs' | 'allows' | 'fingerprint'>

/** An agent plugin in Claude Code's plugin layout. OpenAtelier keeps a copy of it, and agents load only that. */
export interface PluginEntry {
  readonly id: PluginId
  readonly name: string
  readonly version?: string
  readonly description: string
  /** Absolute directory on the Host it was added from; absent for one from a market. */
  readonly path?: string
  /** Absolute directory on the Host of the copy; where it should be while it is missing. */
  readonly directory: string
  readonly market?: MarketOrigin
  /** While it is off no agent starts with it, those of Sessions that were created with it included. It is off when added. */
  readonly enabled: boolean
  /** Of the copy. `missing`: it is gone, and the package has to be added again. */
  readonly status: 'ready' | 'invalid' | 'missing'
  /** The directory it was added from held something else when `follow` began. Reading and adding that directory again takes it over. */
  readonly hasUpdate?: true
  /** Why the package cannot be used. */
  readonly problem?: string
  readonly contents: PluginContents
  readonly reach: readonly PluginReach[]
  readonly runs: readonly PluginRun[]
  readonly allows?: readonly PluginAllowance[]
}

/** A single skill. OpenAtelier keeps a copy of it. No agent is given single skills yet. */
export interface SkillEntry extends Pick<PluginEntry, 'path' | 'directory' | 'market' | 'status' | 'hasUpdate' | 'problem' | 'runs' | 'allows'> {
  readonly id: SkillId
  readonly name: string
  readonly description: string
}

/** A value an MCP server from a market asks the user for. */
export interface McpNeed {
  /** The variable or header it goes into. */
  readonly name: string
  readonly isSecret: boolean
  /** The server does not work without it. */
  readonly isRequired: boolean
  readonly description?: string
  /** What the variable becomes, with `{}` where the user's value goes, such as `Bearer {}`. The value alone when absent. */
  readonly template?: string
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
  /** While it is off no agent starts with it, those of Sessions that were created with it included. It is off when added. */
  readonly enabled: boolean
  readonly transport: McpTransport<McpVariable>
  readonly market?: MarketOrigin
  /** What it asks the user for; only of one from a market. */
  readonly needs?: readonly McpNeed[]
  /** The names of the needed values that are not there. No agent is given the server until they are. */
  readonly missing?: readonly string[]
}

/** A secret without a value keeps the one already saved. */
export interface McpServerInput {
  /** Absent for a new server. */
  readonly id?: McpServerId
  /** Letters, digits, `-` and `_`. `paseo` and names that begin with `plugin_` are taken. */
  readonly name: string
  readonly enabled: boolean
  readonly transport: McpTransport<{ readonly name: string; readonly secret: boolean; readonly value?: string }>
}

/** Absolute paths on the Host: the directories that hold the copies of all plugins and skills, and the file with the MCP servers. */
export interface ExtensionPlaces { readonly plugin: string; readonly skill: string; readonly mcp: string }

/** Everything OpenAtelier keeps for agents on one Host, replaced as a whole on every change. */
export interface ExtensionState {
  readonly plugins: readonly PluginEntry[]
  readonly skills: readonly SkillEntry[]
  readonly mcpServers: readonly McpServerEntry[]
  readonly places: ExtensionPlaces
  /** Text given to every agent in addition to its own instruction files, as it is when the agent starts. Empty when unset. */
  readonly instructions: string
}

/**
 * Manage what Sessions carry. Which plugins and servers a Session carries is settled when it is created, and one that is
 * off cannot be chosen. What one of them says now applies whenever the agent of such a Session starts again: one removed
 * or turned off is then left out. An agent that runs keeps what it started with.
 */
export interface AgentExtensions {
  follow(hostId: HostId, signal: AbortSignal): AsyncIterable<ExtensionState>
  /** Read a package from a local directory without adding it. One that cannot be used is rejected as `invalid`, with the reason. */
  inspectPlugin(hostId: HostId, path: string, signal: AbortSignal): Promise<PluginPreview>
  /**
   * Copy a package the user agreed to, by the `fingerprint` of its preview, and leave it off. One added from the same
   * directory before is replaced and keeps its id and whether it is on. `stale` when it changed since the preview,
   * `conflict` when another has its name.
   */
  addPlugin(hostId: HostId, path: string, fingerprint: string, signal: AbortSignal): Promise<PluginEntry>
  setPluginEnabled(hostId: HostId, id: PluginId, enabled: boolean, signal: AbortSignal): Promise<void>
  /** Forget the package. Its directory is left alone. */
  removePlugin(hostId: HostId, id: PluginId, signal: AbortSignal): Promise<void>
  /** Read a single skill, a directory with a `SKILL.md`, as `inspectPlugin` reads a package. */
  inspectSkill(hostId: HostId, path: string, signal: AbortSignal): Promise<SkillPreview>
  /** Copy a skill the user agreed to, as `addPlugin` copies a package. */
  addSkill(hostId: HostId, path: string, fingerprint: string, signal: AbortSignal): Promise<SkillEntry>
  /** Delete the copy. The directory it came from is left alone. */
  removeSkill(hostId: HostId, id: SkillId, signal: AbortSignal): Promise<void>
  /** `conflict` when another server has its name. */
  saveMcpServer(hostId: HostId, input: McpServerInput, signal: AbortSignal): Promise<McpServerEntry>
  /** Give a server from a market values it asks for, by the names in `needs`. */
  fillMcpServer(hostId: HostId, id: McpServerId, values: Readonly<Record<string, string>>, signal: AbortSignal): Promise<void>
  removeMcpServer(hostId: HostId, id: McpServerId, signal: AbortSignal): Promise<void>
  setInstructions(hostId: HostId, text: string, signal: AbortSignal): Promise<void>
}

/** What a newer version would run, reach and allow, for the user to look at before it is taken. */
export interface NewerVersion {
  readonly fingerprint: string
  readonly runs: readonly PluginRun[]
  readonly allows: readonly PluginAllowance[]
}
