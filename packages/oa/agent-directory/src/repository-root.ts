/** Which directory what is set for a directory is kept under. */
import { readFile, realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'

const GIT = '.git'
const WORKTREES = 'worktrees'
/** What the `.git` file of a further working tree or a submodule says. */
const GIT_FILE = /^gitdir: (.+)$/mu

/** @returns The main working tree of the one at a path; undefined when no repository begins there. */
async function mainTreeAt(path: string): Promise<string | undefined> {
  const git = join(path, GIT)
  const found = await stat(git).catch(() => undefined)
  if (found === undefined) return undefined
  if (found.isDirectory()) return path
  const target = GIT_FILE.exec(await readFile(git, 'utf8').catch(() => ''))?.[1]
  // `<main>/.git/worktrees/<name>`; a submodule is kept under `modules` and is a repository of its own.
  const entry = target === undefined ? undefined : resolve(path, target)
  if (entry === undefined || basename(dirname(entry)) !== WORKTREES) return path
  const common = dirname(dirname(entry))
  return basename(common) === GIT ? dirname(common) : path
}

/**
 * Find the directory that stands for a directory the user chose: all working trees of a repository share one.
 * @param directory Absolute directory.
 * @returns Its real path, or that of the main working tree when one begins there; undefined when there is none.
 */
export async function rootOf(directory: string): Promise<string | undefined> {
  if (!isAbsolute(directory)) return undefined
  const path = await realpath(directory).catch(() => undefined)
  if (path === undefined || !(await stat(path)).isDirectory()) return undefined
  return await mainTreeAt(path) ?? path
}

/**
 * Find the directory a conversation belongs to: the nearest one above it that is kept already, else its repository.
 * @param directory Where the conversation is.
 * @param kept The directories there are.
 * @returns The directory; undefined when it is gone.
 */
export async function placeOf(directory: string, kept: readonly string[]): Promise<string | undefined> {
  if (!isAbsolute(directory)) return undefined
  const path = await realpath(directory).catch(() => undefined)
  if (path === undefined) return undefined
  for (let place = path; ; place = dirname(place)) {
    const main = await mainTreeAt(place)
    if (kept.includes(place)) return place
    if (main !== undefined) return main
    if (place === dirname(place)) return path
  }
}
