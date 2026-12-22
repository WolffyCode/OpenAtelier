/**
 * The workspace search, bound to the Host's `workspaceFiles.search` and `workspaceFiles.searchListing` calls.
 *
 * The Host lists the workspace of the Session and applies the query, the exclusion rules, the hidden-entry choice, and
 * `.gitignore`; the Client only draws the matches it returns.
 */
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import type {
  WorkspaceFileFilters, WorkspaceFileListingFrame, WorkspaceFileSearchFrame, WorkspaceFileSearchRequest,
} from '@deepseek-ai/dsh-api-workspace-files/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** The Host's workspace search. The Session travels with each call because the Host resolves the workspace root from it. */
export interface WorkspaceSearch {
  /**
   * Search once.
   * @param sessionId - Session whose workspace is searched.
   * @param request - the query and the preferences it follows.
   * @param signal - the search's lifetime; aborting it ends the search on the Host too.
   * @returns the matches in pages, as `WorkspaceFileSearchFrame` says; a search that fails throws its Remote failure.
   */
  readonly search: (
    sessionId: SessionId, request: WorkspaceFileSearchRequest, signal: AbortSignal,
  ) => AsyncIterable<WorkspaceFileSearchFrame>
  /**
   * Have the Host keep the files listed, from before the first search on.
   * @param sessionId - Session whose workspace is listed.
   * @param filters - the preferences searches will follow.
   * @param signal - ends it.
   * @returns each whole listing, a later one whenever files came or went.
   */
  readonly keepListed: (
    sessionId: SessionId, filters: WorkspaceFileFilters, signal: AbortSignal,
  ) => AsyncIterable<WorkspaceFileListingFrame>
}

/** The slice of the Client Remote face the search calls, exactly as the Host's generated client declares it. */
export type WorkspaceFilesSearchRemote = Pick<ClientRemote, '$stream'> & {
  readonly workspaceFiles: Pick<ClientRemote['workspaceFiles'], 'search' | 'searchListing'>
}

/**
 * Bind the workspace search to one Remote face.
 * @param remote - the Client Remote face carrying the `workspaceFiles` namespace.
 * @returns the search the tree's face performs.
 */
export function createSearch(remote: WorkspaceFilesSearchRemote): WorkspaceSearch {
  return {
    search: (sessionId, request, signal) => remote.workspaceFiles.search(sessionId, request, signal),
    async* keepListed(sessionId, filters, signal) {
      if (signal.aborted) return
      // The Host gives the listing up when the connection is lost, and is asked again once there is another.
      const stream = remote.$stream<WorkspaceFileListingFrame>({
        name: 'workspace file listing',
        open: lifetime => remote.workspaceFiles.searchListing(sessionId, filters, lifetime),
        ended: () => /* plain-error: only says that the stream is not to be opened again */ new Error('Workspace file listing ended'),
      })
      const abort = (): void => { void stream.dispose() }
      signal.addEventListener('abort', abort, { once: true })
      try {
        for await (const item of stream) {
          item.accept()
          yield item.value
        }
      } finally {
        signal.removeEventListener('abort', abort)
        await stream.dispose()
      }
    },
  }
}
