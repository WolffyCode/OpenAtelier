/**
 * Codex as one agent of the Host. Removing this module takes away Codex and nothing else.
 * @module @openatelier/agent-codex
 */
import { isAbsolute, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-credentials'
import z from '@deepseek-ai/schemastery'
import { configured, type ConnectionsConfig, connectionsFields, misconfigured, type PaseoAgents } from '@openatelier/agent-directory-paseo'
import { codex } from './agent.ts'
import { codexConfigFile } from './project-settings.ts'
import { connectionsOf, type SupplierConfig } from './suppliers.ts'

export type { SupplierConfig } from './suppliers.ts'

/** Cordis plugin name. */
export const name = 'oaAgentCodex'
/** The adapter that runs agents in the private daemon, and the store of the connections' keys. */
export const inject = ['oaPaseoAgents', 'credentials']

/** Where Codex keeps its own files, and the connections it is offered on. A change of the connections applies at once. */
export interface Config extends ConnectionsConfig<SupplierConfig> {
  /** Codex's home, when the runtime sets `CODEX_HOME` for it. Defaults to `~/.codex`. */
  configDirectory?: string
  /** Absolute directory for the Codex home of each connection. Defaults to `oa/codex-homes` in `OA_DATA_ROOT`. */
  homesDirectory?: string
}

/** Codex's own directory and the connections. */
export const Config = z.object({
  configDirectory: z.string(),
  ...connectionsFields,
  homesDirectory: z.string(),
})

/** @param homesDirectory The deployment's directory for them, when it names one.
 * @returns Where the connections' Codex homes go.
 * @throws When no absolute directory is known for them.
 */
function homesOf(homesDirectory: string | undefined): string {
  const { OA_DATA_ROOT: root } = process.env
  const homes = homesDirectory ?? (root === undefined ? undefined : join(root, 'oa', 'codex-homes'))
  if (homes === undefined || !isAbsolute(homes)) {
    throw misconfigured('Connections need an absolute homesDirectory or OA_DATA_ROOT')
  }
  return homes
}

/** @param ctx Host plugin context.
 * @param config Where Codex keeps its own files, and the connections.
 */
export function apply(ctx: Context & { oaPaseoAgents: PaseoAgents }, config: Config): void {
  const { configDirectory, homesDirectory } = config
  const connections = connectionsOf(() => config.suppliers.get(), () => homesOf(homesDirectory), ctx.credentials)
  const agent = codex(codexConfigFile(configDirectory), configured(ctx, config, connections, ctx.credentials), configDirectory)
  ctx.effect(() => ctx.oaPaseoAgents.register(agent))
}
