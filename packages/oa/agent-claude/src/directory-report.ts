/** What Claude Code would run on its own in a directory, and where the user already trusted it. Its files are only read. */
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { DirectoryReport } from '@openatelier/agent-contracts/host'
import {
  type Fields, fieldsOf, hooksOf, listOf, readFields, type Run, serversOf, variablesOf, withoutKeys,
} from '@openatelier/agent-directory/parsing'
import { inspectPlugins } from './directory-plugins.ts'
import { modeOf, projectOf, projectPersonas } from './personas.ts'
import { mcpSettings, projectFolder, projectSettings, upward } from './settings-files.ts'

/** Settings that hold a command Claude Code runs without asking once the directory is trusted (2.1.353). */
const commandSettings = ['apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'gcpAuthRefresh', 'otelHeadersHelper', 'proxyAuthHelper']

type Widening = DirectoryReport['widens'][number]

/** Claude Code's own files. */
export interface ClaudeFiles {
  /** Its state file, which remembers the directories the user trusted. */
  readonly state: string
  /** The user's own agents. */
  readonly agents: string
  /** The user's settings. */
  readonly settings: string
  /** Its plugins and their marketplaces. */
  readonly plugins: string
  /** What its running processes say of themselves. */
  readonly sessions: string
  /** The transcripts of its Sessions. */
  readonly projects: string
}

/** @param configDirectory `CLAUDE_CONFIG_DIR`, when it is set for Claude Code.
 * @returns Where its files are. Without one the state file is beside `~/.claude`, not in it.
 */
export function claudeFiles(configDirectory: string | undefined): ClaudeFiles {
  const own = configDirectory ?? join(homedir(), '.claude')
  return {
    state: join(configDirectory ?? homedir(), '.claude.json'), settings: join(own, 'settings.json'), plugins: join(own, 'plugins'),
    sessions: join(own, 'sessions'), projects: join(own, 'projects'), agents: join(own, 'agents'),
  }
}

/** @param settings A project's settings.
 * @returns The commands they set, named by their setting.
 */
function commandsOf(settings: Fields): Run[] {
  return commandSettings.flatMap((name) => {
    const command = settings[name]
    return typeof command === 'string' ? [{ kind: 'command' as const, name, command: withoutKeys(command) }] : []
  })
}

/** Claude Code takes these from a trusted project (2.1.353). The mode is left out: the daemon always sets it itself.
 * @param settings A project's settings.
 * @returns Those that let it do more without asking, or change what its commands run in.
 */
function widensOf(settings: Fields): Widening[] {
  const permissions = fieldsOf(settings.permissions)
  const lists = ['allow', 'additionalDirectories'].filter(name => listOf(permissions[name]).length > 0)
  return [
    ...lists.map(name => ({ name: `permissions.${name}`, value: listOf(permissions[name]).join(', ') })),
    ...variablesOf(settings.env, 'env'),
    ...Object.entries(fieldsOf(settings.sandbox)).map(([name, value]) => ({ name: `sandbox.${name}`, value: withoutKeys(JSON.stringify(value)) })),
  ]
}

/** @param given Servers in the head of an agent's file: names of those configured elsewhere, or servers of its own.
 * @returns Its own ones.
 */
function inlineServers(given: unknown): readonly Fields[] {
  return Array.isArray(given) ? listOf(given).map(fieldsOf) : [fieldsOf(given)]
}

/** Claude Code 2.1.353 takes the MCP servers of every directory above, also beyond the repository's root, and what is in
 * `.claude` up to that root.
 * @param directory Real path of the directory.
 * @returns It and those above that hold any of it.
 */
async function layersOf(directory: string): Promise<string[]> {
  const project = await projectOf(directory)
  return upward(directory).filter(path => (
    existsSync(join(path, mcpSettings)) || (project.includes(path) && existsSync(join(path, projectFolder)))
  ))
}

/** @param stateFile Claude Code's own state file.
 * @returns The directories trusted there. A file that cannot be read trusts nothing, so the user is asked.
 */
async function trustedIn(stateFile: string): Promise<string[]> {
  const state = await readFields(stateFile).catch(() => undefined)
  const projects = Object.entries(fieldsOf(state?.projects))
  return projects.filter(([, project]) => fieldsOf(project).hasTrustDialogAccepted === true).map(([path]) => path)
}

/** @param directory Real path of the directory.
 * @param files Claude Code's own files.
 * @returns What it runs there, and where the user trusts it.
 */
export async function inspectDirectory(directory: string, files: ClaudeFiles): Promise<DirectoryReport> {
  const unreadable: string[] = []
  const readable = async (path: string): Promise<Fields> => {
    try {
      return await readFields(path) ?? {}
    } catch {
      // Named to the user, who decides without knowing what the file runs.
      unreadable.push(path)
      return {}
    }
  }
  const runs: Run[] = []
  const widens: Widening[] = []
  const settings: Record<string, unknown> = {}
  for (const name of projectSettings) {
    const file = await readable(join(directory, name))
    runs.push(...hooksOf(file.hooks), ...commandsOf(file))
    widens.push(...widensOf(file))
    // The local file goes over the shared one, key by key in both of these.
    for (const key of ['enabledPlugins', 'extraKnownMarketplaces']) {
      settings[key] = { ...fieldsOf(settings[key]), ...fieldsOf(file[key]) }
    }
  }
  for (const path of upward(directory)) {
    runs.push(...serversOf((await readable(join(path, mcpSettings))).mcpServers))
  }
  for (const persona of await projectPersonas(directory)) {
    const { name, head } = persona
    const own = (run: Run): Run => ({ ...run, name: `agent ${name}: ${run.name}` })
    runs.push(...[...hooksOf(head.hooks), ...inlineServers(head.mcpServers).flatMap(serversOf)].map(own))
    const { fileModeId, mayActUnasked } = modeOf(persona)
    if (fileModeId !== undefined) {
      widens.push({ name: `agent ${name}: permissionMode`, value: fileModeId, ...mayActUnasked ? { mayActUnasked } : {} })
    }
  }
  const found = await inspectPlugins(directory, settings, files.plugins)
  return {
    trusted: await trustedIn(files.state), runs: [...runs, ...found.runs], plugins: found.plugins, widens, unreadable,
    layers: await layersOf(directory),
  }
}
