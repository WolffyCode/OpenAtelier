/** Workspace-relative name and path discovery over the files packaged ripgrep lists. */
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { FileNameQuery, type FileNameMatching } from '@deepseek-ai/dsh-util-text-search/file-names'
import { listFiles, type KeptListings, type ListingFilters, type SearchLimits } from './search-listing.ts'
import type { WorkspaceFileSearchMatch, WorkspaceFileSearchResult } from './types.ts'

/** Resolved inputs of one search; the caller validates the root and trims the query. */
export interface SearchSpec extends ListingFilters, SearchLimits {
  /** Non-empty query without surrounding whitespace. */
  readonly query: string
  /** How names are found; the query is one run of characters without it. */
  readonly matching?: FileNameMatching | undefined
  /** Whether the last listing of the root no longer does. */
  readonly isListedAnew?: boolean | undefined
}

/** A match with its place among the others. */
interface ScoredMatch extends WorkspaceFileSearchMatch {
  readonly score: number
  readonly depth: number
}

/** Puts one search's query to a path; undefined for one that does not match. */
type MatchPath = (path: string) => Pick<ScoredMatch, 'score' | 'ranges'> | undefined

function matcherOf({ query, matching }: Pick<SearchSpec, 'query' | 'matching'>): MatchPath {
  if (matching !== undefined) {
    const names = new FileNameQuery(query, matching)
    return path => names.match(path)
  }
  const needle = query.toLowerCase()
  const byPath = query.includes('/')
  return (path) => {
    const text = byPath ? path : path.slice(path.lastIndexOf('/') + 1)
    return text.toLowerCase().includes(needle) ? { score: 0 } : undefined
  }
}

function depthOf(path: string): number {
  let depth = 0
  for (let at = path.indexOf('/'); at !== -1; at = path.indexOf('/', at + 1)) depth += 1
  return depth
}

/** The best first; those as good as each other by depth, then path. */
function compareMatches(first: ScoredMatch, second: ScoredMatch): number {
  return second.score - first.score || first.depth - second.depth || (first.path < second.path ? -1 : 1)
}

/**
 * Match names, or relative paths for queries containing `/`, without case, or as `matching` finds a file by its name.
 * Directories derive only from listed files; empty directories and links are
 * absent. Results sort by how well they match, then depth, then path, after scanning the bounded file set
 * {@link listFiles} gives, whose failures reject here.
 * @param subprocess - the composed process spawner, co-located with the filesystem.
 * @param spec - validated root, query, filters and process budgets.
 * @param signal - cancellation; rejection preserves its exact reason.
 * @param listings - the last listings, for a query that is typed letter by letter; every search lists anew without them.
 * @returns bounded matches, how many there are in all, and independent truncation/incompleteness flags.
 */
export async function searchWorkspace(
  subprocess: Pick<SubprocessRuntime, 'spawn'>,
  spec: SearchSpec,
  signal: AbortSignal,
  listings?: Pick<KeptListings, 'get' | 'forget'>,
): Promise<WorkspaceFileSearchResult> {
  if (spec.isListedAnew === true) listings?.forget(spec.cwd)
  const list = (until: AbortSignal) => listFiles(subprocess, spec, until)
  const { files, directories, isIncomplete } = await (listings === undefined ? list(signal) : listings.get(spec, list, signal))
  const matchPath = matcherOf(spec)
  const matches: ScoredMatch[] = []
  const admitAll = (paths: readonly string[], type: WorkspaceFileSearchMatch['type']): void => {
    for (const path of paths) {
      const match = matchPath(path)
      if (match !== undefined) matches.push({ path, type, depth: depthOf(path), ...match })
    }
  }
  admitAll(directories, 'directory')
  admitAll(files, 'file')
  matches.sort(compareMatches)
  return {
    matches: matches.slice(0, spec.maxResults).map(({ score: _score, depth: _depth, ...match }) => match),
    total: matches.length,
    truncated: matches.length > spec.maxResults,
    incomplete: isIncomplete,
  }
}
