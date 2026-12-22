/** Listing the files a workspace search looks through, by packaged ripgrep. */
import { readRipgrepLines, spawnRipgrep, type RipgrepLinesResult } from '@deepseek-ai/dsh-util-ripgrep'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { ListedFiles } from './listed-files.ts'
import { NEVER_SEARCHED_NAMES } from './never-listed.ts'

/** Deployment budgets on search results, listed files, and how long and how often files are listed. */
export interface SearchLimits {
  /** Cap on returned matches; the best are returned when more matched. */
  readonly maxResults: number
  /** Cap on listed files. An extra file ends rg, and searches report that they looked through these alone. */
  readonly maxEntries: number
  /** Listing process termination grace in milliseconds. */
  readonly graceMs: number
  /** Listing deadline in milliseconds; expiry rejects searches that wait for more. */
  readonly timeoutMs: number
  /** Byte cap on retained listing-process stderr diagnostics. */
  readonly stderrMaxBytes: number
  /** How long a listing nobody asks for any more is kept, in milliseconds. One under way is ended at once. */
  readonly keptMs: number
  /** Least time between two listings of a workspace whose files change, in milliseconds. */
  readonly relistGapMs: number
  /** After how long a listing in use is made anew though no change was heard of, in milliseconds. */
  readonly recheckMs: number
}

/** Which files of which directory are listed. */
export interface ListingFilters {
  /** Canonical workspace root in the subprocess execution world. */
  readonly cwd: string
  /** Rule paths as `excluded-paths.ts` normalizes them, left out on top of what no search looks into. */
  readonly excludedPaths: readonly string[]
  /** Whether hidden files and directories may participate. */
  readonly includeHidden: boolean
  /** Whether ripgrep's native ignore rules apply. */
  readonly respectGitignore: boolean
}

/** A rule path as an rg glob, in which `*` alone is not taken literally. */
function exclusion(path: string): string {
  const literal = path.replace(/[\\?\[\]{}!]/g, '\\$&')
  const isPlace = path.includes('/') && !path.startsWith('/')
  return `--glob=!${isPlace ? '/' : ''}${literal}`
}

/**
 * List the files of a directory, in the order rg comes to them. Native ignore handling and read failures belong to rg:
 * exit 2 reports a partial listing; launch and other execution failures, and the deadline, reject with a RemoteError.
 * @param subprocess - the composed process spawner, co-located with the filesystem.
 * @param spec - validated root, filters and process budgets.
 * @param files - takes each file as it comes, and is ended here once all came; a rejection leaves it open.
 * @param signal - cancellation, which ends rg; rejection preserves its exact reason.
 */
export async function listFiles(
  subprocess: Pick<SubprocessRuntime, 'spawn'>, spec: ListingFilters & SearchLimits, files: ListedFiles, signal: AbortSignal,
): Promise<void> {
  const timeout = new AbortController()
  const timer = setTimeout(() => {
    timeout.abort(new RemoteError('workspace-file/search-failed', 'Listing the workspace files timed out; narrow the workspace or increase search.timeoutMs', {}))
  }, spec.timeoutMs)
  const combined = AbortSignal.any([signal, timeout.signal])
  let run: RipgrepLinesResult
  let stderr = ''
  try {
    combined.throwIfAborted()
    const handle = await spawnRipgrep(subprocess, {
      argv: [
        '--files', '--null', '--path-separator=/',
        ...spec.includeHidden ? ['--hidden'] : [],
        ...spec.respectGitignore ? [] : ['--no-ignore'],
        ...[...NEVER_SEARCHED_NAMES, ...spec.excludedPaths].map(exclusion),
      ],
      cwd: spec.cwd,
      stdio: { stdin: 'ignore', stdout: 'pipe', stderr: { maxBytes: spec.stderrMaxBytes } },
      graceMs: spec.graceMs,
      signal: combined,
    })
    run = await readRipgrepLines(handle, '\0', (path) => {
      if (files.names.length === spec.maxEntries) return false
      files.add(path)
      return true
    })
    stderr = handle.collected.stderr?.readFrom(0).text.trim() ?? ''
  } catch (cause: unknown) {
    combined.throwIfAborted()
    throw new RemoteError('workspace-file/search-failed', `Could not launch or read workspace file search: ${String(cause)}; the subprocess provider must be able to execute the packaged ripgrep binary`, {}, { cause })
  } finally {
    clearTimeout(timer)
  }
  combined.throwIfAborted()
  const { outcome, stopped } = run
  if (!stopped && (outcome.signal !== null || (outcome.exitCode !== 0 && outcome.exitCode !== 1 && outcome.exitCode !== 2))) {
    throw new RemoteError('workspace-file/search-failed', `Workspace file search exited with code ${outcome.exitCode} and signal ${outcome.signal}; check the subprocess provider${stderr.length > 0 ? `: ${stderr}` : ''}`, {})
  }
  files.end({ isCut: stopped, isPartial: outcome.exitCode === 2 })
}
