/**
 * Workspace file service: read-only file previews, workspace directory
 * listings, workspace-wide name and path search, and the
 * filesystem-observation change feed, exposed as `workspaceFiles`.
 * The plugin also mounts `desktopFiles`, which hands verified Host paths to
 * native desktop applications; `workspaceFiles` itself exposes no mutations.
 *
 * File reads follow the composed filesystem's read access, including paths
 * outside the workspace. The selected Session's workspace root supplies the
 * base for relative paths, with the header directory and then the sandbox
 * policy root as fallbacks, not a read-containment restriction. Directory
 * listings and directory watches are rooted at the workspace: the directory
 * resolves inside the root, or the path the filesystem backend resolved descends
 * from the root by child names, which admits a link in the workspace that
 * resolves outside it. Searches stay
 * inside the root and report workspace-relative paths. File-kind checks and
 * configured read caps apply to every preview.
 *
 * A page is cut from `streamText`, which decodes and rejects non-UTF-8 as it
 * goes, so the file is read only up to the first character past the page and
 * never held whole in memory; the NUL scan runs on the page itself.
 */

import { homedir } from 'node:os'
import { isAbsolute, posix, win32 } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-fs'
import type { FsInfo, FsPathInfo, FsTarget } from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type {} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-session-projection'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { directoryOfPlace, expandHomeDirectory } from '@deepseek-ai/dsh-session/directory-place'
import { Remote, RemoteError, TypertRemoteService, type TypertLookup } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-working-directory'
import { WorkspaceChangeFeed } from './changes.ts'
import { listInPages } from './listing.ts'
import { DesktopFiles } from './desktop-files.ts'
import { workspaceDescent } from './descent.ts'
import { KeptListings, type HeldListing } from './kept-listings.ts'
import { searchListed } from './search.ts'
import { listFiles, type SearchLimits } from './search-listing.ts'
import type {
  WorkspaceByteRange,
  WorkspaceByteReadOptions,
  WorkspaceDirectoryOrder,
  WorkspaceDirectoryPage,
  WorkspaceFileBytes,
  WorkspaceFileFilters,
  WorkspaceFileListingFrame,
  WorkspaceFileRange,
  WorkspaceFileSearchFrame,
  WorkspaceFileSearchRequest,
  WorkspaceFileStat,
  WorkspaceFileText,
  WorkspaceFileWatchFrame,
} from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Host owner of the `workspaceFiles` Remote namespace. */
    workspaceFiles: WorkspaceFiles
  }
}

/** File resolution context of one Session, or of one directory that belongs to no Session. */
export interface WorkspaceFileScope {
  /** Session identity received on the wire, or the key `directoryPlace` makes for a directory. */
  readonly sessionId: SessionId
  /**
   * Session workspace root: for a live Session the root the sandbox policy
   * bounds it by; for a stored one its directory in the projection cache, else
   * its header directory, else the deployment fallback. For a directory's key,
   * that directory.
   */
  readonly workspaceRoot: string
}

/**
 * Resolve the workspace root a Session's file views and directory listings
 * use, without loading its event body or activating an Agent.
 * @param ctx - Host context carrying the Session store and the sandbox policy, and optionally persistence
 *   and the projection cache.
 * @param sessionId - Session identity received on the wire.
 * @param signal - cancellation for the persistence read of a stored Session.
 * @returns the scope, or undefined when no live or stored Session has that identity.
 */
async function workspaceFileScopeOf(
  ctx: Context, sessionId: SessionId, signal?: AbortSignal,
): Promise<WorkspaceFileScope | undefined> {
  const live = ctx.get('sessions')?.get(sessionId)
  if (live !== undefined) return { sessionId, workspaceRoot: ctx.sandboxPolicy.resolve({ session: live }).workspaceRoot }
  const stored = await ctx.get('sessionPersistence')?.stat(sessionId, signal === undefined ? undefined : { signal })
  if (stored === undefined) return undefined
  const cached = ctx.get('sessionProjections')?.getProjectionsFromCache(stored.header, ['workingDirectory'])?.values.workingDirectory
  return { sessionId, workspaceRoot: cached ?? stored.header.cwd ?? ctx.sandboxPolicy.workspaceRoot }
}

/**
 * Resolve what a Remote call names as the owner of its files: a Session, or a directory that belongs to none. Only the
 * Remote lookup takes a directory; {@link WorkspaceFiles.scopeOf} answers other Host services for Sessions alone.
 * @param ctx - Host context, as for {@link workspaceFileScopeOf}.
 * @param owner - Session identity, or the key `directoryPlace` makes for a directory.
 * @returns the scope; undefined for an unknown Session and for a directory that is not absolute.
 */
async function remoteFileScopeOf(ctx: Context, owner: SessionId): Promise<WorkspaceFileScope | undefined> {
  const directory = directoryOfPlace(owner)
  if (directory === undefined) return workspaceFileScopeOf(ctx, owner)
  const workspaceRoot = expandHomeDirectory(directory, homedir())
  return isAbsolute(workspaceRoot) ? { sessionId: owner, workspaceRoot } : undefined
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface TypertLookupMap {
    /**
     * Resolve a Session id to its workspace root without loading its event body or activating an Agent, or a
     * directory's key to that directory.
     */
    workspaceFileScope: TypertLookup<WorkspaceFileScope, SessionId>
  }
}

/** Desktop-opener override and deployment caps on one page, one listing, or one search. */
export interface Config {
  /** Override platform desktop-opener detection for `desktopFiles`. */
  readonly nativeOpen?: boolean
  /**
   * Inclusive byte cap on one page's text and on one byte window.
   *
   * A page above this fails; it is not shortened, because a silently cut page
   * reads as the whole page. A byte window asking for more is refused the same
   * way. The file itself has no size cap: a caller pages through it.
   */
  readonly maxBytes: number
  /** Inclusive byte cap on a complete-file read; larger files are refused, never truncated. */
  readonly maxFileBytes: number
  /** Default and largest page size in lines; a request asking for more is refused. */
  readonly maxLines: number
  /** Budgets on search matches, listed files, and how long and how often files are listed. */
  readonly search: SearchLimits
}

/** One page cut from a decoded text stream. */
interface Page {
  readonly text: string
  /** Lines in `text`; `0` for a page past the last line. */
  readonly lines: number
  readonly eof: boolean
}

/** The byte text never carries: its presence marks a page as binary. */
const NUL = String.fromCharCode(0)

/** Refuse anything the wire schema admits as a number but a window cannot use: only safe integers index a file. */
function integerAtLeast(value: number, min: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < min) {
    throw new RemoteError('gateway/bad-request', `${name} must be a safe integer of at least ${min}`, {})
  }
  return value
}

/**
 * Cut lines `offset` through `offset + limit - 1` from decoded chunks, stopping
 * at the first character past the page so the rest of the file is never read.
 * Lines before the page are counted, not kept, and the page is refused the
 * moment its bytes exceed `maxBytes`, so one giant line cannot grow memory past
 * the cap either.
 */
async function cutPage(
  chunks: AsyncIterable<string>,
  offset: number,
  limit: number,
  maxBytes: number,
  path: string,
): Promise<Page> {
  const last = offset + limit - 1
  const lines: string[] = []
  let current = ''
  let bytes = 0
  let lineNumber = 1
  const admit = (size: number): void => {
    bytes += size
    if (bytes > maxBytes) {
      throw new RemoteError(
        'workspace-file/too-large',
        `lines ${offset}-${last} of "${path}" exceed the ${maxBytes} byte cap`,
        { path, limit: maxBytes },
      )
    }
  }
  const complete = (): void => {
    if (lines.length > 0) admit(1)
    lines.push(current)
    current = ''
  }
  for await (const chunk of chunks) {
    let position = 0
    while (position < chunk.length) {
      if (lineNumber > last) return { text: lines.join('\n'), lines: lines.length, eof: false }
      const newline = chunk.indexOf('\n', position)
      const segment = newline === -1 ? chunk.slice(position) : chunk.slice(position, newline)
      if (lineNumber >= offset) {
        admit(Buffer.byteLength(segment, 'utf8'))
        current += segment
      }
      if (newline === -1) break
      if (lineNumber >= offset) complete()
      lineNumber += 1
      position = newline + 1
    }
  }
  // Only an in-page line can be pending here: earlier lines were never kept,
  // and a character past the page returned above.
  if (current.length > 0) complete()
  return { text: lines.join('\n'), lines: lines.length, eof: true }
}

/**
 * Workspace path of `target` relative to `root`, derived from the two canonical
 * `file:` URIs so the answer is `/`-joined on every platform. Empty for the root.
 */
function workspacePathOf(rootUrl: string, targetUrl: string): string {
  const root = new URL(rootUrl).pathname.replace(/\/+$/, '')
  const target = new URL(targetUrl).pathname
  if (target === root) return ''
  return target.slice(root.length + 1).split('/').map(decodeURIComponent).join('/')
}

/** Host Remote file reads and workspace directory observations over the composed filesystem. */
export class WorkspaceFiles extends TypertRemoteService {
  static inject = ['fs', 'sandboxPolicy', 'sessions', 'typert']

  static Config: z<Config> = z.object({
    nativeOpen: z.boolean(),
    maxBytes: z.number().step(1).min(1).default(2 * 1024 * 1024),
    maxFileBytes: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER - 1).default(32 * 1024 * 1024),
    maxLines: z.number().step(1).min(1).default(5000),
    search: z.object({
      maxResults: z.number().step(1).min(1).default(50_000),
      maxEntries: z.number().step(1).min(1).default(1_000_000),
      graceMs: z.number().step(1).min(1).max(2147483647).default(3000),
      timeoutMs: z.number().step(1).min(1).max(2147483647).default(120_000),
      stderrMaxBytes: z.number().step(1).min(1).default(65536),
      keptMs: z.number().step(1).min(0).max(2147483647).default(30_000),
      relistGapMs: z.number().step(1).min(0).max(2147483647).default(5000),
      recheckMs: z.number().step(1).min(1).max(2147483647).default(60_000),
    }),
  })

  private readonly feed: WorkspaceChangeFeed
  private readonly listings: KeptListings

  /**
   * @param ctx - Host context carrying the filesystem and the sandbox policy.
   * @param config - deployment caps on one page, one listing, or one search, and the desktop-opener override.
   */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'workspaceFiles')
    ctx.plugin(DesktopFiles, config)
    this.feed = new WorkspaceChangeFeed(ctx)
    this.listings = new KeptListings({
      list: (filters, files, signal) => listFiles(this.subprocess(), { ...filters, ...config.search }, files, signal),
      watch: async (cwd, changed, failed, signal) => ctx.fs.watchTree(await ctx.fs.resolve(cwd, { signal }), { changed, failed }, signal),
      kindOf: async (cwd, path, signal) => {
        const type = (await ctx.fs.lstat(path, { cwd }, signal))?.type
        if (type !== 'directory') return type === 'symlink' ? 'other' : type
        const entries = await ctx.fs.scanDir(await ctx.fs.resolve(path, { cwd, signal }), signal)
        return entries.length === 0 ? 'other' : type
      },
      report: (error) => { ctx.logger.warn(error) },
    }, config.search)
    ctx.effect(() => () => { this.listings.dispose() }, 'workspace-files: listings')
    ctx.inject(['sessions', 'typert'], (scope) => {
      scope.typert.lookups.register('workspaceFileScope', {
        parameter: 'workspaceFileScope',
        wire: 'workspaceFileScopeId',
        resource: 'session',
        hostTypeSymbol: '@deepseek-ai/dsh-api-workspace-files#WorkspaceFileScope',
        wireTypeSymbol: '@deepseek-ai/dsh-session/types#SessionId',
        resolve: owner => remoteFileScopeOf(scope, owner),
      })
    })
  }

  /**
   * Resolve the scope other Host services use to open the same `session/<id>/<path>` addresses:
   * a live Session's sandbox workspace root, else a stored Session's cached directory, else its header directory.
   * @param sessionId - Session identity received on the wire.
   * @param signal - cancellation for the persistence read of a stored Session.
   * @returns the scope, or undefined when no live or stored Session has that identity.
   */
  scopeOf(sessionId: SessionId, signal?: AbortSignal): Promise<WorkspaceFileScope | undefined> {
    return workspaceFileScopeOf(this.ctx, sessionId, signal)
  }

  /**
   * Read one page of lines from a UTF-8 file readable by the filesystem backend.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param path - absolute path or path relative to the workspace root; files outside it are allowed.
   * @param range - the line window; omitted fields take the page defaults.
   * @param signal - caller cancellation.
   * @returns the page, the file's version at the stat before it, and whether it reaches the last line.
   */
  @Remote
  async read(
    workspaceFileScope: WorkspaceFileScope,
    path: string,
    range: WorkspaceFileRange,
    signal: AbortSignal,
  ): Promise<WorkspaceFileText> {
    const { offset, limit } = this.resolvePage(range)
    const { target, info } = await this.locateFile(workspaceFileScope, path, signal)
    const page = await this.cutPage(target, offset, limit, signal, path)
    if (page.text.includes(NUL)) {
      throw new RemoteError('workspace-file/not-text', `"${path}" contains NUL bytes`, { path })
    }
    return { ...this.statOf(target, info), offset, text: page.text, lines: page.lines, eof: page.eof }
  }

  /**
   * Read a complete regular file or one byte range without text decoding.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param path - target path, absolute or workspace-relative; relative to the base file's directory when provided.
   * @param options - optional base file and range; without a range the complete-file cap applies.
   * @param signal - caller cancellation.
   * @returns native bytes with the file's version and size at the preceding stat, byte offset, and EOF marker.
   */
  @Remote
  async readBytes(
    workspaceFileScope: WorkspaceFileScope,
    path: string,
    options: WorkspaceByteReadOptions,
    signal: AbortSignal,
  ): Promise<WorkspaceFileBytes> {
    const window = options.range === undefined ? undefined : this.resolveWindow(options.range, path)
    const resolved = options.baseFile === undefined ? path : await this.relativePath(workspaceFileScope, options.baseFile, path, signal)
    const { target, info } = await this.locateFile(workspaceFileScope, resolved, signal)
    if (window !== undefined) {
      const { offset, length } = window
      const data = await this.ctx.fs.readByteRange(target, window, signal)
      const eof = info.size === undefined ? data.length < length : offset + data.length >= info.size
      return { ...this.statOf(target, info), offset, data, eof }
    }
    const limit = this.config.maxFileBytes
    const data = await this.ctx.fs.readBytes(target, signal, limit).catch((cause: unknown) => {
      if (typeof cause === 'object' && cause !== null && 'code' in cause && cause.code === 'FS_TOO_LARGE') {
        throw new RemoteError('workspace-file/too-large', `"${path}" exceeds the ${limit} byte full-file cap`, { path, limit }, { cause })
      }
      throw cause
    })
    return { ...this.statOf(target, info), offset: 0, data, eof: true }
  }

  /**
   * Report one regular file's identity, version, and size without its content.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param path - absolute path or path relative to the workspace root; files outside it are allowed.
   * @param signal - caller cancellation.
   * @returns the file's absolute path, current version, and byte size.
   */
  @Remote
  async stat(workspaceFileScope: WorkspaceFileScope, path: string, signal: AbortSignal): Promise<WorkspaceFileStat> {
    const { target, info } = await this.locateFile(workspaceFileScope, path, signal)
    return this.statOf(target, info)
  }

  /**
   * List the direct children of one directory of the Session's workspace: one
   * that resolves inside the workspace root, or one whose path, as the backend
   * spells it before following links, descends from the root by child names
   * through a link that resolves outside it.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param path - workspace path, absolute or relative to the workspace root.
   * @param order - the order the pages come in.
   * @param signal - caller cancellation.
   * @returns every child, a page at a time; the first page comes before the rest is ordered.
   */
  @Remote({ mode: 'stream' })
  async *list(
    workspaceFileScope: WorkspaceFileScope, path: string, order: WorkspaceDirectoryOrder, signal: AbortSignal,
  ): AsyncIterable<WorkspaceDirectoryPage> {
    const { root, workspaceRoot, entry } = await this.inspect(workspaceFileScope, path, signal)
    // A final link — a Windows junction or a symlink — is listed through the
    // directory it resolves to, matching the child type `listDir` reports for
    // that entry; `read` keeps its own no-follow gate on the final component.
    if (entry.type !== 'directory' && entry.type !== 'symlink') {
      throw new RemoteError(
        'workspace-file/not-directory',
        `"${path}" is a ${entry.type}`,
        { path, kind: entry.type },
      )
    }
    const { target, workspacePath } = await this.confine(root, workspaceRoot, path, signal)
    const info = await this.ctx.fs.stat(target, signal)
    if (info?.type !== 'directory') {
      // A directory that is none any more went after it was inspected.
      if (entry.type === 'directory') throw new RemoteError('workspace-file/not-found', `no entry at "${path}"`, { path })
      throw new RemoteError(
        'workspace-file/not-directory',
        `"${path}" does not resolve to a directory`,
        { path, kind: 'symlink' },
      )
    }
    try {
      const { version } = info
      for await (const page of listInPages(this.ctx.fs, target, order, signal)) yield { path: workspacePath, version, ...page }
    } catch (error) {
      if (!isPermissionRefusal(error)) throw error
      throw new RemoteError('workspace-file/no-permission', `"${path}" may not be read`, { path }, { cause: error })
    }
  }

  /**
   * Search files and their inferred ancestor directories by name, in a listing of the workspace that is kept for the
   * searches after it. While the files are first listed, matches come as they are found.
   * Native ignore rules apply unless disabled; version-control data, symlinks and empty directories are absent.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param request - the query, what to leave out, and hidden/ignore switches.
   * @param signal - caller cancellation, which ends the search, and the listing under way when nobody else asks for it;
   *   rejection preserves its reason.
   * @returns the matches in pages, up to search.maxResults of them, and how many there are in all.
   * @throws RemoteError `gateway/bad-request`: the query is blank.
   * @throws RemoteError `workspace-file/not-found`: the workspace root does not exist.
   * @throws RemoteError `workspace-file/not-directory`: the workspace root is not a directory.
   * @throws RemoteError `workspace-file/search-failed`: subprocess is missing, rg cannot launch or execute, or listing times out.
   */
  @Remote({ mode: 'stream' })
  async *search(
    workspaceFileScope: WorkspaceFileScope, request: WorkspaceFileSearchRequest, signal: AbortSignal,
  ): AsyncIterable<WorkspaceFileSearchFrame> {
    const query = request.query.trim()
    if (query.length === 0) throw new RemoteError('gateway/bad-request', 'query must not be blank', {})
    const listing = await this.holdListing(workspaceFileScope, request, signal)
    try {
      const files = request.isListedAnew === true ? await listing.listedAnew(signal) : listing.files
      yield* searchListed(files, {
        query, isByName: request.isByName === true, order: request.order,
        exclusions: listing.exclusions, exclusionsKey: listing.exclusionsKey, maxResults: this.config.search.maxResults,
      }, signal)
    } finally {
      listing.release()
    }
  }

  /**
   * Keep the workspace's files listed for searches with the same filters, from before the first of them, for as long as
   * the stream is open. The files are listed again in the background when some came or went, and from time to time where
   * the filesystem cannot tell.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param filters - what to leave out, and hidden/ignore switches.
   * @param signal - ends the stream.
   * @returns each listing once it is whole: the first, and every one that takes its place.
   * @throws RemoteError as {@link search} does for the workspace root and for listing.
   */
  @Remote({ mode: 'stream' })
  async *searchListing(
    workspaceFileScope: WorkspaceFileScope, filters: WorkspaceFileFilters, signal: AbortSignal,
  ): AsyncIterable<WorkspaceFileListingFrame> {
    const listing = await this.holdListing(workspaceFileScope, filters, signal)
    try {
      for (let revision = 0; ;) {
        const files = await listing.next(revision, signal)
        revision = files.revision
        yield { revision, listed: files.names.length, isCut: files.isCut }
      }
    } finally {
      listing.release()
    }
  }

  /**
   * Watch one file or a directory's direct entries in the Session's filesystem.
   * Files use the backend's read authority; a directory passes the same workspace check as `list`.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param path - target path; the Host determines its type and applies the workspace check to a directory.
   * @param signal - generation cancellation.
   * @returns `ready` with the target's version once the target watch is active, then current metadata for queued and live invalidations.
   * @throws RemoteError when watching is unavailable, or a directory neither resolves inside the
   *   workspace root nor has a path that descends from it.
   */
  @Remote({ mode: 'stream' })
  changes(workspaceFileScope: WorkspaceFileScope, path: string, signal: AbortSignal): AsyncIterable<WorkspaceFileWatchFrame> {
    return this.feed.follow(workspaceFileScope.workspaceRoot, path, signal)
  }

  private subprocess(): SubprocessRuntime {
    const subprocess = this.ctx.get('subprocess')
    if (subprocess === undefined) {
      throw new RemoteError('workspace-file/search-failed', 'Workspace file search requires a subprocess provider', {})
    }
    return subprocess
  }

  private async holdListing(
    { workspaceRoot }: WorkspaceFileScope, { excludedPaths, includeHidden, respectGitignore }: WorkspaceFileFilters, signal: AbortSignal,
  ): Promise<HeldListing> {
    signal.throwIfAborted()
    const root = await this.ctx.fs.resolve(workspaceRoot, { signal })
    const info = await this.ctx.fs.stat(root, signal)
    if (info === undefined) {
      throw new RemoteError('workspace-file/not-found', `no entry at "${workspaceRoot}"`, { path: workspaceRoot })
    }
    if (info.type !== 'directory') {
      throw new RemoteError('workspace-file/not-directory', `"${workspaceRoot}" is a ${info.type}`, { path: workspaceRoot, kind: info.type })
    }
    return this.listings.hold({ cwd: this.ctx.fs.processPath(root), excludedPaths, includeHidden, respectGitignore })
  }

  private async relativePath(scope: WorkspaceFileScope, baseFile: string, path: string, signal: AbortSignal): Promise<string> {
    const relative = path.replace(/\\/g, '/')
    if (relative.length === 0 || relative.startsWith('/') || /^[a-z][a-z\d+.-]*:/iu.test(relative) || relative.includes(NUL)) {
      throw new RemoteError('gateway/bad-request', 'path must be relative when baseFile is provided', {})
    }
    const { target } = await this.locateFile(scope, baseFile, signal)
    const absolute = this.ctx.fs.processPath(target)
    const paths = absolute.startsWith('/') ? posix : win32
    return paths.resolve(paths.dirname(absolute), relative)
  }

  /** Apply the page defaults and caps here, so the request never carries them implicitly. */
  private resolvePage(range: WorkspaceFileRange): { offset: number; limit: number } {
    const offset = range.offset === undefined ? 1 : integerAtLeast(range.offset, 1, 'offset')
    const limit = range.limit === undefined ? this.config.maxLines : integerAtLeast(range.limit, 1, 'limit')
    if (limit > this.config.maxLines) {
      throw new RemoteError('gateway/bad-request', `limit must be at most ${this.config.maxLines}`, {})
    }
    return { offset, limit }
  }

  /** Apply the byte-window defaults and cap; a window above the cap is refused, not shortened. */
  private resolveWindow(range: WorkspaceByteRange, path: string): { offset: number; length: number } {
    const offset = range.offset === undefined ? 0 : integerAtLeast(range.offset, 0, 'offset')
    const length = range.length === undefined ? this.config.maxBytes : integerAtLeast(range.length, 1, 'length')
    if (offset + length > Number.MAX_SAFE_INTEGER) {
      throw new RemoteError('gateway/bad-request', 'offset plus length must stay a safe integer', {})
    }
    if (length > this.config.maxBytes) {
      throw new RemoteError(
        'workspace-file/too-large',
        `${length} bytes of "${path}" exceed the ${this.config.maxBytes} byte cap`,
        { path, limit: this.config.maxBytes },
      )
    }
    return { offset, length }
  }
  /**
   * Inspect the requested path itself before resolution follows its final
   * component. `list` applies the workspace check separately.
   */
  private async inspect(
    workspaceFileScope: WorkspaceFileScope,
    path: string,
    signal: AbortSignal,
  ): Promise<{ root: FsTarget; workspaceRoot: string; entry: FsPathInfo }> {
    if (path.length === 0) throw new RemoteError('gateway/bad-request', 'path is required', {})
    const { workspaceRoot } = workspaceFileScope
    const root = await this.ctx.fs.resolve(workspaceRoot, { signal })
    // Gate on the path itself before anything follows it.
    const entry = await this.ctx.fs.lstat(path, { cwd: workspaceRoot }, signal)
    if (entry === undefined) {
      throw new RemoteError('workspace-file/not-found', `no entry at "${path}"`, { path })
    }
    return { root, workspaceRoot, entry }
  }

  /**
   * Resolve an inspected directory path and name it as a workspace path. A
   * target inside the workspace root is named by its resolved position; a
   * target outside it is accepted only when the backend's unresolved spelling
   * of the path descends from its spelling of the root, and is named by that
   * descent.
   */
  private async confine(
    root: FsTarget, workspaceRoot: string, path: string, signal: AbortSignal,
  ): Promise<{ target: FsTarget; workspacePath: string }> {
    const target = await this.ctx.fs.resolve(path, { cwd: workspaceRoot, signal })
    if (this.ctx.fs.contains(root, target)) {
      return { target, workspacePath: workspacePathOf(this.ctx.fs.fileUrl(root), this.ctx.fs.fileUrl(target)) }
    }
    const workspacePath = workspaceDescent(root.displayPath, target.displayPath)
    if (workspacePath === undefined) {
      throw new RemoteError('workspace-file/outside-workspace', `"${path}" is outside the workspace`, { path })
    }
    return { target, workspacePath }
  }

  /**
   * All gates for a regular file, ending in the one stat that names its version
   * and size. The stat re-checks what `lstat` saw: the file may have gone or
   * changed kind in between.
   */
  private async locateFile(
    workspaceFileScope: WorkspaceFileScope,
    path: string,
    signal: AbortSignal,
  ): Promise<{ target: FsTarget; info: FsInfo }> {
    const { workspaceRoot, entry } = await this.inspect(workspaceFileScope, path, signal)
    if (entry.type !== 'file') {
      throw new RemoteError('workspace-file/not-regular-file', `"${path}" is a ${entry.type}`, { path, kind: entry.type })
    }
    const target = await this.ctx.fs.resolve(path, { cwd: workspaceRoot, signal })
    const info = await this.ctx.fs.stat(target, signal)
    if (info === undefined) {
      throw new RemoteError('workspace-file/not-found', `no entry at "${path}"`, { path })
    }
    if (info.type !== 'file') {
      throw new RemoteError('workspace-file/not-regular-file', `"${path}" is a ${info.type}`, { path, kind: info.type })
    }
    return { target, info }
  }

  private statOf(target: FsTarget, info: FsInfo): WorkspaceFileStat {
    return {
      absolutePath: this.ctx.fs.processPath(target),
      version: info.version,
      ...info.size === undefined ? {} : { bytes: info.size },
    }
  }

  /** Stream the file as text and cut the page, classifying the backend's non-text refusal. */
  private async cutPage(target: FsTarget, offset: number, limit: number, signal: AbortSignal, path: string): Promise<Page> {
    try {
      return await cutPage(await this.ctx.fs.streamText(target, signal), offset, limit, this.config.maxBytes, path)
    } catch (error: unknown) {
      if (isNotTextRefusal(error)) {
        throw new RemoteError('workspace-file/not-text', `"${path}" is not UTF-8 text`, { path }, { cause: error })
      }
      throw error
    }
  }
}

/**
 * The backend's non-text refusal, recognized by its code alone: the error class
 * belongs to whichever `dsh-fs` instance the provider loaded, so no class
 * identity is shared across the package boundary.
 */
function isNotTextRefusal(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'FS_NOT_TEXT'
}

/** The backend's refusal to read, recognized by its code for the same reason as {@link isNotTextRefusal}. */
function isPermissionRefusal(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'FS_PERMISSION_DENIED'
}

export default WorkspaceFiles

export { DesktopFiles } from './desktop-files.ts'
