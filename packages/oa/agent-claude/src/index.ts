/**
 * Claude Code as one agent of the Host. Removing this module takes away Claude Code and nothing else.
 * @module @openatelier/agent-claude
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import z from '@deepseek-ai/schemastery'
import type { PaseoAgents } from '@openatelier/agent-directory-paseo'
import { claudeCode } from './agent.ts'
import { type KeyStore, type SupplierConfig, suppliersOf } from './suppliers.ts'

export type { KeyStore, SupplierConfig, SupplierModel, SupplierStrength } from './suppliers.ts'

/** Cordis plugin name. */
export const name = 'oaAgentClaude'
/** The adapter that runs agents in the private daemon, and the store of the connections' keys. */
export const inject = ['oaPaseoAgents', 'credentials']

/** Where Claude Code keeps its own files, and the connections offered besides the user's own account. */
export interface Config {
  /** Claude Code's configuration directory, when the runtime sets `CLAUDE_CONFIG_DIR` for it. Defaults to the home directory. */
  configDirectory?: string
  /** Other endpoints, such as a relay. */
  suppliers?: SupplierConfig[]
}

const Level = z.object({ id: z.string().required(), label: z.string().required() })
const Model = z.object({ id: z.string().required(), label: z.string().required(), description: z.string(), strengths: z.array(Level) })
const Supplier: z<SupplierConfig> = z.object({
  id: z.string().required(),
  label: z.string().required(),
  baseUrl: z.string().required(),
  credential: z.string().required(),
  models: z.array(Model).required(),
})

/** Claude Code's own directory and the other connections. */
export const Config: z<Config> = z.object({
  configDirectory: z.string(),
  suppliers: z.array(Supplier).default([]),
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
  const stateFile = join(config.configDirectory ?? homedir(), '.claude.json')
  const suppliers = suppliersOf(config.suppliers ?? [], ctx.credentials)
  ctx.effect(() => ctx.oaPaseoAgents.register(claudeCode(stateFile, suppliers)))
}
