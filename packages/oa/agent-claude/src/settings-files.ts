/** The files Claude Code reads in a project. */
import { dirname } from 'node:path'

/** Settings of a project, the later over the earlier. */
export const projectSettings = ['.claude/settings.json', '.claude/settings.local.json']
/** MCP servers of a directory. */
export const mcpSettings = '.mcp.json'
/** What a project brings for Claude Code besides its MCP servers. */
export const projectFolder = '.claude'
/** A project's own agents. */
export const projectAgents = '.claude/agents'

/** @param directory Directory a Session would start in.
 * @returns It and every directory above, the nearest first.
 */
export function upward(directory: string): string[] {
  const above = dirname(directory)
  return above === directory ? [directory] : [directory, ...upward(above)]
}
