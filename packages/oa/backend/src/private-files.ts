/** Tells the paseo service's own files from the user's content that it keeps. */
import { realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

/** What Paseo itself lets a client without rights over it read (paseo v0.22.4 `daemon-state-guard.ts`), and its worktrees. */
const contentFolders = ['uploads', 'paseo-attachments', 'desktop-attachments', 'plans', 'workspaces', 'worktrees']
const homePrefix = '~'

function isWithin(folder: string, path: string): boolean {
  const way = relative(folder, path)
  return way === '' || (way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way))
}

/** A link leads where it points. What is not there leads nowhere, and Paseo says so itself. */
async function realOf(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch (_nothingThere) {
    return path
  }
}

/** @returns the path as Paseo understands it (paseo v0.22.4 `path-utils.ts`): only at its beginning does `~` mean the home folder. */
function resolvedFrom(base: string, path: string): string {
  const isInHome = path === homePrefix || path.startsWith(`${homePrefix}/`)
  return isInHome ? resolve(homedir(), path.slice(homePrefix.length + 1)) : resolve(base, path)
}

/** A file named by a caller, by absolute paths. */
export interface NamedFile {
  /** The folder it was asked from, empty when none was named. Paseo refuses what is not in it. */
  readonly cwd: string
  readonly path: string
}

/**
 * Finds out which file is meant, once: what is looked at here is then what Paseo is asked for.
 * @param cwd - the folder a caller asks from. Paseo drops the blanks around it.
 * @param path - the file, from there. Blanks belong to its name.
 * @returns the file.
 */
export function namedFile(cwd: string, path: string): NamedFile {
  const folder = cwd.trim()
  const from = resolvedFrom('.', folder)
  // Paseo itself says that a folder is needed.
  return { cwd: folder === '' ? '' : from, path: resolvedFrom(from, path) }
}

/**
 * Looks at one file.
 * @param home - the folder of the paseo service.
 * @param path - the absolute path of the file.
 * @returns whether it is in that folder and none of the user's content.
 */
export async function isPrivateFile(home: string, path: string): Promise<boolean> {
  const [folder, target] = await Promise.all([realOf(home), realOf(path)])
  if (!isWithin(folder, target)) return false
  return !contentFolders.some(name => target !== join(folder, name) && isWithin(join(folder, name), target))
}
