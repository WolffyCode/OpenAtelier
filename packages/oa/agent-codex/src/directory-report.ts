/**
 * What Codex would run on its own in a directory, what the directory's settings widen, and whether the user already
 * trusted it there. Codex's files are only read.
 *
 * Observed with Codex 0.177.4 driven through its app server: it reads `.codex/` in every directory from the project
 * root down to the Session's directory, the project root being the nearest one above that holds a root marker (`.git`
 * by default), or only the Session's directory without one. In a project it does not trust, it still starts the MCP
 * servers of those folders, gives every command the variables of `shell_environment_policy.set` (a `ZDOTDIR` there
 * made each command run the directory's `.zshenv`), lets its `exclude` replace the user's own exclusions (and so its
 * other rules of which variables reach a command), and takes `sandbox_workspace_write.writable_roots` and
 * `network_access` into the Session's sandbox.
 * Hooks run only in a project trusted in Codex's own configuration, and then only those the user trusted one by one;
 * they are listed all the same. `notify`, `model_provider` and `model_providers` are ignored in a project, and the
 * daemon sets the sandbox and the approval policy itself, so these are not listed.
 */
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import type { DirectoryReport } from '@openatelier/agent-contracts/host'
import {
  type Fields, fieldsOf, hooksOf, listOf, readFields, type Run, serversOf, variablesOf, withoutKeys,
} from '@openatelier/agent-directory/parsing'
import { parse } from 'smol-toml'

type Plugin = DirectoryReport['plugins'][number]
type Widening = DirectoryReport['widens'][number]

const settingsFolder = '.codex'
const configFile = 'config.toml'
const hooksFile = 'hooks.json'
const defaultRootMarkers = ['.git']
const trustedLevel = 'trusted'
const listSeparator = ', '
/** Settings of `shell_environment_policy` besides `set` that decide which variables reach the commands Codex runs.
 * A project's value replaces the user's (observed with `exclude`), which may hand a connection's key to the commands.
 */
const environmentRules = ['exclude', 'ignore_default_excludes', 'inherit', 'include_only']

/** @param configDirectory `CODEX_HOME`, when it is set for Codex.
 * @returns Codex's own configuration file. Without one it is in `~/.codex`.
 */
export function codexConfigFile(configDirectory: string | undefined): string {
  return join(configDirectory ?? join(homedir(), settingsFolder), configFile)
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

/** @param settings A project's `config.toml`.
 * @returns What it widens beyond the sandbox and the environment the user set, each setting by its full name.
 */
function widensOf(settings: Fields): Widening[] {
  const sandbox = fieldsOf(settings.sandbox_workspace_write)
  const environment = fieldsOf(settings.shell_environment_policy)
  const roots = listOf(sandbox.writable_roots).map(String)
  const widens: Widening[] = []
  if (roots.length > 0) {
    widens.push({ name: 'sandbox_workspace_write.writable_roots', value: withoutKeys(roots.join(listSeparator)) })
  }
  if (sandbox.network_access === true) {
    widens.push({ name: 'sandbox_workspace_write.network_access', value: 'true' })
  }
  widens.push(...variablesOf(environment.set, 'shell_environment_policy.set'))
  for (const rule of environmentRules.filter(name => name in environment)) {
    const value = environment[rule]
    const text = Array.isArray(value) ? value.map(String).join(listSeparator) : String(value)
    widens.push({ name: `shell_environment_policy.${rule}`, value: withoutKeys(text) })
  }
  return widens
}

/** What a project's settings change about the environment of the commands Codex runs, in a Session whose Codex home
 * keeps to the default root marker, as a connection's does.
 * @param directory Real path of the Session's directory.
 * @returns The `shell_environment_policy` rules the project sets, and its settings files that cannot be read.
 */
export async function environmentRulesIn(directory: string): Promise<{ rules: string[]; unreadable: string[] }> {
  const rules = new Set<string>()
  const unreadable: string[] = []
  for (const layer of await projectLayers(directory, defaultRootMarkers)) {
    const file = join(layer, settingsFolder, configFile)
    const project = await readFields(file, parse).catch(() => {
      unreadable.push(file)
      return undefined
    })
    const environment = fieldsOf(project?.shell_environment_policy)
    for (const rule of [...environmentRules, 'set'].filter(name => name in environment)) rules.add(rule)
  }
  return { rules: [...rules], unreadable }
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
 * @returns What Codex runs and widens there, and whether the user trusts it there.
 */
export async function inspectDirectory(directory: string, userConfig: string): Promise<DirectoryReport> {
  const unreadable: string[] = []
  const readable = async (path: string, read?: (text: string) => unknown): Promise<Fields> => {
    try {
      return await readFields(path, read) ?? {}
    } catch {
      // Named to the user, who decides without knowing what the file runs.
      unreadable.push(path)
      return {}
    }
  }
  // The user's own file is no file of the directory: one that cannot be read only trusts nothing, so the user is asked.
  const config = await readFields(userConfig, parse).catch(() => undefined) ?? {}
  const configuredMarkers = config.project_root_markers
  const markers = Array.isArray(configuredMarkers) ? configuredMarkers.filter(marker => typeof marker === 'string') : defaultRootMarkers
  // A Session on a connection reads Codex's settings from that connection's home, where the default markers hold.
  const ownLayers = await projectLayers(directory, markers)
  // Every layer is the directory or one above it, so the shorter path is the higher one.
  const allLayers = new Set([...ownLayers, ...await projectLayers(directory, defaultRootMarkers)])
  const layers = [...allLayers].sort((one, other) => one.length - other.length)
  const runs: Run[] = []
  const plugins: Plugin[] = []
  const widens: Widening[] = []
  for (const layer of layers) {
    const project = await readable(join(layer, settingsFolder, configFile), parse)
    const hooks = await readable(join(layer, settingsFolder, hooksFile))
    runs.push(...serversOf(project.mcp_servers), ...hooksOf(project.hooks), ...hooksOf(hooks.hooks))
    widens.push(...widensOf(project))
    // A plugin brings what its own files say, which are not read here.
    const enabled = Object.entries(fieldsOf(project.plugins)).filter(([, plugin]) => fieldsOf(plugin).enabled !== false)
    plugins.push(...enabled.map(([name]) => ({ name, readable: false })))
  }
  const root = ownLayers[0] ?? directory
  return { trusted: isTrustedIn(config, [directory, root]) ? [directory] : [], runs, plugins, widens, unreadable }
}
