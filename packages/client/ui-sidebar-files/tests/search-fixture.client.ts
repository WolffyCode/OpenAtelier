/** Scripted search answers and in-memory preferences for the search specs. */
import { vi } from 'vitest'
import type { Mock } from 'vitest'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type {
  WorkspaceFileFilters, WorkspaceFileListingFrame, WorkspaceFileSearchFrame, WorkspaceFileSearchMatch, WorkspaceFileSearchRequest,
} from '@deepseek-ai/dsh-api-workspace-files/types'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { createSearchPreferenceBook } from '../src/client/search-preferences.ts'
import type { WorkspaceSearchPreferenceBook } from '../src/client/search-preferences.ts'
import type { WorkspaceSearch } from '../src/client/search-workspace.ts'

/**
 * Matches as a search answers them.
 * @param paths - matched paths, files unless they end with `/`.
 * @returns the matches.
 */
export function found(paths: readonly string[]): WorkspaceFileSearchMatch[] {
  return paths.map(path => path.endsWith('/') ? { path: path.slice(0, -1), type: 'directory' as const } : { path, type: 'file' as const })
}

/**
 * One page of a search.
 * @param paths - its matches, as {@link found} takes them; the first of them is the best.
 * @param facts - what else it says; it is the last page of a whole search of one listing without them.
 * @returns the page.
 */
export function page(paths: readonly string[], facts: Partial<WorkspaceFileSearchFrame> = {}): WorkspaceFileSearchFrame {
  const matches = found(paths)
  const [first] = matches
  return {
    matches, ...first === undefined ? {} : { best: first.path }, total: paths.length, listed: 100, revision: 1,
    isLast: true, truncated: false, isCut: false, incomplete: false, ...facts,
  }
}

/**
 * A whole search in one page.
 * @param paths - the matches, as {@link found} takes them.
 * @param facts - as for {@link page}.
 * @returns the answer.
 */
export function answer(paths: readonly string[], facts: Partial<WorkspaceFileSearchFrame> = {}): RemoteResult<WorkspaceFileSearchFrame> {
  return { ok: true, value: page(paths, facts) }
}

/** One search the face started. */
export interface StartedSearch {
  /** What the face asked for. */
  readonly request: WorkspaceFileSearchRequest
  /** The signal the face passed. */
  readonly signal: AbortSignal
  /** Send a page that others follow. @param next - the page. */
  readonly send: (next: WorkspaceFileSearchFrame) => void
  /** Answer it, unless it is already answered. @param result - the last page, or why it failed. */
  readonly settle: (result: RemoteResult<WorkspaceFileSearchFrame>) => void
  /** Reject it, as an assembly fault does. @param error - the rejection. */
  readonly reject: (error: unknown) => void
}

/** One time the face had the files kept listed. */
export interface KeptListed {
  readonly filters: WorkspaceFileFilters
  readonly signal: AbortSignal
  /** Tell of a whole listing. @param revision - which. @param isCut - there were more files. */
  readonly tell: (revision: number, isCut?: boolean) => void
}

/** A search the face calls: it answers at once with a fixed answer, or leaves each call open for the spec to settle. */
export interface ScriptedSearch extends WorkspaceSearch {
  /** The mock the face receives. */
  readonly search: Mock<WorkspaceSearch['search']>
  /** Every time the files were kept listed, oldest first. */
  readonly listings: readonly KeptListed[]
  /** Every search started, oldest first. */
  readonly started: readonly StartedSearch[]
  /**
   * Answer every later search at once, or leave later searches open.
   * @param result - the answer, or `undefined` to leave them open.
   */
  readonly answerWith: (result: RemoteResult<WorkspaceFileSearchFrame> | undefined) => void
}

/** What was sent, for one reader, until it ends or fails. */
class Pipe<Value> {
  private readonly sent: { readonly value: Value; readonly isLast: boolean }[] = []
  private failure: { readonly error: unknown } | undefined
  private more: PromiseWithResolvers<undefined> = Promise.withResolvers()

  send(value: Value, isLast: boolean): void {
    this.sent.push({ value, isLast })
    this.more.resolve(undefined)
  }

  fail(error: unknown): void {
    this.failure ??= { error }
    this.more.resolve(undefined)
  }

  async* read(): AsyncIterable<Value> {
    for (;;) {
      const next = this.sent.shift()
      if (next !== undefined) {
        yield next.value
        if (next.isLast) return
        continue
      }
      if (this.failure !== undefined) throw this.failure.error
      await this.more.promise
      this.more = Promise.withResolvers()
    }
  }
}

/**
 * A search that answers every request with the same matches until the spec
 * changes them.
 * @param paths - the matches, as {@link found} takes them.
 * @returns the scripted search.
 */
export function scriptedSearch(paths: readonly string[] = []): ScriptedSearch {
  const started: StartedSearch[] = []
  const listings: KeptListed[] = []
  let fixed: RemoteResult<WorkspaceFileSearchFrame> | undefined = answer(paths)
  const search = vi.fn<WorkspaceSearch['search']>((_sessionId, request, signal) => {
    const pipe = new Pipe<WorkspaceFileSearchFrame>()
    const settle = (result: RemoteResult<WorkspaceFileSearchFrame>): void => {
      if (result.ok) pipe.send(result.value, true)
      else pipe.fail(result.error)
    }
    started.push({ request, signal, send: (next) => { pipe.send(next, false) }, settle, reject: (error) => { pipe.fail(error) } })
    if (fixed !== undefined) settle(fixed)
    return pipe.read()
  })
  const keepListed: WorkspaceSearch['keepListed'] = (_sessionId, filters, signal) => {
    const pipe = new Pipe<WorkspaceFileListingFrame>()
    signal.addEventListener('abort', () => { pipe.fail(signal.reason) })
    listings.push({ filters, signal, tell: (revision, isCut = false) => { pipe.send({ revision, listed: 100, isCut }, false) } })
    return pipe.read()
  }
  return { search, keepListed, started, listings, answerWith: (result) => { fixed = result } }
}

/**
 * Let settled searches reach the face: a search's answer takes a few microtasks to be written.
 * @returns once they have.
 */
export async function searchesSettled(): Promise<void> {
  for (let turn = 0; turn < 12; turn += 1) await Promise.resolve()
}

/**
 * A preference book over an in-memory store, as the plugin keeps one over browser storage.
 * @returns the book.
 */
export function memoryBook(): WorkspaceSearchPreferenceBook {
  return createSearchPreferenceBook(createSnapshotStore<unknown>({}))
}
