/**
 * The Git states of what is in a directory, told anew as they change. Git goes through the whole directory only at first
 * and when the repository itself changed, as by a commit; a change of files has it look at those alone.
 * @module
 */
import { watch } from 'node:fs'
import { realpath } from 'node:fs/promises'
import type { GitRunner } from '@deepseek-ai/dsh-workspace-changes/git'
import type { GitEntry, GitFrame, GitState } from '../types.ts'
import { readStatus, STATUS_ARGUMENTS } from './git-output.ts'
import { absentWhenMissing } from './places.ts'

/**
 * Hears of changes. @param changed - called with the path below the directory; without one when the system does not say.
 * @returns the way to stop.
 */
export type WatchFolder = (directory: string, isDeep: boolean, changed: (path?: string) => void) => () => void

/** What following needs of the computer. */
export interface GitPorts {
  /** Runs Git; null where there is none. */
  readonly runner: () => Promise<GitRunner | null>
  readonly watchFolder: WatchFolder
  /** Tells the Host's log. */
  readonly report: (error: unknown) => void
}

/** Whether the system tells of every change below a directory through one watch. Elsewhere it takes one for each folder. */
const HAS_DEEP_WATCH = process.platform === 'darwin' || process.platform === 'win32'

/** More entries than this are not told. */
const ENTRIES_AT_MOST = 10_000
/** More changed paths than this are as well looked at with all the others. */
const PATHS_AT_MOST = 200
/** Changes come in bursts, and one look does for all of them. */
const GATHER_MS = 150
/** Git rests at least this long, and several times as long as it took, so that a file written all the time never keeps it busy. */
const REST_MS = 1000
const REST_FACTOR = 4
/** The system can lose changes, and says nothing of it; so everything is looked at again now and then. */
const AGAIN_AFTER_MS = 30_000
const AGAIN_FACTOR = 200
/** The longest a timer takes; without Git there is nothing to wait for but the end. */
const NEVER_MS = 2 ** 31 - 1
const GIT_FOLDER = '.git'
const IGNORE_FILE = '.gitignore'
const LOCK = '.lock'

/**
 * Watch a directory through the system.
 * @param directory - its real path.
 * @param isDeep - whether what is in its folders counts too.
 * @param changed - called after each change.
 * @returns the way to stop.
 */
export const watchFolder: WatchFolder = (directory, isDeep, changed) => {
  const watcher = watch(directory, { persistent: false, recursive: isDeep }, (_event, name) => {
    changed(name === null ? undefined : name.replaceAll('\\', '/'))
  })
  // The directory is gone; what follows it finds that out by itself.
  watcher.on('error', () => { changed() })
  return () => { watcher.close() }
}

/** Where a directory is in its repository. */
interface Repository {
  readonly directory: string
  /** The folder Git keeps the repository in. */
  readonly gitFolder: string
  /** The way from the repository's top to the directory, empty or ending with `/`. */
  readonly prefix: string
}

/** What changed since the last look. */
class Changes {
  private isAll = false
  private readonly paths = new Set<string>()
  private wake: (() => void) | undefined

  /** Note a change. @param path - below the directory; everything without it. */
  add(path?: string): void {
    if (path !== undefined) this.paths.add(path)
    if (path === undefined || this.paths.size > PATHS_AT_MOST) this.isAll = true
    this.wake?.()
  }

  /** @returns what changed, which is forgotten then: paths, or everything. */
  take(): readonly string[] | 'all' {
    const taken = this.isAll ? 'all' : [...this.paths]
    this.isAll = false
    this.paths.clear()
    return taken
  }

  /** Wait for a change. @param ms - for no longer than this. @param signal - ends the wait. @returns whether there was one. */
  async wait(ms: number, signal: AbortSignal): Promise<boolean> {
    if (!this.isAll && this.paths.size === 0 && !signal.aborted) {
      const waiting = Promise.withResolvers<undefined>()
      const end = (): void => { waiting.resolve(undefined) }
      this.wake = end
      const timer = setTimeout(end, ms)
      signal.addEventListener('abort', end, { once: true })
      await waiting.promise
      clearTimeout(timer)
      signal.removeEventListener('abort', end)
      this.wake = undefined
    }
    return this.isAll || this.paths.size > 0
  }
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve()
      return
    }
    const end = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', end)
      resolve()
    }
    const timer = setTimeout(end, ms)
    signal.addEventListener('abort', end)
  })
}

/** Asked anew after each wait, during which it may have ended. */
function hasEnded(signal: AbortSignal): boolean {
  return signal.aborted
}

/** The folders a path is in, from the nearest, and the followed directory itself last. */
function* foldersAbove(path: string): Generator<string> {
  for (let slash = path.lastIndexOf('/'); slash > 0; slash = path.lastIndexOf('/', slash - 1)) yield path.slice(0, slash)
  if (path !== '') yield ''
}

/** The states of one directory. */
class DirectoryStates {
  private readonly known = new Map<string, GitState>()

  /** Whether a change of a path means nothing, as it is ignored, or in a folder that is. */
  isIgnored(path: string): boolean {
    if (this.known.get(path) === 'ignored') return true
    for (const folder of foldersAbove(path)) if (this.known.get(folder) === 'ignored') return true
    return false
  }

  /** The path to ask Git about for a changed one: the folder Git tells of in its place, if there is one. */
  askedFor(path: string): string {
    for (const folder of foldersAbove(path)) if (this.known.has(folder)) return folder
    return path
  }

  /** Take what Git said of everything. @returns whether anything is another than before. */
  replaceAll(entries: readonly GitEntry[]): boolean {
    const isSame = entries.length === this.known.size && entries.every(([path, state]) => this.known.get(path) === state)
    if (isSame) return false
    this.known.clear()
    for (const [path, state] of entries) this.known.set(path, state)
    return true
  }

  /** Take what Git said of some paths and all below them. @returns the entries as they are to be told; undefined when nothing changed. */
  replaceSome(paths: readonly string[], entries: readonly GitEntry[]): readonly GitEntry[] | undefined {
    const before = [...this.known].filter(([path]) => paths.some(asked => path === asked || path.startsWith(`${asked}/`)))
    const renamed = new Set(before.filter(([, state]) => state === 'renamed').map(([path]) => path))
    // Asked about its new path alone, Git takes a renamed item for a new one.
    const now = entries.map(([path, state]): GitEntry => state === 'added' && renamed.has(path) ? [path, 'renamed'] : [path, state])
    const isSame = now.length === before.length && now.every(([path, state]) => this.known.get(path) === state)
    if (isSame) return undefined
    for (const [path] of before) this.known.delete(path)
    for (const [path, state] of now) this.known.set(path, state)
    return now
  }
}

/** Follows one directory of a repository until the repository is gone. */
class Following {
  private readonly states = new DirectoryStates()
  private readonly changes = new Changes()

  constructor(
    private readonly git: GitRunner, private readonly repository: Repository, private readonly ports: GitPorts,
    private readonly signal: AbortSignal,
  ) {}

  async* frames(): AsyncGenerator<GitFrame> {
    const { directory, gitFolder } = this.repository
    const stops = [
      this.ports.watchFolder(gitFolder, false, (path) => { if (path?.endsWith(LOCK) !== true) this.changes.add() }),
      this.ports.watchFolder(directory, HAS_DEEP_WATCH, (path) => { this.hear(path) }),
    ]
    try {
      let isFirst = true
      let asked: readonly string[] | 'all' = 'all'
      for (;;) {
        const startedAt = performance.now()
        const frame = asked === 'all' ? await this.lookAtAll(isFirst) : await this.lookAt(asked)
        if (this.signal.aborted || frame === 'gone') return
        if (frame !== undefined) yield frame
        isFirst = false
        const took = performance.now() - startedAt
        await pause(Math.max(REST_MS, took * REST_FACTOR), this.signal)
        const hasChanged = await this.changes.wait(Math.max(AGAIN_AFTER_MS, took * AGAIN_FACTOR), this.signal)
        if (hasChanged) await pause(GATHER_MS, this.signal)
        if (hasEnded(this.signal)) return
        asked = hasChanged ? this.changes.take() : 'all'
      }
    } finally {
      for (const stop of stops) stop()
    }
  }

  private hear(path: string | undefined): void {
    // What the repository keeps for itself is watched apart.
    if (path?.startsWith(`${GIT_FOLDER}/`) === true) return
    const isAboutAll = path === undefined || path === GIT_FOLDER || path === IGNORE_FILE || path.endsWith(`/${IGNORE_FILE}`)
    if (isAboutAll) this.changes.add()
    else if (!this.states.isIgnored(path)) this.changes.add(path)
  }

  private async lookAtAll(isFirst: boolean): Promise<GitFrame | 'gone' | undefined> {
    const status = await this.status(['.'])
    if (status === undefined) return 'gone'
    const entries = status.entries.slice(0, ENTRIES_AT_MOST)
    const isCut = status.isCut || status.entries.length > ENTRIES_AT_MOST
    return this.states.replaceAll(entries) || isFirst ? { type: 'all', entries, isCut } : undefined
  }

  private async lookAt(changed: readonly string[]): Promise<GitFrame | 'gone' | undefined> {
    const paths = [...new Set(changed.map(path => this.states.askedFor(path)))]
    // The followed directory itself has a state, as a new or an ignored one.
    if (paths.includes('')) return this.lookAtAll(false)
    const status = await this.status(paths)
    if (status === undefined) return 'gone'
    const entries = this.states.replaceSome(paths, status.entries)
    return entries === undefined ? undefined : { type: 'some', paths, entries }
  }

  private async status(paths: readonly string[]): Promise<{ readonly entries: readonly GitEntry[]; readonly isCut: boolean } | undefined> {
    const { directory: cwd, prefix } = this.repository
    try {
      // Names are names, not patterns.
      const ran = await this.git.run(['--literal-pathspecs', ...STATUS_ARGUMENTS, ...paths], { cwd, signal: this.signal })
      if (ran.exitCode !== 0) return undefined
      return { entries: readStatus(ran.stdout, prefix), isCut: ran.truncated }
    } catch (error) {
      if (!this.signal.aborted) this.ports.report(error)
      return undefined
    }
  }
}

async function repositoryOf(git: GitRunner, directory: string, signal: AbortSignal): Promise<Repository | undefined> {
  const { exitCode, stdout } = await git.run(['rev-parse', '--absolute-git-dir', '--show-prefix'], { cwd: directory, signal })
  const [gitFolder = '', prefix = ''] = stdout.split('\n')
  return exitCode === 0 && gitFolder !== '' ? { directory, gitFolder, prefix } : undefined
}

/** Wait until a directory may have become a repository. */
async function repositoryMayBeThere(directory: string, ports: GitPorts, signal: AbortSignal): Promise<void> {
  const changes = new Changes()
  const stop = ports.watchFolder(directory, false, (path) => { if (path === undefined || path === GIT_FOLDER) changes.add() })
  try {
    while (!await changes.wait(AGAIN_AFTER_MS, signal)) if (signal.aborted) return
    // A repository is made in several steps.
    await pause(GATHER_MS, signal)
  } finally {
    stop()
  }
}

/**
 * Follow the Git states of what is in a directory.
 * @param path - the directory's absolute path.
 * @param ports - Git, and what tells of changes.
 * @param signal - ends it.
 * @returns all of them first, then what changed.
 */
export async function* followGit(path: string, ports: GitPorts, signal: AbortSignal): AsyncGenerator<GitFrame> {
  const git = await ports.runner()
  while (!signal.aborted) {
    // The system tells of changes by real paths.
    const directory = await realpath(path).catch(absentWhenMissing)
    if (git === null || directory === undefined) {
      yield { type: 'none' }
      await pause(git === null ? NEVER_MS : AGAIN_AFTER_MS, signal)
      continue
    }
    const repository = await repositoryOf(git, directory, signal).catch((error: unknown) => {
      if (!signal.aborted) ports.report(error)
      return undefined
    })
    if (repository === undefined) {
      yield { type: 'none' }
      await repositoryMayBeThere(directory, ports, signal)
    } else {
      yield* new Following(git, repository, ports, signal).frames()
      // It is gone, or Git cannot read it now; asking at once would only fail again.
      await pause(REST_MS, signal)
    }
  }
}
