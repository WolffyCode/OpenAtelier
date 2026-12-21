/**
 * What `git status --porcelain=v2 -z` prints, as the states of the items below one directory.
 * @module
 */
import type { GitEntry, GitState } from '../types.ts'

/** The arguments that print it, before the paths it is asked about. */
export const STATUS_ARGUMENTS: readonly string[] = [
  // A repository's own file monitor is a program of its choosing.
  '-c', 'core.fsmonitor=false',
  'status', '--porcelain=v2', '-z', '--ignored=matching', '--untracked-files=normal', '--ignore-submodules=dirty', '--',
]

/** Which field of a record its path begins with, as paths may have spaces. */
const PATH_FIELD: Readonly<Record<string, number>> = { '1': 8, '2': 9, 'u': 10, '?': 1, '!': 1 }

function afterFields(record: string, fields: number): string {
  let at = 0
  for (let field = 0; field < fields; field += 1) at = record.indexOf(' ', at) + 1
  return record.slice(at)
}

/** Of an item that was there before: `XY`, what is staged and what is not. */
function changedState([staged = '.', unstaged = '.']: string): GitState {
  if (unstaged === 'D' || (staged === 'D' && unstaged === '.')) return 'deleted'
  return staged === 'A' ? 'added' : 'modified'
}

function stateOf(record: string): GitState | undefined {
  switch (record[0]) {
    case '1': return changedState(record.slice(2, 4))
    case '2': return record[2] === 'C' ? 'added' : 'renamed'
    case 'u': return 'conflict'
    case '?': return 'untracked'
    case '!': return 'ignored'
    default: return undefined
  }
}

/** A path of the repository as one below the directory; empty for the directory itself, and for a folder it is in. */
function below(prefix: string, path: string): string {
  const own = path.endsWith('/') ? path.slice(0, -1) : path
  return own.startsWith(prefix) ? own.slice(prefix.length) : ''
}

/**
 * Read what was printed.
 * @param printed - the whole output, or its end when the beginning was lost.
 * @param prefix - the way from the repository's top to the directory, empty or ending with `/`.
 * @returns the entries, in their order.
 */
export function readStatus(printed: string, prefix: string): readonly GitEntry[] {
  const entries: GitEntry[] = []
  const records = printed.split('\0')
  for (let at = 0; at < records.length; at += 1) {
    const record = records[at] ?? ''
    const state = stateOf(record)
    if (state === undefined) continue
    // A renamed item is followed by its old path.
    if (record.startsWith('2')) at += 1
    entries.push([below(prefix, afterFields(record, PATH_FIELD[record[0] ?? ''] ?? 1)), state])
  }
  return entries
}
