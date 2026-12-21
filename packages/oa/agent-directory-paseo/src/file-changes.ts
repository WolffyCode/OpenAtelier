/** Several files changed by one call: the daemon joins their diffs and names only the first file. */
import type { FileChange } from '@openatelier/agent-contracts/public'

const fileHeader = /^diff --git /mu
const nothing = '/dev/null'

/** @param diff One file's diff.
 * @param marker What starts the line that names the file.
 * @returns The path on that line without git's one-letter prefix, or undefined when no line names one.
 */
function pathAfter(diff: string, marker: string): string | undefined {
  const line = diff.split('\n').find(candidate => candidate.startsWith(marker))
  const path = line?.slice(marker.length).split('\t')[0]
  return path === undefined || path === '' || path === nothing ? undefined : path.replace(/^[ab]\//u, '')
}

/** @param diff One file's diff.
 * @returns The path in its header, when both halves of it name the same file. Paths may hold spaces, so nothing else can
 * be told from the header.
 */
function headerPath(diff: string): string | undefined {
  const [header = ''] = diff.split('\n')
  const halves = header.replace(fileHeader, '')
  const middle = (halves.length - 1) / 2
  const [before, after] = [halves.slice(0, middle), halves.slice(middle + 1)]
  const isSame = before.startsWith('a/') && after.startsWith('b/') && before.slice(2) === after.slice(2)
  return isSame && before.length > 2 ? before.slice(2) : undefined
}

/** @param diff One file's diff.
 * @returns The change, or undefined when the diff does not say of which file.
 */
function changeOf(diff: string): FileChange | undefined {
  const [head = ''] = diff.split(/^@@/mu)
  const before = pathAfter(head, '--- ') ?? pathAfter(head, 'rename from ')
  const after = pathAfter(head, '+++ ') ?? pathAfter(head, 'rename to ')
  const path = before ?? after ?? headerPath(diff)
  if (path === undefined) {
    return undefined
  }
  const isMoved = before !== undefined && after !== undefined && before !== after
  return { path, ...(isMoved ? { movedTo: after } : {}), diff }
}

/** @param path The file the daemon names.
 * @param diff The diff it gives, of one file or of several.
 * @returns A change for each file, or undefined when the files cannot be told apart.
 */
export function changesIn(path: string, diff: string): FileChange[] | undefined {
  const [preamble = '', ...parts] = diff.split(/^(?=diff --git )/mu)
  const sections = fileHeader.test(preamble) ? [preamble, ...parts] : parts
  if (sections.length < 2) {
    return [{ path, diff }]
  }
  const isAllSections = sections.length > parts.length || preamble.trim() === ''
  const changes = sections.map(section => changeOf(section.trimEnd()))
  const known = changes.filter(change => change !== undefined)
  return isAllSections && known.length === changes.length ? known : undefined
}
