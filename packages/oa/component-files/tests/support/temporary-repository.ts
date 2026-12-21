/** A temporary folder with a real Git, and somebody who follows its states as the browser does. */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import { GitRunner } from '@deepseek-ai/dsh-workspace-changes/git'
import { vi } from 'vitest'
import { followGit, watchFolder, type WatchFolder } from '../../src/host/git-states.ts'
import type { GitFrame } from '../../src/types.ts'

/** Git goes through a repository several times in a case, on a machine that may be busy. */
export const TIMEOUT = 30_000
const QUIET_MS = 700

/** What a follower was told. */
export interface Follower {
  /** The next frame's type, once {@link known} has it. */
  readonly next: () => Promise<GitFrame['type'] | undefined>
  /** The states as the browser keeps them. */
  readonly known: ReadonlyMap<string, string>
  /** The paths of each `git status`. */
  readonly statuses: () => readonly (readonly string[])[]
}

/** A temporary folder, its Git, and what follows it. */
export class TemporaryRepository {
  readonly root = realpathSync(mkdtempSync(join(tmpdir(), 'oa-git-')))
  private readonly ctx = new Context()
  private readonly stop = new AbortController()
  private lastHeardAt = 0
  private runner: GitRunner | undefined

  /** The Git the followers ask. */
  get git(): GitRunner {
    if (this.runner === undefined) throw new Error('the repository was not started')
    return this.runner
  }

  async start(): Promise<this> {
    await this.ctx.plugin(LocalSubprocessRuntime)
    this.runner = new GitRunner(this.ctx.subprocess, await this.ctx.subprocess.resolveExecutable('git'), { timeoutMs: 20_000, outputMaxBytes: 1024 * 1024 })
    return this
  }

  async dispose(): Promise<void> {
    this.stop.abort()
    await this.ctx.fiber.dispose()
    rmSync(this.root, { recursive: true, force: true })
  }

  /** Run Git as the user would. */
  readonly run = (...args: string[]): void => {
    execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: this.root, stdio: 'ignore' })
  }

  readonly write = (path: string, text = path): void => {
    mkdirSync(join(this.root, path, '..'), { recursive: true })
    writeFileSync(join(this.root, path), text)
  }

  /** Wait until the system has told of everything made so far; it tells of what was made just before a watch began, too. */
  async untilQuiet(): Promise<void> {
    this.lastHeardAt = performance.now()
    while (performance.now() - this.lastHeardAt < QUIET_MS) await new Promise((resolve) => { setTimeout(resolve, 50) })
  }

  /**
   * Follow a directory.
   * @param directory - its absolute path.
   * @param report - hears of failures, none of which are expected without it.
   * @returns what is told of it.
   */
  follow(directory = this.root, report = (error: unknown): void => { throw error }): Follower {
    const asked = vi.spyOn(this.git, 'run')
    const heard: WatchFolder = (folder, isDeep, changed) => watchFolder(folder, isDeep, (path) => {
      this.lastHeardAt = performance.now()
      changed(path)
    })
    const frames = followGit(directory, { runner: () => Promise.resolve(this.git), watchFolder: heard, report }, this.stop.signal)
    const known = new Map<string, string>()
    const next = async (): Promise<GitFrame['type'] | undefined> => {
      const { value: frame } = await frames.next() as { readonly value: GitFrame | undefined }
      if (frame === undefined) return undefined
      if (frame.type !== 'some') known.clear()
      else for (const path of known.keys()) if (frame.paths.some(each => path === each || path.startsWith(`${each}/`))) known.delete(path)
      if (frame.type !== 'none') for (const [path, state] of frame.entries) known.set(path, state)
      return frame.type
    }
    const statuses = () => asked.mock.calls.map(([args]) => args).filter(args => args.includes('status')).map(args => args.slice(args.indexOf('--') + 1))
    return { next, known, statuses }
  }
}
