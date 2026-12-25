/**
 * Claude Code as one agent of the Host. Removing this module takes away Claude Code and nothing else.
 * @module @openatelier/agent-claude
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-credentials'
import z from '@deepseek-ai/schemastery'
import { configured, type ConnectionsConfig, connectionsFields, type PaseoAgents } from '@openatelier/agent-directory-paseo'
import { claudeCode } from './agent.ts'
import { directoryVariable } from './settings-file.ts'
import { claudeFiles } from './settings-files.ts'
import { connectionsOf, type SupplierConfig } from './suppliers.ts'

export type { SupplierConfig, SupplierLaunch } from './suppliers.ts'

/** Cordis plugin name. */
export const name = 'oaAgentClaude'
/** The adapter that runs agents in the private daemon, and the store of the connections' keys. */
export const inject = ['oaPaseoAgents', 'credentials']

/** Where Claude Code keeps its own files, and the connections it is offered on. A change of the connections applies at once. */
export interface Config extends ConnectionsConfig<SupplierConfig> {
  /** Claude Code's configuration directory, when the runtime sets `CLAUDE_CONFIG_DIR` for it. Defaults to the home directory. */
  configDirectory?: string
}

/** Claude Code's own directory and the connections. */
export const Config = z.object({
  configDirectory: z.string(),
  ...connectionsFields,
})

/** @param ctx Host plugin context.
 * @param config Where Claude Code keeps its own files, and the connections.
 */
export function apply(ctx: Context & { oaPaseoAgents: PaseoAgents }, config: Config): void {
  const { configDirectory } = config
  const connections = connectionsOf(() => config.suppliers.get(), ctx.credentials)
  const placedIn = (directory: string) => ({ places: { [directoryVariable]: directory } })
  const agent = claudeCode(claudeFiles(configDirectory), configured(ctx, config, connections, ctx.credentials, placedIn), configDirectory)
  ctx.effect(() => ctx.oaPaseoAgents.register(agent))
}
