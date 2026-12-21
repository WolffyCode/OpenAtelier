/** What Claude Code would run on its own in a directory, and where the user already trusted it. Its files are only read. */
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { DirectoryReport } from '@openatelier/agent-contracts/host'
import type { DirectoryTrust } from '@openatelier/agent-contracts/public'

type Run = DirectoryTrust['runs'][number]
type Fields = Readonly<Record<string, unknown>>

const projectSettings = ['.claude/settings.json', '.claude/settings.local.json']
const mcpSettings = '.mcp.json'

/** @param value Untrusted settings value.
 * @returns Its fields, none when it is no object.
 */
function fieldsOf(value: unknown): Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Fields : {}
}

function listOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : []
}

/** @param path A JSON file of the user or the project.
 * @returns Its fields, or undefined when there is no such file.
 * @throws When it is there and cannot be read as JSON.
 */
async function read(path: string): Promise<Fields | undefined> {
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

/** @param settings Project settings, whose `hooks` hold groups per event.
 * @returns Each handler, named by its event and the tools it matches.
 */
function hooksOf(settings: Fields): Run[] {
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

/** @param settings A project's MCP file.
 * @returns Each server with the command or address it is reached by.
 */
function serversOf(settings: Fields): Run[] {
  return Object.entries(fieldsOf(settings.mcpServers)).map(([name, server]) => {
    const { command, args, url } = fieldsOf(server)
    return { kind: 'mcp-server' as const, name, command: command === undefined ? String(url) : [command, ...listOf(args)].join(' ') }
  })
}

/** @param directory Directory a Session would start in.
 * @returns It and every directory above, since Claude Code takes MCP servers from all of them.
 */
function upward(directory: string): string[] {
  const above = dirname(directory)
  return above === directory ? [directory] : [directory, ...upward(above)]
}

/** @param configFile Claude Code's own state file.
 * @returns The directories trusted there. A file that cannot be read trusts nothing, so the user is asked.
 */
async function trustedIn(configFile: string): Promise<string[]> {
  const state = await read(configFile).catch(() => undefined)
  const projects = Object.entries(fieldsOf(state?.projects))
  return projects.filter(([, project]) => fieldsOf(project).hasTrustDialogAccepted === true).map(([path]) => path)
}

/** @param directory Real path of the directory.
 * @param configFile Claude Code's own state file.
 * @returns What it runs there, and where the user trusts it.
 */
export async function inspectDirectory(directory: string, configFile: string): Promise<DirectoryReport> {
  const sources = [
    ...projectSettings.map(name => ({ path: join(directory, name), runsOf: hooksOf })),
    ...upward(directory).map(path => ({ path: join(path, mcpSettings), runsOf: serversOf })),
  ]
  const runs: Run[] = []
  const unreadable: string[] = []
  for (const { path, runsOf } of sources) {
    try {
      runs.push(...runsOf(await read(path) ?? {}))
    } catch {
      // Named to the user, who decides without knowing what the file runs.
      unreadable.push(path)
    }
  }
  return { trusted: await trustedIn(configFile), runs, unreadable }
}
