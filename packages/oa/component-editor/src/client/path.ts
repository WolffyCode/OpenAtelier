/**
 * One spelling per file: `ctx.editor` tells whether a file is open by its path, and callers write paths their own way.
 * Only the spelling is settled here. A symbolic link stays a path of its own, as only the computer knows where it leads.
 * @module
 */

/** A drive (`C:\`) or a network share (`\\server\share`), which no `..` leads out of. */
const WINDOWS_ROOT_PATTERN = /^(?:[a-z]:|[/\\]{2}[^/\\]+[/\\]+[^/\\]+)/iu
const POSIX_ROOT = ''

/** Take out empty and `.` segments, and each `..` together with the segment before it. */
function settled(segments: readonly string[]): readonly string[] {
  const kept: string[] = []
  for (const segment of segments) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') kept.pop()
    else kept.push(segment)
  }
  return kept
}

/**
 * The one spelling of an absolute path: no repeated or trailing separators, no `.` and no `..`.
 * @param path - an absolute path, as `isAbsoluteWorkspacePath` tells one.
 * @returns the same file's path; a Windows path comes back with backslashes, and on any other computer a backslash
 *   is a character of the name.
 */
export function settledPath(path: string): string {
  if (path.startsWith('/')) return [POSIX_ROOT, ...settled(path.split('/'))].join('/') || '/'
  const root = WINDOWS_ROOT_PATTERN.exec(path)?.[0] ?? path
  const segments = settled(path.slice(root.length).split(/[/\\]/u))
  return [root.replace(/\//gu, '\\'), ...segments].join('\\')
}
