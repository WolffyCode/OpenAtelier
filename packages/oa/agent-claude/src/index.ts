/**
 * Claude Code as one agent of the Host. Removing this module takes away Claude Code and nothing else.
 * @module @openatelier/agent-claude
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { PaseoAgents } from '@openatelier/agent-directory-paseo'
import { claudeCode } from './agent.ts'

/** Cordis plugin name. */
export const name = 'oaAgentClaude'
/** The adapter that runs agents in the private daemon. */
export const inject = ['oaPaseoAgents']

/** Where Claude Code keeps its own files. */
export interface Config {
  /** Claude Code's configuration directory, when the runtime sets `CLAUDE_CONFIG_DIR` for it. Defaults to the home directory. */
  configDirectory?: string
}

interface Host {
  oaPaseoAgents: PaseoAgents
  effect(register: () => () => void): void
}

/** @param ctx Host plugin context.
 * @param config Where Claude Code keeps its own files.
 */
export function apply(ctx: Host, config: Config): void {
  const stateFile = join(config.configDirectory ?? homedir(), '.claude.json')
  ctx.effect(() => ctx.oaPaseoAgents.register(claudeCode(stateFile)))
}
