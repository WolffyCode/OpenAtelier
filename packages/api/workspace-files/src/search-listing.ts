/**
 * The files a workspace search looks through, listed by packaged ripgrep, and the last listings, kept for a moment so
 * that the next letter of a query is put to the files the letter before it was put to.
 */
import { readRipgrepLines, spawnRipgrep, type RipgrepLinesResult } from '@deepseek-ai/dsh-util-ripgrep'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { VERSION_CONTROL_NAMES } from './never-listed.ts'

/** Deployment budgets on one search's results, listed files and process. */
export interface SearchLimits {
  /** Cap on returned matches; additional matches report truncation after the bounded scan. */
  readonly maxResults: number
  /**
   * Cap on files considered from rg output. An extra file in the unsorted listing starts a path-sorted listing;
   * an extra file there terminates rg and reports the search incomplete.
   */
  readonly maxEntries: number
  /** Search process termination grace in milliseconds. */
  readonly graceMs: number
  /** Search deadline in milliseconds; expiry rejects rather than returning partial results. */
  readonly timeoutMs: number
  /** Byte cap on retained search-process stderr diagnostics. */
  readonly stderrMaxBytes: number
}

/** Which files of which directory are listed. */
export interface ListingFilters {
  /** Canonical workspace root in the subprocess execution world. */
  readonly cwd: string
  /** Literal names at any depth, or exact root-relative paths when containing `/`. */
  readonly excludedPaths: readonly string[]
  /** Whether hidden files and directories may participate. */
  readonly includeHidden: boolean
  /** Whether ripgrep's native ignore rules apply. */
  readonly respectGitignore: boolean
}

/** What was listed. */
export interface FileListing {
  /** Root-relative paths, joined by `/`. */
  readonly files: readonly string[]
  /** The directories those files are in, each once. */
  readonly directories: readonly string[]
  /** There are more files than the cap, or some of them could not be read. */
  readonly isIncomplete: boolean
}

/** Quote names as literal rg glob components, not patterns. */
function exclusion(path: string): string {
  const literal = path.replace(/[\\*?\[\]{}!]/g, '\\$&')
  return `--glob=!${path.includes('/') ? '/' : ''}${literal}`
}

/** Every directory a file is in. */
function directoriesOf(files: readonly string[]): readonly string[] {
  const directories = new Set<string>()
  for (const file of files) {
    for (let end = file.lastIndexOf('/'); end !== -1; end = file.lastIndexOf('/', end - 1)) {
      const directory = file.slice(0, end)
      // Whichever file named it before named those above it too.
      if (directories.has(directory)) break
      directories.add(directory)
    }
  }
  return [...directories]
}

/** At most `maxEntries` files; `stopped` reports that rg listed more. */
async function runListing(
  subprocess: Pick<SubprocessRuntime, 'spawn'>, spec: ListingFilters & SearchLimits, isSorted: boolean, signal: AbortSignal,
): Promise<{ readonly files: readonly string[]; readonly isCut: boolean; readonly isPartial: boolean }> {
  const files: string[] = []
  let run: RipgrepLinesResult
  let stderr = ''
  try {
    const handle = await spawnRipgrep(subprocess, {
      argv: [
        '--files', ...isSorted ? ['--sort=path'] : [], '--null', '--path-separator=/',
        ...spec.includeHidden ? ['--hidden'] : [],
        ...spec.respectGitignore ? [] : ['--no-ignore'],
        ...[...VERSION_CONTROL_NAMES, ...spec.excludedPaths].map(exclusion),
      ],
      cwd: spec.cwd,
      stdio: { stdin: 'ignore', stdout: 'pipe', stderr: { maxBytes: spec.stderrMaxBytes } },
      graceMs: spec.graceMs,
      signal,
    })
    run = await readRipgrepLines(handle, '\0', (path) => {
      if (files.length === spec.maxEntries) return false
      files.push(path)
      return true
    })
    stderr = handle.collected.stderr?.readFrom(0).text.trim() ?? ''
  } catch (cause: unknown) {
    signal.throwIfAborted()
    throw new RemoteError('workspace-file/search-failed', `Could not launch or read workspace file search: ${String(cause)}; the subprocess provider must be able to execute the packaged ripgrep binary`, {}, { cause })
  }
  const { outcome, stopped } = run
  signal.throwIfAborted()
  if (!stopped && (outcome.signal !== null || (outcome.exitCode !== 0 && outcome.exitCode !== 1 && outcome.exitCode !== 2))) {
    throw new RemoteError('workspace-file/search-failed', `Workspace file search exited with code ${outcome.exitCode} and signal ${outcome.signal}; check the subprocess provider${stderr.length > 0 ? `: ${stderr}` : ''}`, {})
  }
  return { files, isCut: stopped, isPartial: outcome.exitCode === 2 }
}

/**
 * List the files of a directory. rg first lists them in traversal order; when that listing exceeds `maxEntries`, a
 * path-sorted listing replaces it, so the files are the first `maxEntries` paths in path order. The deadline covers
 * both listings. Native ignore handling and read failures belong to rg: exit 2 reports partial results; launch and
 * other execution failures reject with a RemoteError.
 * @param subprocess - the composed process spawner, co-located with the filesystem.
 * @param spec - validated root, filters and process budgets.
 * @param signal - cancellation; rejection preserves its exact reason.
 * @returns the files and the directories they are in.
 */
export async function listFiles(
  subprocess: Pick<SubprocessRuntime, 'spawn'>, spec: ListingFilters & SearchLimits, signal: AbortSignal,
): Promise<FileListing> {
  const timeout = new AbortController()
  const timer = setTimeout(() => {
    timeout.abort(new RemoteError('workspace-file/search-failed', 'Workspace file search timed out; narrow the workspace or increase search.timeoutMs', {}))
  }, spec.timeoutMs)
  const combined = AbortSignal.any([signal, timeout.signal])
  try {
    combined.throwIfAborted()
    // `--sort=path` forces single-threaded traversal; only a listing cut at the cap needs its deterministic prefix.
    let listing = await runListing(subprocess, spec, false, combined)
    if (listing.isCut) listing = await runListing(subprocess, spec, true, combined)
    return { files: listing.files, directories: directoriesOf(listing.files), isIncomplete: listing.isCut || listing.isPartial }
  } finally {
    clearTimeout(timer)
  }
}

/** How long after its start a listing is still what the directory holds. */
const KEPT_MS = 5000
/** How long a listing nobody waits for goes on, as the next letter of a query comes about this soon. */
const UNWANTED_MS = 1000

interface KeptListing {
  /** The directory listed. */
  readonly cwd: string
  readonly listing: Promise<FileListing>
  readonly controller: AbortController
  waiting: number
  ending: ReturnType<typeof setTimeout> | undefined
}

/** The listings of the last moments. */
export class KeptListings {
  private readonly kept = new Map<string, KeptListing>()

  /** Stop what is being listed, and forget the rest. */
  dispose(): void {
    for (const key of this.kept.keys()) this.end(key)
  }

  /**
   * Give a directory's listings to nobody else, as its files were changed. Who waits for one still gets it.
   * @param cwd - the directory.
   */
  forget(cwd: string): void {
    for (const [key, kept] of this.kept) {
      if (kept.cwd !== cwd) continue
      if (kept.waiting === 0) this.end(key)
      else this.kept.delete(key)
    }
  }

  /**
   * A listing made a moment ago, or a new one.
   * @param filters - which files of which directory.
   * @param make - lists them; its signal ends when nobody has waited for a while.
   * @param signal - ends this caller's waiting alone.
   * @returns the listing.
   */
  async get(filters: ListingFilters, make: (signal: AbortSignal) => Promise<FileListing>, signal: AbortSignal): Promise<FileListing> {
    signal.throwIfAborted()
    const { cwd, excludedPaths, includeHidden, respectGitignore } = filters
    const key = JSON.stringify([cwd, excludedPaths, includeHidden, respectGitignore])
    const kept = this.kept.get(key) ?? this.start(key, cwd, make)
    kept.waiting += 1
    const stopped = Promise.withResolvers<never>()
    const stop = (): void => { stopped.reject(signal.reason) }
    signal.addEventListener('abort', stop, { once: true })
    try {
      return await Promise.race([kept.listing, stopped.promise])
    } finally {
      signal.removeEventListener('abort', stop)
      kept.waiting -= 1
      this.endUnwanted(key, kept)
    }
  }

  private start(key: string, cwd: string, make: (signal: AbortSignal) => Promise<FileListing>): KeptListing {
    const controller = new AbortController()
    const kept: KeptListing = { cwd, listing: make(controller.signal), controller, waiting: 0, ending: undefined }
    this.kept.set(key, kept)
    const forget = (): void => { if (this.kept.get(key) === kept) this.kept.delete(key) }
    kept.listing.then(() => { kept.ending = this.after(KEPT_MS, forget, kept) }, forget)
    return kept
  }

  /** A listing that is done is kept for its time; one under way ends unless somebody comes for it again. */
  private endUnwanted(key: string, kept: KeptListing): void {
    if (kept.waiting > 0 || kept.ending !== undefined) return
    if (this.kept.get(key) !== kept) {
      // Forgotten meanwhile, and nobody can come for it again.
      kept.controller.abort()
      return
    }
    const look = (): void => {
      kept.ending = undefined
      if (kept.waiting === 0 && this.kept.get(key) === kept) this.end(key)
    }
    kept.ending = this.after(UNWANTED_MS, look, kept)
  }

  private after(ms: number, run: () => void, kept: KeptListing): ReturnType<typeof setTimeout> {
    clearTimeout(kept.ending)
    const timer = setTimeout(run, ms)
    timer.unref()
    return timer
  }

  private end(key: string): void {
    const kept = this.kept.get(key)
    this.kept.delete(key)
    if (kept === undefined) return
    clearTimeout(kept.ending)
    kept.controller.abort()
  }
}
