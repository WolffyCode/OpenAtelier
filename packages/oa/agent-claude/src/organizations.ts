/**
 * How reclaude is started on one of the user's organizations, and which folder it keeps that one in. The folder follows
 * from the code alone inside reclaude: a `CLAUDE_CONFIG_DIR` it is given does not move it.
 * @module @openatelier/agent-claude/organizations
 */
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { askCommand, expandedPath } from '@openatelier/agent-directory-paseo'
import { type Fields, fieldsIn, fieldsOf, textOf } from '@openatelier/agent-directory/parsing'

/** It has a folder here for every organization. Their `device.json` holds a private key and is never read. */
const accounts = '~/.rec/claude/accounts'
/** Names one folder and nothing outside of it. */
const folderName = /^[\w-]+$/u
const answerMs = 15_000
/** One answer tells of every organization, and several ask at a time. */
const freshMs = 5_000

/**
 * What reclaude says of an organization. `found`: `directory` is where it keeps it, from `~/`. `unknown`: it has none of that
 * code. `revoked`: this computer may no longer use it. `outdated`: this reclaude cannot be started on one organization.
 * `unsure`: it did not say, which speaks against nothing.
 */
export type OrganizationAnswer =
  | { readonly kind: 'found'; readonly directory: string }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'revoked' }
  | { readonly kind: 'outdated' | 'unsure' }

/**
 * Write how reclaude is started on an organization; what follows goes to Claude Code as it is.
 * @param command - the command, a path or its name.
 * @param code - the organization's code.
 * @returns the command with its first arguments.
 */
export function organizationLine(command: string, code: string): readonly [string, ...string[]] {
  return [command, '--org', code, 'cli']
}

/**
 * Write how an organization is signed in to, the first time as well as again. That is reclaude's own to do: Claude Code's
 * `auth login` would sign in to an account beside it.
 * @param command - the command, a path or its name.
 * @param code - the organization's code.
 * @returns the command with its arguments.
 */
export function organizationSignIn(command: string, code: string): readonly [string, ...string[]] {
  return [command, 'login', '--org', code]
}

/** @param command The command.
 * @param words What it is asked.
 * @returns What it printed; undefined when it did not end in time or could not be started.
 */
async function printed(command: string, words: readonly string[]): Promise<string | undefined> {
  try {
    return await askCommand([command, ...words], { environment: {}, answerMs }, text)
  } catch {
    // Not there, or too slow: it said nothing, which is what is told.
    return undefined
  }
}

/** @param command The command.
 * @returns The organizations it has, or why they are not known. It only looks; nothing is changed or signed in.
 */
async function bindingsOf(command: string): Promise<readonly Fields[] | 'outdated' | 'unsure'> {
  const status = await printed(command, ['status', '--check', '--json'])
  if (status === undefined) return 'unsure'
  // A launcher may print lines of its own around it.
  const { bindings } = fieldsOf(fieldsIn(status.slice(status.indexOf('{'), status.lastIndexOf('}') + 1)).claude)
  if (Array.isArray(bindings)) return bindings.map(fieldsOf)
  const help = await printed(command, ['--help'])
  return help === undefined || help.trim() === '' || help.includes('--org') ? 'unsure' : 'outdated'
}

/** @param name A folder of an account.
 * @returns Where Claude Code's files are in it, when there is such a folder.
 */
async function configurationIn(name: string): Promise<string | undefined> {
  if (!folderName.test(name)) return undefined
  const directory = join(accounts, name, 'config')
  try {
    return (await stat(expandedPath(directory))).isDirectory() ? directory : undefined
  } catch {
    // None of that name.
    return undefined
  }
}

/** What is known of one organization. */
interface Known {
  readonly answer: OrganizationAnswer
  /** Where it is kept, also of one that may no longer be used: its conversations are still read there. */
  readonly directory: string | undefined
}

/** @param code An organization's code.
 * @param said What reclaude has.
 * @returns What that says of this one.
 */
async function answerFor(code: string, said: Awaited<ReturnType<typeof bindingsOf>>): Promise<Known> {
  if (said === 'outdated') return { answer: { kind: said }, directory: undefined }
  const own = said === 'unsure' ? [] : said.filter(({ org_id: id }) => (typeof id === 'string' || typeof id === 'number') && String(id) === code)
  if (said !== 'unsure' && own.length === 0) return { answer: { kind: 'unknown' }, directory: undefined }
  const usable = own.filter(({ revoked }) => !revoked)
  const isRevoked = own.length > 0 && usable.length === 0
  const devices = (isRevoked ? own : usable).flatMap(({ device_id: id }) => textOf(id) ?? [])
  for (const name of [`org-${code}`, ...devices]) {
    const directory = await configurationIn(name)
    if (directory !== undefined) return { answer: isRevoked ? { kind: 'revoked' } : { kind: 'found', directory }, directory }
  }
  return { answer: { kind: isRevoked ? 'revoked' : 'unsure' }, directory: undefined }
}

/**
 * What reclaude said of the organizations, shared by everything on this Host that starts it or reads its files. It is only asked
 * for something the user does: filling in a code, asking whether it works, sending a message.
 */
class Organizations {
  private readonly asked = new Map<string, { readonly at: number; readonly said: ReturnType<typeof bindingsOf> }>()
  private readonly answers = new Map<string, Known>()
  private readonly listeners = new Set<() => void>()

  /**
   * Ask reclaude about an organization.
   * @param command - the command, a path or its name.
   * @param code - the organization's code.
   * @returns what it says now.
   */
  async look(command: string, code: string): Promise<OrganizationAnswer> {
    const question = this.asked.get(command)
    const isFresh = question !== undefined && Date.now() - question.at < freshMs
    const said = isFresh ? question.said : bindingsOf(command)
    if (!isFresh) this.asked.set(command, { at: Date.now(), said })
    const { answer, directory } = await answerFor(code, await said)
    const key = JSON.stringify([command, code])
    const before = this.answers.get(key)
    const now: Known = { answer, directory: directory ?? before?.directory }
    // Nothing was learned by an answer that did not come, so the one before it still holds.
    const isNews = answer.kind !== 'unsure' || before === undefined
    if (isNews && JSON.stringify(before) !== JSON.stringify(now)) {
      this.answers.set(key, now)
      this.listeners.forEach((listener) => { listener() })
    }
    return answer
  }

  /**
   * @param command - the command, a path or its name.
   * @param code - the organization's code.
   * @returns what it said last; undefined before it said anything.
   */
  known(command: string, code: string): OrganizationAnswer | undefined {
    return this.answers.get(JSON.stringify([command, code]))?.answer
  }

  /**
   * @param command - the command, a path or its name.
   * @param code - the organization's code.
   * @returns the folder it was last found in, from `~/`, also when it may no longer be used; undefined before that.
   */
  directoryOf(command: string, code: string): string | undefined {
    return this.answers.get(JSON.stringify([command, code]))?.directory
  }

  /**
   * @param listener - called when something else is known of an organization than before.
   * @returns stops the calls.
   */
  follow(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
}

/** What reclaude said of the organizations. */
export const organizations = new Organizations()
