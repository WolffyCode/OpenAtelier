/**
 * reclaude as an agent of its own: a launcher of Claude Code that keeps every organization in a configuration directory of
 * its own. Its connections are the user's organizations; there is no account besides them. The daemon has it as a provider
 * derived from Claude's, so its Sessions are never taken for Claude's.
 * @module @openatelier/agent-claude/reclaude
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-credentials'
import { brandString } from '@deepseek-ai/dsh-brand'
import z from '@deepseek-ai/schemastery'
import type { AgentId } from '@openatelier/agent-contracts/public'
import {
  configured, type ConnectionConfig, connectionFields, Connections, type ConnectionsConfig, connectionsFields, expandedPath, type KeyStore,
  type PaseoAgents, type PlaceConfig,
} from '@openatelier/agent-directory-paseo'
import { type ClaudeIdentity, claudeCode } from './agent.ts'
import { claudeFiles } from './settings-files.ts'
import { byCommand, type Launched } from './suppliers.ts'

/** Cordis plugin name. */
export const name = 'oaAgentReclaude'
/** The adapter that runs agents in the private daemon, and the store of secret variables. */
export const inject = ['oaPaseoAgents', 'credentials']

/** The command, and the daemon's name for the provider. */
const reclaude = 'reclaude'

/** One organization. */
export interface OrganizationConfig extends ConnectionConfig {
  /** Its code, by which the user tells it apart. The command does not get it: it goes by the directory. */
  organization: string
  /** The directory its sign-in, settings and conversations are in, absolute or from `~/`. It has to be there. */
  directory: string
  /** Tools Claude Code may not use for it. */
  disallowedTools?: string[]
}

const Organization: z<OrganizationConfig> = z.object({
  ...connectionFields, organization: z.string().required(), directory: z.string().required(), disallowedTools: z.array(z.string()),
})

/** The organizations. A change of them, or of where the command is, applies at once. */
export type Config = ConnectionsConfig<OrganizationConfig>

/** The organizations, and where the command is. */
export const Config = z.object({ ...connectionsFields })

const identity: ClaudeIdentity = {
  id: brandString<AgentId>(reclaude), provider: reclaude, label: reclaude, command: reclaude, hasOwnAccount: false,
}

/** An organization together with the command, which is one for all of them. */
interface Started { readonly written: unknown; readonly command: string }

/**
 * Take the organizations as connections of Claude Code that are started by the command.
 * @param config - the organizations and the place of the command.
 * @param keys - where secret variables are stored.
 * @returns the connections; each is made anew when the command is somewhere else.
 */
export function organizationsOf(config: Pick<Config, 'suppliers' | 'place'>, keys: KeyStore): Connections<Launched> {
  let last: { readonly from: unknown; readonly command: string; readonly all: readonly unknown[] } | undefined
  const source = (): readonly unknown[] => {
    const from = config.suppliers.get()
    const { command: placed } = config.place.get() as PlaceConfig
    const command = placed === undefined ? reclaude : expandedPath(placed)
    if (last?.from !== from || last.command !== command) {
      last = { from, command, all: from.map(written => ({ ...written, started: { written, command } satisfies Started })) }
    }
    return last.all
  }
  return new Connections(source, (entry) => {
    const { started: { written, command } } = entry as { readonly started: Started }
    const { organization: _organization, directory, ...rest } = Organization(written as OrganizationConfig)
    return { ...rest, launch: { command, configDirectory: directory } }
  }, config => byCommand(config, keys, reclaude))
}

/** @param ctx Host plugin context.
 * @param config The organizations.
 */
export function apply(ctx: Context & { oaPaseoAgents: PaseoAgents }, config: Config): void {
  const connections = organizationsOf(config, ctx.credentials)
  const agent = claudeCode(claudeFiles(undefined), configured(ctx, config, connections, ctx.credentials), undefined, identity)
  ctx.effect(() => ctx.oaPaseoAgents.register(agent))
}
