/** The agents a Session can start as: the user's own and the project's. Those Claude Code itself brings are not listed. */
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { PersonaEntry } from '@openatelier/agent-contracts/public'
import { type Fields, textOf } from '@openatelier/agent-directory/parsing'
import { documentAt, markdownIn } from '@openatelier/agent-directory/plugin-package'
import { projectAgents, upward } from './settings-files.ts'

/** One agent's file. */
export interface Persona { readonly name: string; readonly description: string; readonly head: Fields }

/** @param directory Where agents are defined.
 * @returns Those Claude Code takes: it leaves out a file without a name or a description (2.1.353).
 */
async function definedIn(directory: string): Promise<Persona[]> {
  // A file that cannot be read is no agent for Claude Code either.
  const read = (path: string) => documentAt(path).catch(() => undefined)
  const documents = await Promise.all((await markdownIn(directory)).map(read))
  return documents.flatMap((document) => {
    const name = textOf(document?.head.name)
    const description = textOf(document?.head.description)
    return document && name && description ? [{ name, description, head: document.head }] : []
  })
}

/** Claude Code looks upwards as far as the repository's root (2.1.353), and not in the home directory, whose agents are the
 * user's own.
 * @param directory Directory a Session would start in.
 * @returns The directories whose agents apply to it, the nearest first.
 */
async function projectOf(directory: string): Promise<string[]> {
  const places: string[] = []
  for (const place of upward(directory)) {
    if (place === homedir()) {
      break
    }
    places.push(place)
    const isRoot = await stat(join(place, '.git')).then(() => true, () => false)
    if (isRoot) {
      break
    }
  }
  return places
}

/** @param directory Directory a Session would start in.
 * @returns The agents its project defines, those of nearer directories first. A name may come more than once.
 */
export async function projectPersonas(directory: string): Promise<Persona[]> {
  const places = await projectOf(directory)
  return (await Promise.all(places.map(place => definedIn(join(place, projectAgents))))).flat()
}

/**
 * Modes in the file of an agent with which it may do things unasked as a subagent of a Session that asks. Measured on
 * Claude Code 2.1.353: with `acceptEdits` it changes files unasked and asks for other commands, with `auto` it asks for
 * nothing and a classifier decides. With `bypassPermissions` it still asked for everything, but Claude Code's documentation
 * says otherwise and another version may follow it, so the user is warned all the same. With `plan` it asks, and with
 * `dontAsk` it is refused what would be asked for.
 */
const unaskedModes = ['acceptEdits', 'auto', 'bypassPermissions']

/** @param persona One agent.
 * @returns The mode its file asks for, and whether it may act unasked for it.
 */
export function modeOf({ head }: Persona): Pick<PersonaEntry, 'fileModeId' | 'mayActUnasked'> {
  const mode = textOf(head.permissionMode)
  if (mode === undefined) {
    return {}
  }
  return unaskedModes.includes(mode) ? { fileModeId: mode, mayActUnasked: true } : { fileModeId: mode }
}

/** A Session started as the agent goes by `--permission-mode`, which the daemon always gives, whatever the file asks for
 * (measured on 2.1.353 for every mode).
 * @param persona One agent.
 * @returns It as a choice for a Session.
 */
function entryOf(persona: Persona): PersonaEntry {
  const { name, description } = persona
  return { id: name, label: name, description, ...modeOf(persona) }
}

/** @param directory Directory a Session would start in, absent for the user's own agents only.
 * @param own Where the user's own agents are.
 * @returns What a Session can start as, by name. The nearest one counts, and the user's own last.
 */
export async function personasIn(directory: string | undefined, own: string): Promise<PersonaEntry[]> {
  const found = [...directory === undefined ? [] : await projectPersonas(directory), ...await definedIn(own)]
  const byName = new Map(found.reverse().map(persona => [persona.name, entryOf(persona)]))
  return [...byName.values()].sort((a, b) => a.label.localeCompare(b.label))
}
