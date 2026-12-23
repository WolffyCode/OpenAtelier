/**
 * Claude Code as one agent of the Host. Removing this module takes away Claude Code and nothing else.
 * @module @openatelier/agent-claude
 */
import z from '@deepseek-ai/schemastery'
import type { PaseoAgents } from '@openatelier/agent-directory-paseo'
import { claudeCode } from './agent.ts'
import { claudeFiles } from './directory-report.ts'
import { type KeyStore, ownAccount, type SupplierConfig, suppliersOf } from './suppliers.ts'

export type {
  KeyStore, ModelAliases, SupplierConfig, SupplierLaunch, SupplierModel, SupplierStrength,
} from './suppliers.ts'

/** Cordis plugin name. */
export const name = 'oaAgentClaude'
/** The adapter that runs agents in the private daemon, and the store of the connections' keys. */
export const inject = ['oaPaseoAgents', 'credentials']

/** Where Claude Code keeps its own files, and the connections offered besides the user's own account. */
export interface Config {
  /** Claude Code's configuration directory, when the runtime sets `CLAUDE_CONFIG_DIR` for it. Defaults to the home directory. */
  configDirectory?: string
  /** Other endpoints, such as a relay, and other commands that start Claude Code. */
  suppliers?: SupplierConfig[]
  /**
   * The connection every new Session starts on: the id of one of `suppliers`, or `official` for the user's own account.
   * Without it a new Session starts on the one used last.
   */
  defaultSupplier?: string
}

const Level = z.object({ id: z.string().required(), label: z.string().required() })
const Model = z.object({
  id: z.string().required(), label: z.string().required(), description: z.string(), strengths: z.array(Level),
  defaultStrength: z.string(),
})
const Launch = z.object({ command: z.string().required(), arguments: z.array(z.string()), configDirectory: z.string().required() })
const Aliases = z.object({ opus: z.string(), sonnet: z.string(), haiku: z.string(), subagent: z.string() })
const Supplier: z<SupplierConfig> = z.object({
  id: z.string().required(),
  label: z.string().required(),
  baseUrl: z.string(),
  credential: z.string(),
  // Its fields are only required where it is written.
  launch: z.union([Launch, z.const(undefined)]),
  models: z.array(Model).required(),
  aliases: Aliases,
  disallowedTools: z.array(z.string()),
})

/** Claude Code's own directory and the other connections. */
export const Config: z<Config> = z.object({
  configDirectory: z.string(),
  suppliers: z.array(Supplier).default([]),
  defaultSupplier: z.string(),
})

interface Host {
  oaPaseoAgents: PaseoAgents
  credentials: KeyStore
  effect(register: () => () => void): void
}

/** @param ctx Host plugin context.
 * @param config Where Claude Code keeps its own files, and the other connections.
 */
export function apply(ctx: Host, config: Config): void {
  const { suppliers: configs = [], configDirectory, defaultSupplier } = config
  const suppliers = suppliersOf(configs, ctx.credentials)
  const isKnown = defaultSupplier === undefined || defaultSupplier === ownAccount || configs.some(({ id }) => id === defaultSupplier)
  if (!isKnown) {
    throw /* plain-error: Deployment settings fail loud at load. */ new TypeError(
      `The default connection of Claude Code is not one of its connections: ${defaultSupplier}`,
    )
  }
  const agent = claudeCode(claudeFiles(configDirectory), { configs, suppliers, defaultSupplier, configDirectory })
  ctx.effect(() => ctx.oaPaseoAgents.register(agent))
}
