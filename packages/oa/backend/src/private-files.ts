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

/**
 * Looks at one file.
 * @param home - the folder of the paseo service.
 * @param cwd - the folder a caller asks from; it may begin with `~`.
 * @param path - the file, from there.
 * @returns whether it is in that folder and none of the user's content.
 */
export async function isPrivateFile(home: string, cwd: string, path: string): Promise<boolean> {
  const from = cwd === homePrefix || cwd.startsWith(`${homePrefix}/`) ? join(homedir(), cwd.slice(homePrefix.length)) : cwd
  const [folder, target] = await Promise.all([realOf(home), realOf(resolve(from, path))])
  if (!isWithin(folder, target)) return false
  return !contentFolders.some(name => target !== join(folder, name) && isWithin(join(folder, name), target))
}
