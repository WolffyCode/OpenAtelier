/** Reading what agents, their settings and the daemon report, whose shape is never taken for granted. */
import { readFile } from 'node:fs/promises'
import type { Choice, DirectoryTrust } from '@openatelier/agent-contracts/public'

/** The fields of a JSON object or a TOML table. */
export type Fields = Readonly<Record<string, unknown>>

/** Something an agent runs on its own. */
export type Run = DirectoryTrust['runs'][number]

/** Reads an object without trusting its shape.
 * @param value Untrusted value.
 * @returns Its fields, none when it is no object.
 */
export function fieldsOf(value: unknown): Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Fields : {}
}

/** Reads a list without trusting its shape.
 * @param value Untrusted value.
 * @returns Its items, none when it is no list.
 */
export function listOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : []
}

/** Reads a text, taking blanks for none.
 * @param value Untrusted value.
 * @returns The text, or undefined when it is none or only blanks.
 */
export function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

/** What stands for a value nobody may read off the screen. */
export const masked = '••••'

/** A value a shell takes as it is. One with a command, a variable or a path in it stays visible, since it says what runs. */
const plainValue = String.raw`(?![./~])[\w+=.:@%-][\w+/=.:@%-]*`
const secretName = String.raw`[\w-]*(?:api[_-]?key|access[_-]?key|token|secret|password|passwd|credential|signature)(?:[_-][\w-]*)?`
const secrets: readonly RegExp[] = [
  // `--token=x`, `API_KEY=x`, `?token=x`, `X-Api-Key: x`
  new RegExp(String.raw`(\b${secretName}["']?\s*[=:]\s*["']?)${plainValue}`, 'giu'),
  // `--token x`. Without the dashes the next word may be a command of its own.
  new RegExp(String.raw`(\s--?${secretName}\s+["']?)${plainValue}`, 'giu'),
  new RegExp(String.raw`([?&](?:key|auth|sig)=)${plainValue}`, 'giu'),
  new RegExp(String.raw`(\b(?:bearer|basic)\s+)${plainValue}`, 'giu'),
  // Keys known by how they start.
  /()\b(?:sk|pk|rk|ghp|gho|ghs|glpat|xox[abps]|AKIA)[-_]?[\w-]{12,}/gu,
]

/** Hides what looks like a password or key in a text shown to the user.
 * @param text A command or an address from a directory's settings.
 * @returns It with what looks like a password or a key hidden. What it runs or reaches stays readable.
 */
export function withoutKeys(text: string): string {
  const shown = secrets.reduce((current, pattern) => current.replace(pattern, `$1${masked}`), text)
  return shown.replace(/(\/\/)[^\s/@]+@/gu, `$1${masked}@`)
}

const secretVariable = /key|token|secret|pass|pwd|credential|signature|auth|cookie/iu
/** One long word of letters and digits, as keys are and addresses and paths are not. */
const opaqueValue = /^(?=.*[a-z])(?=.*\d)[\w+=-]{20,}$/iu

/** Lists environment variables a directory sets.
 * @param variables Environment variables by name.
 * @param prefix What the setting is called that holds them.
 * @returns Each as a setting that widens what an agent does. An address stays readable, since it says where requests go;
 * a value that may be a key does not.
 */
export function variablesOf(variables: unknown, prefix: string): DirectoryTrust['widens'][number][] {
  return Object.entries(fieldsOf(variables)).map(([name, content]) => {
    const text = typeof content === 'string' ? content : JSON.stringify(content)
    const isSecret = secretVariable.test(name) || opaqueValue.test(text)
    return { name: `${prefix}.${name}`, value: isSecret ? masked : withoutKeys(text) }
  })
}

/** Reads a settings file that may be absent.
 * @param path A settings file, which may be absent.
 * @param parse Reads its text, JSON unless given.
 * @returns Its fields, or undefined when there is no such file.
 * @throws When it is there and cannot be read or parsed.
 */
export async function readFields(path: string, parse: (text: string) => unknown = JSON.parse): Promise<Fields | undefined> {
  try {
    return fieldsOf(parse(await readFile(path, 'utf8')))
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : undefined
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return undefined
    }
    throw error
  }
}

/** Lists what the hooks of a settings file run.
 * @param hooks Groups per event, each with a matcher and its handlers.
 * @returns Each handler, named by its event and the tools it matches.
 */
export function hooksOf(hooks: unknown): Run[] {
  const runs: Run[] = []
  for (const [event, groups] of Object.entries(fieldsOf(hooks))) {
    for (const group of listOf(groups).map(fieldsOf)) {
      const matcher = textOf(group.matcher)
      const name = matcher === undefined ? event : `${event} (${matcher})`
      for (const { command, url, type } of listOf(group.hooks).map(fieldsOf)) {
        runs.push({ kind: 'hook', name, command: withoutKeys(String(command ?? url ?? type)) })
      }
    }
  }
  return runs
}

/** Lists MCP servers as something an agent runs.
 * @param servers MCP servers by name.
 * @returns Each server with the command or address it is reached by.
 */
export function serversOf(servers: unknown): Run[] {
  return Object.entries(fieldsOf(servers)).map(([name, server]) => {
    const { command, args, url } = fieldsOf(server)
    const reached = command === undefined ? String(url) : [command, ...listOf(args)].join(' ')
    return { kind: 'mcp-server', name, command: withoutKeys(reached) }
  })
}

/** Reads one option of a question.
 * @param option Raw option of a question.
 * @param index Its place, which identifies it.
 * @returns The choice, or undefined when it has no label.
 */
export function choiceOf(option: unknown, index: number): Choice | undefined {
  const { label, description } = fieldsOf(option)
  const text = textOf(label)
  if (text === undefined) {
    return undefined
  }
  return { id: String(index), label: text, description: typeof description === 'string' ? description : '' }
}
