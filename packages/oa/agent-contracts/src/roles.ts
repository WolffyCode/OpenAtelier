/**
 * Agent roles: named sets of a system prompt, skills, MCP servers and plugins that OpenAtelier keeps on a Host. No agent is
 * given one yet, so nothing kept here changes a Session.
 * @module @openatelier/agent-contracts/roles
 */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { LocalizedText } from '@deepseek-ai/dsh-package-manifest'
import type { McpServerId, PluginId, SkillId } from './extensions.ts'
import type { HostId } from './public.ts'

/** Identifies an agent role on one Host. */
export type RoleId = Branded<'openatelier.roleId'>

/** The drawings a role can have. */
export type RolePicture = 'general' | 'review' | 'writing' | 'pages'

/** What a role carries. What is removed from the Host is no longer carried by any role. */
export interface RoleCarries {
  readonly skillIds: readonly SkillId[]
  readonly mcpServerIds: readonly McpServerId[]
  readonly pluginIds: readonly PluginId[]
}

/** One role. The one the application comes with has its texts in every language until the user saves it. */
export interface AgentRole extends RoleCarries {
  readonly id: RoleId
  /** Unlike that of any other role. */
  readonly name: LocalizedText
  /** What it is for; may be empty. */
  readonly description: LocalizedText
  /** The rules it keeps, besides the agent's own instructions. */
  readonly prompt: LocalizedText
  /** Its drawing; the first letter of its name when absent. */
  readonly picture?: RolePicture
}

/** A role as the user filled it in. */
export interface RoleInput extends RoleCarries, Pick<AgentRole, 'picture'> {
  /** Absent for a new role. */
  readonly id?: RoleId
  readonly name: string
  readonly description: string
  readonly prompt: string
}

/** Who a role is set for: a CLI, by the id the agent directory lists it under, or one model provider of it. */
export interface RoleSeat { readonly cliId: string; readonly providerId?: string }

/** A role set for someone. Whoever has none follows what is less exact or further away, and in the end the default role. */
export interface RoleAssignment extends RoleSeat { readonly roleId: RoleId }

/** What the user set for one directory. Nothing of it is written into the directory. */
export interface DirectoryRoles {
  /** Absolute; of a repository with several working trees, its main one. */
  readonly path: string
  readonly assignments: readonly RoleAssignment[]
  /** What the repository brings that is not to be used here, by the ids the settings give it. */
  readonly leftOut: readonly string[]
  /** The fingerprints of what the repository would run that the user agreed to. */
  readonly agreed: readonly string[]
}

/** The roles of one Host, replaced as a whole on every change. */
export interface RoleState {
  /** In the order they were made. There is always at least the default one. */
  readonly roles: readonly AgentRole[]
  /** The role of whatever has none of its own. */
  readonly defaultRoleId: RoleId
  /** Set for every directory. */
  readonly assignments: readonly RoleAssignment[]
  /** In the order they were added. */
  readonly directories: readonly DirectoryRoles[]
}

/** Manage the roles of a Host and who has them. A `directory` is absolute; null stands for all of them. */
export interface AgentRoles {
  follow(hostId: HostId, signal: AbortSignal): AsyncIterable<RoleState>
  /** `invalid` without a name, `conflict` when another role has it, `not-found` when the role to change is gone. */
  saveRole(hostId: HostId, input: RoleInput, signal: AbortSignal): Promise<RoleId>
  /** Forget a role; what it carried stays on the Host. `conflict` for the default one. */
  removeRole(hostId: HostId, id: RoleId, signal: AbortSignal): Promise<void>
  setDefaultRole(hostId: HostId, id: RoleId, signal: AbortSignal): Promise<void>
  /** Set the role of a seat, or have it follow again with null. `not-found` when the role is gone. */
  assignRole(hostId: HostId, directory: string | null, seat: RoleSeat, id: RoleId | null, signal: AbortSignal): Promise<void>
  /** Have everything in a directory follow again, and use all its repository brings. What was agreed to stays agreed to. */
  followAgain(hostId: HostId, directory: string, signal: AbortSignal): Promise<void>
  /** Keep a directory although nothing is set for it. `invalid` when there is no such directory. */
  addDirectory(hostId: HostId, directory: string, signal: AbortSignal): Promise<string>
  /** Use something the repository brings in a directory, or leave it out. */
  leaveOut(hostId: HostId, directory: string, itemId: string, isLeftOut: boolean, signal: AbortSignal): Promise<void>
  /** Agree to what a repository would run, by its fingerprints. */
  agree(hostId: HostId, directory: string, fingerprints: readonly string[], signal: AbortSignal): Promise<void>
}
