/**
 * Codex as one agent of the Host. Removing this module takes away Codex and nothing else.
 * @module @openatelier/agent-codex
 */
import z from '@deepseek-ai/schemastery'
import type { PaseoAgents } from '@openatelier/agent-directory-paseo'
import { codex } from './agent.ts'
import { codexConfigFile } from './directory-report.ts'

/** Cordis plugin name. */
export const name = 'oaAgentCodex'
/** The adapter that runs agents in the private daemon. */
export const inject = ['oaPaseoAgents']

/** Where Codex keeps its own files. */
export interface Config {
  /** Codex's home, when the runtime sets `CODEX_HOME` for it. Defaults to `~/.codex`. */
  configDirectory?: string
}

/** Codex's own directory. */
export const Config: z<Config> = z.object({
  configDirectory: z.string(),
})

interface Host {
  oaPaseoAgents: PaseoAgents
  effect(register: () => () => void): void
}

/** @param ctx Host plugin context.
 * @param config Where Codex keeps its own files.
 */
export function apply(ctx: Host, config: Config): void {
  ctx.effect(() => ctx.oaPaseoAgents.register(codex(codexConfigFile(config.configDirectory))))
}
