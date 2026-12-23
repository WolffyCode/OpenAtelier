/**
 * What the search field finds beyond the folder shown: where a typed path leads, and folders elsewhere with a name like
 * what was typed.
 * @module
 */
import type { Suggestion } from '../../types.ts'
import type { PickerEntry } from './entries.ts'
import type { HostFiles } from './host-files.ts'
import { foldName } from './names.ts'
import { readPath } from './paths.ts'

/** What was found for something typed. */
export type Found =
  | { readonly type: 'path'; readonly typed: string; readonly path: PathFound | undefined }
  /** `suggestions` is undefined while they are looked for. */
  | { readonly type: 'names'; readonly typed: string; readonly suggestions: readonly Suggestion[] | undefined }

/** Where a typed path leads. */
export interface PathFound {
  readonly target: string
  /** What is there. */
  readonly leadsTo: 'folder' | 'file' | 'nothing'
  /** The folders its last name may become. */
  readonly folders: readonly PickerEntry[]
}

const FOLDERS_OFFERED = 40

/**
 * Look where a typed path leads.
 * @param typed - what was typed.
 * @param home - the home folder.
 * @param files - the host's files.
 * @param signal - ends the look.
 * @returns what is there; nothing for a folder that cannot be listed.
 */
export async function lookAlong(typed: string, home: string, files: HostFiles, signal: AbortSignal): Promise<PathFound> {
  const { target, folder, lastName } = readPath(typed.trim(), home)
  const entries: PickerEntry[] = []
  try {
    for await (const page of files.list(folder, signal)) entries.push(...page)
  } catch (error) {
    // The way to it is not there or is closed: the picker says that nothing is there.
    void error
    return { target, leadsTo: 'nothing', folders: [] }
  }
  const wanted = foldName(lastName)
  const folders = entries.filter(({ kind, name }) => kind === 'folder' && foldName(name).startsWith(wanted)).slice(0, FOLDERS_OFFERED)
  if (lastName === '') return { target, leadsTo: 'folder', folders }
  const there = entries.find(({ name }) => foldName(name) === wanted)
  if (there === undefined || there.kind === 'broken') return { target, leadsTo: 'nothing', folders }
  return { target: there.path, leadsTo: there.kind === 'folder' ? 'folder' : 'file', folders }
}
