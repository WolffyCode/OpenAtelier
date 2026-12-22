/** Settings files Claude Code would skip without a word when a program drives it. */
import { join } from 'node:path'
import type { AgentEntry } from '@openatelier/agent-contracts/public'
import { type Fields, fieldsOf, readFields } from '@openatelier/agent-directory/parsing'
import type { ClaudeFiles } from './directory-report.ts'
import { mcpSettings, projectSettings } from './settings-files.ts'

type Problem = NonNullable<AgentEntry['settingsProblems']>[number]

function isFields(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isTexts(value: unknown): boolean {
  return Array.isArray(value) && value.every(item => typeof item === 'string')
}

/** The parts whose wrong shape makes Claude Code skip a file, as far as they matter here. */
const shapes: Readonly<Record<string, (value: unknown) => boolean>> = {
  env: isFields, hooks: isFields, permissions: isFields, enabledPlugins: isFields, extraKnownMarketplaces: isFields, mcpServers: isFields,
}
const ruleLists = ['allow', 'ask', 'deny', 'additionalDirectories']

/** @param settings A file's fields.
 * @returns The first part of the wrong shape, or undefined when they are all right.
 */
function misshapen(settings: Fields): string | undefined {
  const part = Object.keys(shapes).find(key => settings[key] !== undefined && shapes[key]?.(settings[key]) === false)
  const permissions = fieldsOf(settings.permissions)
  const list = ruleLists.find(key => permissions[key] !== undefined && !isTexts(permissions[key]))
  return part ?? (list === undefined ? undefined : `permissions.${list}`)
}

/** @param path A settings file.
 * @returns What is wrong with it, or undefined when it applies or is not there.
 */
async function problemOf(path: string): Promise<Problem | undefined> {
  try {
    const wrong = misshapen(await readFields(path) ?? {})
    return wrong === undefined ? undefined : { path, message: `${wrong} has the wrong shape` }
  } catch (error) {
    return { path, message: error instanceof Error ? error.message : String(error) }
  }
}

/** @param directory Directory of the Session, absent for the user's own settings only.
 * @param places Claude Code's own files, for each configuration directory it is started with.
 * @returns The settings files that do not apply, and why.
 */
export async function settingsProblems(directory: string | undefined, places: readonly ClaudeFiles[]): Promise<Problem[]> {
  const project = directory === undefined ? [] : [...projectSettings, mcpSettings].map(name => join(directory, name))
  const paths = [...places.map(({ settings }) => settings), ...project]
  const problems = await Promise.all(paths.map(problemOf))
  return problems.filter(problem => problem !== undefined)
}
