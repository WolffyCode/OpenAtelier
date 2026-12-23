/**
 * Codex as one agent of the Host. Removing this module takes away Codex and nothing else.
 * @module @openatelier/agent-codex
 */
import { isAbsolute, join } from 'node:path'
import z from '@deepseek-ai/schemastery'
import type { PaseoAgents } from '@openatelier/agent-directory-paseo'
import { codex } from './agent.ts'
import { codexConfigFile } from './project-settings.ts'
import { type KeyStore, type SupplierConfig, suppliersOf } from './suppliers.ts'

export type { KeyStore, SupplierConfig, SupplierModel, SupplierStrength } from './suppliers.ts'

/** Cordis plugin name. */
export const name = 'oaAgentCodex'
/** The adapter that runs agents in the private daemon, and the store of the connections' keys. */
export const inject = ['oaPaseoAgents', 'credentials']

/** Where Codex keeps its own files, and the connections offered besides the user's own account. */
export interface Config {
  /** Codex's home, when the runtime sets `CODEX_HOME` for it. Defaults to `~/.codex`. */
  configDirectory?: string
  /** Other endpoints that speak the Responses API, such as a relay, over HTTPS unless on this machine. */
  suppliers?: SupplierConfig[]
  /** Connection for new Sessions. Omit to leave the choice to the user. */
  defaultSupplier?: string
  /** Absolute directory for the Codex home of each connection. Defaults to `oa/codex-homes` in `OA_DATA_ROOT`. */
  homesDirectory?: string
}

const Level = z.object({ id: z.string().required(), label: z.string().required() })
const Model = z.object({
  id: z.string().required(), label: z.string().required(), description: z.string(), strengths: z.array(Level),
  defaultStrength: z.string(),
})
const Supplier: z<SupplierConfig> = z.object({
  id: z.string().required(),
  label: z.string().required(),
  baseUrl: z.string().required(),
  credential: z.string().required(),
  models: z.array(Model).required(),
})

/** Codex's own directory and the other connections. */
export const Config: z<Config> = z.object({
  configDirectory: z.string(),
  suppliers: z.array(Supplier).default([]),
  defaultSupplier: z.string(),
  homesDirectory: z.string(),
})

interface Host {
  oaPaseoAgents: PaseoAgents
  credentials: KeyStore
  effect(register: () => () => void): void
}

/** @param config The deployment's settings.
 * @returns Where the connections' Codex homes go.
 * @throws When connections are listed and no absolute directory is known for their homes.
 */
function homesOf(config: Config): string {
  const { OA_DATA_ROOT: root } = process.env
  const homes = config.homesDirectory ?? (root === undefined ? undefined : join(root, 'oa', 'codex-homes'))
  if (homes === undefined || !isAbsolute(homes)) {
    throw /* plain-error: Deployment settings fail loud at load. */ new TypeError('Connections need an absolute homesDirectory or OA_DATA_ROOT')
  }
  return homes
}

/** @param ctx Host plugin context.
 * @param config Where Codex keeps its own files, and the other connections.
 */
export function apply(ctx: Host, config: Config): void {
  const { suppliers: configs = [], defaultSupplier } = config
  if (defaultSupplier !== undefined && defaultSupplier !== 'official' && !configs.some(entry => entry.id === defaultSupplier)) {
    throw /* plain-error: Invalid deployment config. */ new TypeError(`Unknown Codex default connection: ${defaultSupplier}`)
  }
  const suppliers = configs.length === 0 ? [] : suppliersOf(configs, homesOf(config), ctx.credentials)
  const agent = codex(codexConfigFile(config.configDirectory), suppliers, config.configDirectory, defaultSupplier)
  ctx.effect(() => ctx.oaPaseoAgents.register(agent))
}
