/** Reading what agents, their settings and the daemon report, whose shape is never taken for granted. */
import { readFile } from 'node:fs/promises'
import type { Choice, DirectoryTrust } from '@openatelier/agent-contracts/public'

/** The fields of a JSON object or a TOML table. */
export type Fields = Readonly<Record<string, unknown>>

/** Something an agent runs on its own. */
export type Run = DirectoryTrust['runs'][number]

/** @param value Untrusted value.
 * @returns Its fields, none when it is no object.
 */
export function fieldsOf(value: unknown): Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Fields : {}
}

/** @param value Untrusted value.
 * @returns Its items, none when it is no list.
 */
export function listOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : []
}

/** @param value Untrusted value.
 * @returns The text, or undefined when it is none or only blanks.
 */
export function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

/** @param path A settings file, which may be absent.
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

/** @param hooks Groups per event, each with a matcher and its handlers.
 * @returns Each handler, named by its event and the tools it matches.
 */
export function hooksOf(hooks: unknown): Run[] {
  const runs: Run[] = []
  for (const [event, groups] of Object.entries(fieldsOf(hooks))) {
    for (const group of listOf(groups).map(fieldsOf)) {
      const matcher = textOf(group.matcher)
      const name = matcher === undefined ? event : `${event} (${matcher})`
      for (const { command, url, type } of listOf(group.hooks).map(fieldsOf)) {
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

/** @param option Raw option of a question.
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
