/**
 * Reading repositories of strangers with the computer's own Git, whose sign-in to private ones it uses. Nothing is checked
 * out, so no hook, filter, submodule or script of a repository takes part: a bare repository gets the trees and the few
 * files asked for, and the Host reads their bytes.
 * @module
 */
import { randomUUID } from 'node:crypto'
import { appendFile, mkdir, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { finished } from 'node:stream/promises'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { resolveGit } from '@deepseek-ai/dsh-workspace-changes/git'
import { MarketError } from './failures.ts'

/** How much and how long is fetched. */
export interface GitLimits {
  /** The most bytes one repository may take, and the most that is read from it. */
  readonly maxBytes: number
  /** How long nothing may arrive before it is given up, in ms. */
  readonly stallTimeoutMs: number
}

/** A file or link of a commit. */
export interface TreeFile {
  /** From the top of the repository, with `/`. */
  readonly path: string
  readonly kind: 'file' | 'program' | 'link'
  readonly oid: string
}

/** One commit of a repository. */
export interface Snapshot {
  readonly commit: string
  /** Every file and link; submodules are left out. */
  readonly files: readonly TreeFile[]
  /** The content of files by their ids. */
  read(oids: Iterable<string>): Promise<ReadonlyMap<string, Uint8Array>>
}

/** Who follows a fetch. */
export interface FetchOptions {
  readonly signal: AbortSignal
  /** Called with 0 to 100 as files arrive. */
  readonly onProgress?: (percent: number) => void
}

const GRACE_MS = 2000
const WATCH_MS = 300
const LARGEST_LISTING = 64 * 1024 * 1024
const KEPT_MESSAGES = 8 * 1024
const COMMIT = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/u
const KINDS: Readonly<Record<string, TreeFile['kind']>> = { 100644: 'file', 100664: 'file', 100755: 'program', 120000: 'link' }
/** Settings of the user that would run something, ask something or fetch more. */
const SETTINGS = [
  'core.hooksPath=/dev/null', 'core.fsmonitor=false', 'core.askPass=', 'gc.auto=0', 'maintenance.auto=false', 'credential.interactive=never',
  'fetch.recurseSubmodules=false', 'fetch.writeCommitGraph=false',
].flatMap(setting => ['-c', setting])
/** What a parent may have set for a Git of its own. */
const NOT_INHERITED = {
  GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined, GIT_CONFIG_PARAMETERS: undefined, SSH_ASKPASS: undefined,
}

const OF_MESSAGES: readonly (readonly [RegExp, MarketError['failure']])[] = [
  [/not found|authentication failed|could not read username|terminal prompts disabled|error: 40[134]|access denied|not our ref|couldn't find remote ref/iu, 'not-found'],
  [/could not resolve|failed to connect|couldn't connect|connection (?:refused|reset|timed out)|timed out|ssl|recv failure|empty reply|early eof|remote end hung up|error: 5\d\d|proxy/iu, 'network'],
  [/no space left/iu, 'disk-full'], [/permission denied/iu, 'permission'],
  [/not a git repository|unable to update url base|not valid: is this a git repository|bad line length|invalid.*server response/iu, 'unusable'],
]

/** @param text - an answer of Git. @returns whether it names a commit. */
export function isCommit(text: string): boolean {
  return COMMIT.test(text)
}

async function sizeOf(directory: string): Promise<number> {
  const names = await readdir(directory).catch(() => [])
  const sizes = await Promise.all(names.map(async name => (await stat(join(directory, name)).catch(() => undefined))?.size ?? 0))
  return sizes.reduce((sum, size) => sum + size, 0)
}

interface RunOptions extends FetchOptions {
  readonly cwd: string
  readonly url: string
  readonly input?: string
  /** Where what arrives is kept, for a command that fetches. */
  readonly arrivals?: string
  readonly env?: NodeJS.ProcessEnv
}

/** The repositories of one Host. */
export class Repositories {
  private git: Promise<string | null> | undefined

  /**
   * @param subprocess - runs Git.
   * @param root - a private directory for repositories while they are read.
   * @param limits - how much and how long is fetched.
   */
  constructor(private readonly subprocess: SubprocessRuntime, private readonly root: string, private readonly limits: GitLimits) {}

  /** Remove what an earlier Host left behind. */
  async clean(): Promise<void> {
    await rm(this.root, { recursive: true, force: true })
  }

  /**
   * Ask which commit a repository is at.
   * @param url - its address.
   * @param ref - a branch or tag; the main branch when undefined.
   * @param signal - ends the asking.
   * @returns the commit.
   */
  async head(url: string, ref: string | undefined, signal: AbortSignal): Promise<string> {
    await mkdir(this.root, { recursive: true, mode: 0o700 })
    // A tag that is an object of its own is followed by the commit it names.
    const answer = await this.run(['ls-remote', '--quiet', '--', url, ref ?? 'HEAD', ...ref === undefined ? [] : [`${ref}^{}`]], { cwd: this.root, url, signal })
    const lines = answer.toString('utf8').split('\n').filter(line => line !== '')
    const line = lines.find(text => text.endsWith('^{}')) ?? lines[0]
    const commit = line?.split('\t')[0] ?? ''
    if (!isCommit(commit)) throw new MarketError('not-found', `${url} has no ${ref ?? 'HEAD'}`)
    return commit
  }

  /**
   * Fetch one commit without its files and look at it.
   * @param url - the repository's address.
   * @param commit - the commit.
   * @param options - who follows it.
   * @param use - looks at it; what it asks for is fetched then.
   * @returns what `use` gave back, once nothing is left of the repository.
   */
  async open<T>(url: string, commit: string, options: FetchOptions, use: (snapshot: Snapshot) => Promise<T>): Promise<T> {
    if (!isCommit(commit)) throw new MarketError('unusable', `${commit} is no commit`)
    const cwd = join(this.root, randomUUID())
    await mkdir(cwd, { recursive: true, mode: 0o700 })
    const quietly = { cwd, url, signal: options.signal }
    const arrivals = join(cwd, 'objects/pack')
    try {
      await this.run(['init', '--quiet', '--bare', '--template='], quietly)
      // Quoted, as the address may hold what means something in this file.
      await appendFile(join(cwd, 'config'), [
        '[core]', 'repositoryformatversion = 1', '[extensions]', 'partialClone = origin',
        '[remote "origin"]', `url = "${url.replaceAll(/["\\]/gu, '\\$&')}"`, 'promisor = true', 'partialclonefilter = blob:none', '',
      ].join('\n'))
      await this.run(['fetch', '--quiet', '--depth=1', '--filter=blob:none', '--no-tags', '--no-write-fetch-head', 'origin', commit], { ...quietly, arrivals })
      const files = this.filesIn(await this.run(['ls-tree', '-r', '-z', '--full-tree', commit], quietly))
      return await use({ commit, files, read: oids => this.read(new Set(oids), { ...options, cwd, url, arrivals }) })
    } finally {
      await rm(cwd, { recursive: true, force: true })
    }
  }

  private filesIn(listing: Buffer): TreeFile[] {
    return listing.toString('utf8').split('\0').flatMap((line): TreeFile[] => {
      const [facts = '', path = ''] = line.split('\t', 2)
      const [mode = '', , oid = ''] = facts.split(' ')
      const kind = KINDS[mode]
      return kind === undefined || path === '' ? [] : [{ path, kind, oid }]
    })
  }

  private async read(oids: ReadonlySet<string>, options: RunOptions): Promise<ReadonlyMap<string, Uint8Array>> {
    const contents = new Map<string, Uint8Array>()
    if (oids.size === 0) return contents
    const input = `${[...oids].join('\n')}\n`
    // Without this Git would fetch what is missing one by one.
    const local = { ...options, input, env: { GIT_NO_LAZY_FETCH: '1' } }
    const facts = async (): Promise<string[]> => (await this.run(['cat-file', '--batch-check'], local)).toString('utf8').trimEnd().split('\n')
    const missing = (await facts()).filter(line => line.endsWith(' missing')).map(line => line.split(' ')[0] ?? '')
    if (missing.length > 0) {
      await this.run([
        '-c', 'fetch.negotiationAlgorithm=noop', 'fetch', '--progress', '--no-tags', '--no-write-fetch-head', '--filter=blob:none', '--stdin', 'origin',
      ], { ...options, input: `${missing.join('\n')}\n` })
    }
    const sizes = (await facts()).map(line => Number(line.split(' ')[2]))
    if (sizes.some(Number.isNaN)) throw new MarketError('not-found', `${options.url} does not give all of its files`)
    if (sizes.reduce((sum, size) => sum + size, 0) > this.limits.maxBytes) throw this.tooLarge(options.url)
    const batch = await this.run(['cat-file', '--batch'], local)
    let at = 0
    for (const [index, oid] of [...oids].entries()) {
      const begin = batch.indexOf('\n', at) + 1
      const end = begin + (sizes[index] ?? 0)
      contents.set(oid, batch.subarray(begin, end))
      at = end + 1
    }
    return contents
  }

  private tooLarge(url: string): MarketError {
    return new MarketError('too-large', `${url} is larger than ${String(this.limits.maxBytes)} bytes`)
  }

  private async run(args: readonly string[], { cwd, url, input, signal, arrivals, onProgress, env }: RunOptions): Promise<Buffer> {
    this.git ??= resolveGit(this.subprocess, new AbortController().signal)
    const git = await this.git
    if (git === null) throw new MarketError('no-git', 'There is no Git on this computer')
    const givenUp = new AbortController()
    const isEncrypted = url.startsWith('https:')
    const child = this.subprocess.spawn({
      // The longest match wins, so this keeps the user's own replacements from turning the address into another.
      argv: [git, ...SETTINGS, '-c', `url.${url}.insteadOf=${url}`, ...args],
      cwd, graceMs: GRACE_MS, signal: AbortSignal.any([signal, givenUp.signal]),
      stdio: { stdin: input === undefined ? 'ignore' : { data: input }, stdout: 'pipe', stderr: 'pipe' },
      env: {
        ...NOT_INHERITED, GIT_CONFIG_COUNT: '0', GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', GIT_LFS_SKIP_SMUDGE: '1', LC_ALL: 'C',
        // Also after a redirection.
        GIT_ALLOW_PROTOCOL: isEncrypted ? 'https' : 'http', ...env,
      },
    })
    const largest = arrivals === undefined && input === undefined ? LARGEST_LISTING : this.limits.maxBytes + LARGEST_LISTING
    let lastSeen = Date.now()
    let messages = ''
    const parts: Buffer[] = []
    let size = 0
    child.stdout?.on('data', (part: Buffer) => {
      lastSeen = Date.now()
      size += part.length
      if (size > largest) givenUp.abort(this.tooLarge(url))
      else parts.push(part)
    })
    child.stderr?.setEncoding('utf8').on('data', (text: string) => {
      lastSeen = Date.now()
      messages = (messages + text).slice(-KEPT_MESSAGES)
      const percent = /Receiving objects:\s+(\d+)%(?!.*Receiving objects:)/su.exec(text)?.[1]
      if (percent !== undefined) onProgress?.(Number(percent))
    })
    let arrived = 0
    const watch = setInterval(() => {
      if (Date.now() - lastSeen > this.limits.stallTimeoutMs) givenUp.abort(new MarketError('timeout', `Nothing arrived from ${url}`))
      if (arrivals === undefined) return
      void sizeOf(arrivals).then((bytes) => {
        if (bytes !== arrived) lastSeen = Date.now()
        arrived = bytes
        if (bytes > this.limits.maxBytes) givenUp.abort(this.tooLarge(url))
      })
    }, WATCH_MS)
    try {
      const { exitCode } = await child.done
      // What it wrote may still be on its way.
      const open = [child.stdout, child.stderr].flatMap(stream => (stream?.readableEnded === false ? [finished(stream)] : []))
      await Promise.allSettled(open)
      signal.throwIfAborted()
      givenUp.signal.throwIfAborted()
      if (exitCode !== 0) throw this.refusal(messages)
      return Buffer.concat(parts)
    } catch (error) {
      signal.throwIfAborted()
      givenUp.signal.throwIfAborted()
      throw error
    } finally {
      clearInterval(watch)
    }
  }

  private refusal(messages: string): MarketError {
    const failure = OF_MESSAGES.find(([pattern]) => pattern.test(messages))?.[1] ?? 'unknown'
    return new MarketError(failure, messages.trim().split('\n').slice(-3).join('\n'))
  }
}
