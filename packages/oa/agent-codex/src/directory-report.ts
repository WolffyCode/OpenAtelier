/**
 * What Codex would run on its own in a directory, and whether the user already trusted it there. Codex's files are
 * only read.
 *
 * Observed with Codex 0.177.4 driven through its app server: it reads `.codex/` in every directory from the project
 * root down to the Session's directory, the project root being the nearest one above that holds a root marker (`.git`
 * by default), or only the Session's directory without one. It starts the MCP servers of those folders even when the
 * project is not trusted. Their hooks run only in a project trusted in Codex's own configuration, and then only those
 * the user trusted one by one; they are listed all the same.
 */
import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import type { DirectoryReport } from '@openatelier/agent-contracts/host'
import type { DirectoryTrust } from '@openatelier/agent-contracts/public'
import { parse } from 'smol-toml'
import { type Fields, fieldsOf, listOf, textOf } from './fields.ts'

type Run = DirectoryTrust['runs'][number]
type Plugin = DirectoryTrust['plugins'][number]

const settingsFolder = '.codex'
const configFile = 'config.toml'
const hooksFile = 'hooks.json'
const defaultRootMarkers = ['.git']
const trustedLevel = 'trusted'

/** @param configDirectory `CODEX_HOME`, when it is set for Codex.
 * @returns Codex's own configuration file. Without one it is in `~/.codex`.
 */
export function codexConfigFile(configDirectory: string | undefined): string {
  return join(configDirectory ?? join(homedir(), settingsFolder), configFile)
}

/** @param path A file that may be absent.
 * @returns Its text, or undefined when there is no such file.
 * @throws When it is there and cannot be read.
 */
async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : undefined
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return undefined
    }
    throw error
  }
}

/** @param path Path that may name a file or a folder, as `.git` does in a linked worktree.
 * @returns Whether anything is there.
 */
async function exists(path: string): Promise<boolean> {
  return (await stat(path).catch(() => undefined)) !== undefined
}

/** @param directory Real path of the Session's directory.
 * @param markers Names that mark a project root.
 * @returns The directories whose `.codex` Codex reads, from the project root down.
 */
async function projectLayers(directory: string, markers: readonly string[]): Promise<string[]> {
  for (let place = directory; ; place = dirname(place)) {
    const marked = await Promise.all(markers.map(marker => exists(join(place, marker))))
    if (marked.includes(true)) {
      const steps = relative(place, directory).split(sep).filter(step => step !== '')
      return [place, ...steps.map((_step, index) => join(place, ...steps.slice(0, index + 1)))]
    }
    if (dirname(place) === place) {
      return [directory]
    }
  }
}

/** @param hooks A `hooks` table: groups per event, each with a matcher and its handlers.
 * @returns Each handler, named by its event and the tools it matches.
 */
function hooksOf(hooks: unknown): Run[] {
  const runs: Run[] = []
  for (const [event, groups] of Object.entries(fieldsOf(hooks))) {
    for (const { matcher, hooks: handlers } of listOf(groups).map(fieldsOf)) {
      const name = textOf(matcher) === undefined ? event : `${event} (${String(matcher)})`
      for (const { command, url, type } of listOf(handlers).map(fieldsOf)) {
        runs.push({ kind: 'hook', name, command: String(command ?? url ?? type) })
      }
    }
  }
  return runs
}

/** @param servers The `mcp_servers` table.
 * @returns Each server with the command or address it is reached by.
 */
function serversOf(servers: unknown): Run[] {
  return Object.entries(fieldsOf(servers)).map(([name, server]) => {
    const { command, args, url } = fieldsOf(server)
    return { kind: 'mcp-server', name, command: command === undefined ? String(url) : [command, ...listOf(args)].join(' ') }
  })
}

/** @param config Codex's own configuration.
 * @param keys The Session's directory and its project root.
 * @returns Whether Codex trusts the project, as it looks the trust up for those paths.
 */
function isTrustedIn(config: Fields, keys: readonly string[]): boolean {
  const projects = fieldsOf(config.projects)
  return keys.some(key => fieldsOf(projects[key]).trust_level === trustedLevel)
}

/** @param directory Real path of the Session's directory.
 * @param userConfig Codex's own configuration file.
 * @returns What Codex runs there, and whether the user trusts it there.
 */
export async function inspectDirectory(directory: string, userConfig: string): Promise<DirectoryReport> {
  const unreadable: string[] = []
  const readable = async <T>(path: string, read: (text: string) => T): Promise<T | undefined> => {
    try {
      const text = await readText(path)
      return text === undefined ? undefined : read(text)
    } catch {
      // Named to the user, who decides without knowing what the file runs.
      unreadable.push(path)
      return undefined
    }
  }
  // The user's own file is no file of the directory: one that cannot be read only trusts nothing, so the user is asked.
  const config = fieldsOf(await readText(userConfig).then(text => (text === undefined ? {} : parse(text))).catch(() => ({})))
  const configuredMarkers = config.project_root_markers
  const markers = Array.isArray(configuredMarkers) ? configuredMarkers.filter(marker => typeof marker === 'string') : defaultRootMarkers
  const layers = await projectLayers(directory, markers)
  const runs: Run[] = []
  const plugins: Plugin[] = []
  for (const layer of layers) {
    const project = fieldsOf(await readable(join(layer, settingsFolder, configFile), parse))
    const hooks = fieldsOf(await readable(join(layer, settingsFolder, hooksFile), JSON.parse))
    runs.push(...serversOf(project.mcp_servers), ...hooksOf(project.hooks), ...hooksOf(hooks.hooks))
    // A plugin brings what its own files say, which are not read here.
    const enabled = Object.entries(fieldsOf(project.plugins)).filter(([, plugin]) => fieldsOf(plugin).enabled !== false)
    plugins.push(...enabled.map(([name]) => ({ name, readable: false })))
  }
  const root = layers[0] ?? directory
  return { trusted: isTrustedIn(config, [directory, root]) ? [directory] : [], runs, plugins, unreadable }
}
