/** Claude Code's JSON files and what they make it run. They are only read. */
import { readFile } from 'node:fs/promises'
import type { DirectoryTrust } from '@openatelier/agent-contracts/public'
import { type Fields, fieldsOf, listOf } from './fields.ts'

/** Something Claude Code runs on its own. */
export type Run = DirectoryTrust['runs'][number]

/** @param path A JSON file of the user, the project or a plugin.
 * @returns Its fields, or undefined when there is no such file.
 * @throws When it is there and cannot be read as JSON.
 */
export async function readFields(path: string): Promise<Fields | undefined> {
  try {
    return fieldsOf(JSON.parse(await readFile(path, 'utf8')))
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : undefined
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return undefined
    }
    throw error
  }
}

/** @param settings A file whose `hooks` hold groups per event.
 * @returns Each handler, named by its event and the tools it matches.
 */
export function hooksOf(settings: Fields): Run[] {
  const runs: Run[] = []
  for (const [event, groups] of Object.entries(fieldsOf(settings.hooks))) {
    for (const { matcher, hooks } of listOf(groups).map(fieldsOf)) {
      const name = typeof matcher === 'string' && matcher !== '' ? `${event} (${matcher})` : event
      for (const { command, url, type } of listOf(hooks).map(fieldsOf)) {
        runs.push({ kind: 'hook', name, command: String(command ?? url ?? type) })
      }
    }
  }
  return runs
}

/** @param servers MCP servers by name.
 * @returns Each server with the command or address it is reached by.
 */
export function serversOf(servers: unknown): Run[] {
  return Object.entries(fieldsOf(servers)).map(([name, server]) => {
    const { command, args, url } = fieldsOf(server)
    return { kind: 'mcp-server', name, command: command === undefined ? String(url) : [command, ...listOf(args)].join(' ') }
  })
}
