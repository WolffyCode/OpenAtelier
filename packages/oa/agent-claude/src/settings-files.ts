/** Where Claude Code keeps its own files, and the ones it reads in a project. */
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** Claude Code's own files. */
export interface ClaudeFiles {
  /** The user's own agents. */
  readonly agents: string
  /** The user's settings. */
  readonly settings: string
  /** What its running processes say of themselves. */
  readonly sessions: string
  /** The transcripts of its Sessions. */
  readonly projects: string
}

/** @param configDirectory `CLAUDE_CONFIG_DIR`, when it is set for Claude Code. Without one its files are in `~/.claude`.
 * @returns Where its files are.
 */
export function claudeFiles(configDirectory: string | undefined): ClaudeFiles {
  const own = configDirectory ?? join(homedir(), '.claude')
  return { settings: join(own, 'settings.json'), sessions: join(own, 'sessions'), projects: join(own, 'projects'), agents: join(own, 'agents') }
}

/** Settings of a project, the later over the earlier. */
export const projectSettings = ['.claude/settings.json', '.claude/settings.local.json']
/** MCP servers of a directory. */
export const mcpSettings = '.mcp.json'
/** A project's own agents. */
export const projectAgents = '.claude/agents'

/** @param directory Directory a Session would start in.
 * @returns It and every directory above, the nearest first.
 */
export function upward(directory: string): string[] {
  const above = dirname(directory)
  return above === directory ? [directory] : [directory, ...upward(above)]
}
