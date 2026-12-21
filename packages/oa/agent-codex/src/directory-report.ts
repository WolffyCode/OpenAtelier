/**
 * What Codex would run on its own in a directory, and what the directory's settings widen. Codex's files are only read.
 *
 * Observed with Codex 0.177.4 driven through its app server: it reads `.codex/` in every directory from the project
 * root down to the Session's directory, the project root being the nearest one above that holds a root marker (`.git`
 * by default, and then only a real repository), or only the Session's directory without one. It leaves out the
 * `.codex` of each such folder it does not find trusted; each start tells Codex that those listed here are (the
 * agent's `launchArguments`), and then it:
 * - starts the MCP servers of those folders, each with a minimal environment plus the variables its `env_vars` names
 *   from Codex's own; `bearer_token_env_var` and `env_http_headers` send such a variable to the server's address, and a
 *   `$name` in `env` is not expanded;
 * - gives every command the variables of `shell_environment_policy.set` (a `ZDOTDIR` there made each command run the
 *   directory's `.zshenv`), and lets its other rules replace the user's (`exclude` did), which decide which of Codex's
 *   variables reach a command;
 * - takes `sandbox_workspace_write.writable_roots` and `network_access` into the Session's sandbox;
 * - follows the rules of `.codex/rules/*.rules`, where `decision="allow"` let a command that asked to leave the sandbox
 *   run outside it without asking.
 * Codex ignores `notify`, `model_provider`, `model_providers`, `otel`, `profile` and `profiles` in a project, trusted
 * or not, saying so, and the daemon sets the sandbox and the approval policy itself, so these are not listed. Hooks run
 * only where the user trusted each one in Codex's own configuration; they are listed all the same.
 *
 * Codex's own trust of a project is not taken: untold, Codex marks the whole git root as trusted in the user's
 * configuration the first time a Session that may write starts there, so it would trust every other directory of the
 * repository too.
 */
import { existsSync, readFileSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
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
const rulesFolder = 'rules'
const rulesExtension = '.rules'
const defaultRootMarkers = ['.git']
const listSeparator = ', '
/** Rules of `shell_environment_policy` besides `set` that decide which of Codex's variables reach a command. */
const environmentRules = ['exclude', 'ignore_default_excludes', 'inherit', 'include_only']
/** Settings of an MCP server that take a variable from Codex's own environment and hand it on. */
const forwardingSettings = ['env_vars', 'bearer_token_env_var', 'env_http_headers']

/** @param configDirectory `CODEX_HOME`, when it is set for Codex.
 * @returns Codex's own configuration file. Without one it is in `~/.codex`.
 */
export function codexConfigFile(configDirectory: string | undefined): string {
  return join(configDirectory ?? join(homedir(), settingsFolder), configFile)
}

/** @param directory Real path of the Session's directory.
 * @param markers Names that mark a project root; one may name a file or a folder, as `.git` does in a linked worktree.
 * @returns The directories whose `.codex` Codex reads, from the project root down.
 */
function projectLayers(directory: string, markers: readonly string[]): string[] {
  for (let place = directory; ; place = dirname(place)) {
    if (markers.some(marker => existsSync(join(place, marker)))) {
      const steps = relative(place, directory).split(sep).filter(step => step !== '')
      return [place, ...steps.map((_step, index) => join(place, ...steps.slice(0, index + 1)))]
    }
    if (dirname(place) === place) {
      return [directory]
    }
  }
}

/** @param userConfig Codex's own configuration file.
 * @returns The names it says mark a project root.
 */
function rootMarkersOf(userConfig: string): readonly string[] {
  let configured: unknown
  try {
    configured = fieldsOf(parse(readFileSync(userConfig, 'utf8'))).project_root_markers
  } catch {
    // The user's own file is no file of the directory: Codex itself starts on none it cannot read, and without one
    // the default markers hold.
    return defaultRootMarkers
  }
  return Array.isArray(configured) ? configured.filter(marker => typeof marker === 'string') : defaultRootMarkers
}

/** The directories whose `.codex` a Session's Codex reads, whichever home it has: a connection's keeps to the default
 * root markers, the user's own may name others. Used only for the report, where the Host keeps what the user saw.
 * @param directory Real path of the Session's directory.
 * @param userConfig Codex's own configuration file.
 * @returns Them, from the highest down.
 */
function layersIn(directory: string, userConfig: string): string[] {
  const layers = new Set([...projectLayers(directory, rootMarkersOf(userConfig)), ...projectLayers(directory, defaultRootMarkers)])
  // Every layer is the directory or one above it, so the shorter path is the higher one.
  return [...layers].sort((one, other) => one.length - other.length)
}

/** @param value A setting's value.
 * @returns It as text, a list joined, with what looks like a key hidden.
 */
function shown(value: unknown): string {
  return withoutKeys(Array.isArray(value) ? value.map(String).join(listSeparator) : String(value))
}

/** @param settings A project's `config.toml`.
 * @returns Its settings that hand on variables of Codex's own environment, each by its full name and the variables.
 */
function forwardersOf(settings: Fields): Widening[] {
  const environment = fieldsOf(settings.shell_environment_policy)
  const rules = environmentRules.filter(rule => rule in environment)
  const forwarders: Widening[] = [
    ...variablesOf(environment.set, 'shell_environment_policy.set'),
    ...rules.map(rule => ({ name: `shell_environment_policy.${rule}`, value: shown(environment[rule]) })),
  ]
  // A snapshot of the shell's environment, keys included, may be written into the Codex home. A project turning it on
  // overrides a connection's home, which turns it off; whether 0.177.4 then writes one was not seen either way.
  const snapshot = fieldsOf(settings.features).shell_snapshot
  if (snapshot !== undefined && snapshot !== false) {
    forwarders.push({ name: 'features.shell_snapshot', value: shown(snapshot) })
  }
  for (const [server, fields] of Object.entries(fieldsOf(settings.mcp_servers))) {
    const config = fieldsOf(fields)
    for (const setting of forwardingSettings.filter(name => config[name] !== undefined)) {
      forwarders.push({ name: `mcp_servers.${server}.${setting}`, value: shown(variableNamesIn(setting, config[setting])) })
    }
  }
  return forwarders
}

/** @param setting A setting of an MCP server that hands on variables.
 * @param value Its value.
 * @returns The names of the variables it hands on.
 */
function variableNamesIn(setting: string, value: unknown): unknown {
  // The headers name a variable each; their names say nothing the user decides on.
  if (setting === 'env_http_headers') {
    return Object.values(fieldsOf(value))
  }
  // `env_vars` lists names, or tables that give the name beside where the variable comes from.
  if (setting === 'env_vars' && Array.isArray(value)) {
    return value.map(entry => (typeof entry === 'string' ? entry : fieldsOf(entry).name))
  }
  return value
}

/** @param settings A project's `config.toml`.
 * @returns What it widens: the sandbox, and the variables of Codex's environment it hands on.
 */
function widensOf(settings: Fields): Widening[] {
  const sandbox = fieldsOf(settings.sandbox_workspace_write)
  const roots = listOf(sandbox.writable_roots)
  const widens: Widening[] = []
  if (roots.length > 0) {
    widens.push({ name: 'sandbox_workspace_write.writable_roots', value: shown(roots) })
  }
  if (sandbox.network_access === true) {
    widens.push({ name: 'sandbox_workspace_write.network_access', value: 'true' })
  }
  return [...widens, ...forwardersOf(settings)]
}

/** @param layer A directory whose `.codex` Codex reads.
 * @param unreadable Where files that cannot be read are named.
 * @returns Each rules file there, with its rules, which may let commands run outside the sandbox without asking.
 */
async function rulesIn(layer: string, unreadable: string[]): Promise<Widening[]> {
  const folder = join(layer, settingsFolder, rulesFolder)
  const names = await readdir(folder).catch((error: unknown) => {
    // A folder that is not there holds no rules; any other failure leaves them unknown.
    const isMissing = error instanceof Error && 'code' in error && error.code === 'ENOENT'
    if (!isMissing) unreadable.push(folder)
    return []
  })
  const widens: Widening[] = []
  for (const name of names.filter(file => file.endsWith(rulesExtension)).sort()) {
    const file = join(folder, name)
    const rules = await readFile(file, 'utf8').catch(() => {
      unreadable.push(file)
      return undefined
    })
    if (rules !== undefined) widens.push({ name: file, value: withoutKeys(rules.trim()) })
  }
  return widens
}

/** A connection's home turns Codex's plugins off. A project may turn them back on, and a plugin brings commands and
 * servers of its own, which run with Codex's environment.
 * @param settings A project's `config.toml`.
 * @returns The full names of its settings that turn plugins on.
 */
function pluginSettingsOf(settings: Fields): string[] {
  const plugins = fieldsOf(settings.features).plugins
  const enabled = Object.entries(fieldsOf(settings.plugins)).filter(([, plugin]) => fieldsOf(plugin).enabled !== false)
  return [...(plugins !== undefined && plugins !== false ? ['features.plugins'] : []), ...enabled.map(([name]) => `plugins.${name}`)]
}

/** What a project's settings take from Codex's environment and hand on, in a Session whose Codex home keeps to the
 * default root marker, as a connection's does.
 * @param directory Real path of the Session's directory.
 * @returns The full names of those settings and of those that turn plugins on, and the project's settings files that
 * cannot be read.
 */
export async function forwardersIn(directory: string): Promise<{ settings: string[]; unreadable: string[] }> {
  const settings: string[] = []
  const unreadable: string[] = []
  for (const layer of projectLayers(directory, defaultRootMarkers)) {
    const file = join(layer, settingsFolder, configFile)
    const project = await readFields(file, parse).catch(() => {
      unreadable.push(file)
      return undefined
    })
    settings.push(...forwardersOf(project ?? {}).map(({ name }) => name), ...pluginSettingsOf(project ?? {}))
  }
  return { settings: [...new Set(settings)], unreadable }
}

/** @param directory Real path of the Session's directory.
 * @param userConfig Codex's own configuration file, read for the user's root markers.
 * @returns What Codex runs and widens there. No directory counts as trusted by Codex's own word.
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
  const layers = layersIn(directory, userConfig)
  const runs: Run[] = []
  const plugins: Plugin[] = []
  const widens: Widening[] = []
  for (const layer of layers) {
    const project = await readable(join(layer, settingsFolder, configFile), parse)
    const hooks = await readable(join(layer, settingsFolder, hooksFile))
    runs.push(...serversOf(project.mcp_servers), ...hooksOf(project.hooks), ...hooksOf(hooks.hooks))
    widens.push(...widensOf(project), ...await rulesIn(layer, unreadable))
    // A plugin brings what its own files say, which are not read here.
    const enabled = Object.entries(fieldsOf(project.plugins)).filter(([, plugin]) => fieldsOf(plugin).enabled !== false)
    plugins.push(...enabled.map(([name]) => ({ name, readable: false })))
  }
  // Only a folder with a `.codex` brings anything; one without is shown nothing, and its `.codex` appearing later is new.
  const brought = layers.filter(layer => existsSync(join(layer, settingsFolder)))
  return { trusted: [], runs, plugins, widens, unreadable, layers: brought }
}
