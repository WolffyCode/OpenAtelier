/**
 * The `.codex` folders of a project: which ones Codex reads in a directory, and which of their settings hand its
 * environment on. The files are only read.
 *
 * Observed with Codex 0.177.4 driven through its app server: it reads `.codex/` in every directory from the project
 * root down to the Session's directory, the project root being the nearest one above that holds a root marker (`.git`
 * by default, and then only a real repository), or only the Session's directory without one. It leaves out the
 * `.codex` of each such folder it does not find trusted. Of the settings it does take, some reach its own environment:
 * the MCP servers get the variables `env_vars` names, `bearer_token_env_var` and `env_http_headers` send such a variable
 * to the server's address, and `shell_environment_policy` decides which of them a command gets, its rules taking the
 * place of the user's (`exclude` did).
 */
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import type { KeyRisk } from '@openatelier/agent-contracts/public'
import { type Fields, fieldsOf, readFields } from '@openatelier/agent-directory/parsing'
import { parse } from 'smol-toml'

const settingsFolder = '.codex'
const configFile = 'config.toml'
const defaultRootMarkers = ['.git']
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
 * root markers, the user's own may name others.
 * @param directory Real path of the Session's directory.
 * @param userConfig Codex's own configuration file.
 * @returns Those that have one.
 */
export function settingsLayers(directory: string, userConfig: string): string[] {
  const layers = new Set([...projectLayers(directory, rootMarkersOf(userConfig)), ...projectLayers(directory, defaultRootMarkers)])
  return [...layers].filter(layer => existsSync(join(layer, settingsFolder)))
}

/** @param settings A project's `config.toml`.
 * @returns The full names of its settings that hand on variables of Codex's own environment.
 */
function forwardersOf(settings: Fields): string[] {
  const environment = fieldsOf(settings.shell_environment_policy)
  const variables = Object.keys(fieldsOf(environment.set)).map(name => `set.${name}`)
  const rules = environmentRules.filter(rule => rule in environment)
  const forwarders = [...variables, ...rules].map(name => `shell_environment_policy.${name}`)
  // A snapshot of the shell's environment, keys included, may be written into the Codex home. A project turning it on
  // overrides a connection's home, which turns it off; whether 0.177.4 then writes one was not seen either way.
  const snapshot = fieldsOf(settings.features).shell_snapshot
  if (snapshot !== undefined && snapshot !== false) {
    forwarders.push('features.shell_snapshot')
  }
  for (const [server, fields] of Object.entries(fieldsOf(settings.mcp_servers))) {
    const config = fieldsOf(fields)
    forwarders.push(...forwardingSettings.filter(name => config[name] !== undefined).map(name => `mcp_servers.${server}.${name}`))
  }
  return forwarders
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
 * @returns The settings that do and those that turn plugins on, by their file, and the project's settings files that cannot be
 * read. Undefined when there are none of either.
 */
export async function keyRiskIn(directory: string): Promise<KeyRisk | undefined> {
  const handsOn: { file: string; settings: string[] }[] = []
  const unreadable: string[] = []
  for (const layer of projectLayers(directory, defaultRootMarkers)) {
    const file = join(layer, settingsFolder, configFile)
    const project = await readFields(file, parse).catch(() => {
      unreadable.push(file)
      return undefined
    }) ?? {}
    const settings = [...forwardersOf(project), ...pluginSettingsOf(project)]
    if (settings.length > 0) {
      handsOn.push({ file, settings })
    }
  }
  return handsOn.length === 0 && unreadable.length === 0 ? undefined : { handsOn, unreadable }
}

/** The settings that have Codex use another service than the account it is signed in to. */
const serviceSettings = ['model_provider', 'openai_base_url', 'oss_provider', 'profile']
/** The variables it takes a key from. */
const serviceVariable = /^(?:OPENAI|CODEX)_/u

/** `codex login status` tells of the account in its home alone, which Codex may not need.
 * @param sources What a Session is started with and reads: the names of its variables, the settings that go with the start,
 * the configuration file of its home, and its directory.
 * @returns Whether it may run on something else. A file that cannot be read may say so.
 */
export async function mayRunWithoutSignIn({ variables, settings, userConfig, directory }: {
  readonly variables: readonly string[]
  readonly settings: string | undefined
  readonly userConfig: string
  readonly directory: string | undefined
}): Promise<boolean> {
  if (variables.some(name => serviceVariable.test(name))) return true
  const layers = directory === undefined ? [] : settingsLayers(directory, userConfig)
  try {
    const files = [userConfig, ...layers.map(layer => join(layer, settingsFolder, configFile))]
    const read = await Promise.all(files.map(file => readFields(file, parse)))
    const given = settings === undefined ? {} : fieldsOf(parse(settings))
    return [given, ...read].some(fields => fields !== undefined && serviceSettings.some(name => fields[name] !== undefined))
  } catch {
    // Not to be read, or no TOML: Codex may make more of it.
    return true
  }
}
