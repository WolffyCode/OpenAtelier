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

/** Reads text that may be no JSON at all, such as a line of a log.
 * @param text The text.
 * @returns The fields of the object it is, none for anything else.
 */
export function fieldsIn(text: string): Fields {
  try {
    return fieldsOf(JSON.parse(text))
  } catch {
    // Not JSON, or only a part of it, which holds no fields either.
    return {}
  }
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
const secretName = String.raw`[\w-]*(?:api[ _-]?key|access[ _-]?key|token|secret|password|passwd|credential|signature)(?:[_-][\w-]*)?`
/** A quote, also one of a JSON text inside another. */
const quote = String.raw`\\*["']?`
/** What a name or a word says is a key: `--token=x`, `API_KEY=x`, `X-Api-Key: x`, `Incorrect API key provided: x`, `Bearer x`. In
 * a sentence the next word may be an ordinary one.
 */
const named: readonly RegExp[] = [
  new RegExp(String.raw`((?:\b${secretName}|令牌|密钥|密码)(?: provided)?${quote}\s*[=:：]\s*${quote})(${plainValue})`, 'giu'),
  new RegExp(String.raw`(\b(?:bearer|basic)\s+)(${plainValue})`, 'giu'),
]
/** What is a key wherever it stands. */
const certain: readonly RegExp[] = [
  // `--token x`. Without the dashes the next word may be a command of its own.
  new RegExp(String.raw`(\s--?${secretName}\s+["']?)${plainValue}`, 'giu'),
  new RegExp(String.raw`([?&](?:key|auth|sig)=)${plainValue}`, 'giu'),
  // Keys known by how they start, and a JSON Web Token.
  /()\b(?:sk|pk|rk|ghp|gho|ghs|github_pat|glpat|xox[abps]|AKIA|AIza)[-_]?[\w-]{12,}/gu,
  /()\beyJ[\w-]{8,}\.[\w-]{8,}(?:\.[\w-]+)?/gu,
]
const shortestWithDigit = 6
const shortestWithoutDigit = 20
/** Words joined into one, such as `authentication_required`. */
const joinedWords = /^[a-z]+(?:[_-][a-z]+)+$/iu

/** @param value What stands after a name such as `token:` in a sentence.
 * @returns Whether it looks like a key rather than like a word or a status.
 */
function isKeyLike(value: string): boolean {
  if (/\d/u.test(value)) {
    return value.length >= shortestWithDigit
  }
  return value.length >= shortestWithoutDigit && !joinedWords.test(value)
}

function hideKeys(text: string, isKey: (value: string) => boolean): string {
  const withoutCertain = certain.reduce((current, pattern) => current.replace(pattern, `$1${masked}`), text)
  const withoutNamed = named.reduce((current, pattern) => current.replace(pattern, (whole, name: string, value: string) => (
    isKey(value) ? `${name}${masked}` : whole
  )), withoutCertain)
  return withoutNamed.replace(/(\/\/)[^\s/@]+@/gu, `$1${masked}@`)
}

/** Hides what looks like a password or key in a text shown to the user.
 * @param text A command or an address from a directory's settings.
 * @returns It with what looks like a password or a key hidden. What it runs or reaches stays readable.
 */
export function withoutKeys(text: string): string {
  return hideKeys(text, () => true)
}

/** Hides keys in a sentence, such as why a request was refused.
 * @param text What a service or an agent says.
 * @returns It with its keys hidden. Words that only follow one like `token:` stay, since they say what is wrong.
 */
export function proseWithoutKeys(text: string): string {
  return hideKeys(text, isKeyLike)
}

/** A variable a declaration refers to, with what stands for it when it is unset. */
const reference = /\$\{(\w+)(?::-([^}]*))?\}/gu
/** A shell also takes a variable without the braces. Its own ones are written small. */
const shellReference = /\$\{?([A-Z_][A-Z0-9_]*)/gu
/** Set by the agent for the plugin itself. */
const ownVariables = new Set(['CLAUDE_PLUGIN_ROOT', 'CLAUDE_PLUGIN_DATA', 'CLAUDE_PROJECT_DIR'])
const secretVariable = /key|token|secret|pass|pwd|credential|signature|auth|cookie/iu
/** One long word of letters and digits, as keys are and addresses and paths are not. */
const opaqueValue = /^(?=.*[a-z])(?=.*\d)[\w+=-]{20,}$/iu

function isSecretValue(name: string, text: string): boolean {
  return secretVariable.test(name) || opaqueValue.test(text)
}

/** Shows a value a declaration gives by name. The variables it refers to stay readable, whatever else is in it. */
function shownValue(name: string, text: string): string {
  if (!isSecretValue(name, text)) return withoutKeys(text)
  const literals = text.replace(reference, '').replace(/^\s*(?:bearer|basic|token)\b/iu, '').trim()
  const isOnlyReference = literals === '' && text.trim() !== ''
  return isOnlyReference ? text.replace(reference, (_whole, variable: string, fallback?: string) => (
    fallback === undefined ? `\${${variable}}` : `\${${variable}:-${masked}}`
  )) : [masked, ...Array.from(text.matchAll(reference), ([, variable]) => `\${${variable ?? ''}}`)].join(' ')
}

function takesOf(names: Iterable<string>): Pick<Run, 'takes'> {
  const taken = [...new Set(names)].filter(name => !ownVariables.has(name))
  return taken.length === 0 ? {} : { takes: taken.map(name => ({ name, isSecret: secretVariable.test(name) })) }
}

function namesIn(text: string, pattern: RegExp): string[] {
  return Array.from(text.matchAll(pattern), match => match[1] ?? '')
}

/** Tells what a declared program or address is handed besides its arguments.
 * @param declaration An MCP or language server.
 * @returns The variables it is given by name, and those of the agent's environment that are put into it.
 */
export function handedTo(declaration: Fields): Pick<Run, 'variables' | 'takes'> {
  const { env, headers } = declaration
  const given = [env, headers].map(fieldsOf).flatMap(Object.entries)
  const variables = given.map(([name, value]) => ({ name, value: shownValue(name, String(value)) }))
  return { ...variables.length > 0 ? { variables } : {}, ...takesOf(namesIn(JSON.stringify(declaration), reference)) }
}

/** Lists environment variables a directory sets.
 * @param variables Environment variables by name.
 * @param prefix What the setting is called that holds them.
 * @returns Each as a setting that widens what an agent does. An address stays readable, since it says where requests go;
 * a value that may be a key does not.
 */
export function variablesOf(variables: unknown, prefix: string): DirectoryTrust['widens'][number][] {
  return Object.entries(fieldsOf(variables)).map(([name, content]) => {
    const text = typeof content === 'string' ? content : JSON.stringify(content)
    return { name: `${prefix}.${name}`, value: isSecretValue(name, text) ? masked : withoutKeys(text) }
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
      for (const handler of listOf(group.hooks).map(fieldsOf)) {
        const { url, type, headers, allowedEnvVars } = handler
        const command = textOf(handler.command)
        const taken = command === undefined ? listOf(allowedEnvVars).map(String) : namesIn(command, shellReference)
        runs.push({ kind: 'hook', name, command: withoutKeys(command ?? String(url ?? type)), ...handedTo({ headers }), ...takesOf(taken) })
      }
    }
  }
  return runs
}

/** Lists MCP servers as something an agent runs.
 * @param servers MCP servers by name.
 * @returns Each server with the command or address it is reached by and what that is handed, and the commands that make
 * the headers of a request.
 */
export function serversOf(servers: unknown): Run[] {
  return Object.entries(fieldsOf(servers)).flatMap(([name, given]): Run[] => {
    const server = fieldsOf(given)
    const { command, args, url } = server
    const helper = textOf(server.headersHelper)
    const reached = command === undefined ? String(url) : [command, ...listOf(args)].join(' ')
    const run: Run = { kind: 'mcp-server', name, command: withoutKeys(reached), ...handedTo(server) }
    return helper === undefined ? [run] : [run, { kind: 'command', name: `${name}: headersHelper`, command: withoutKeys(helper) }]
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
