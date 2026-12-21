/**
 * The Git states of a tree's directory, as its rows show them (目录树规格 2.2): kept as the Host tells them, and for
 * each folder the weightiest of what is in it.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TypertRemoteNamespaceMap } from '@deepseek-ai/dsh-typert-protocol'
import { ValueSource } from '@openatelier/canvas/client/observable'
import type {} from '@openatelier/component-files/remote'
import type { GitFrame, GitState } from '../types.ts'

/** The Host's side of what is told of files. */
export type FileFactsRemote = TypertRemoteNamespaceMap['fileFacts']

/** The part of it that follows a directory. */
export interface GitSource {
  readonly followGit: (directory: string, signal: AbortSignal) => AsyncIterable<GitFrame>
}

/** From the weightiest: a folder shows the first of these that is in it. */
const WEIGHT: readonly GitState[] = ['conflict', 'modified', 'renamed', 'added', 'untracked']

/** The states at one moment, by absolute path. */
export interface GitView {
  /**
   * How an item differs from the last commit.
   * @param path - its absolute path.
   * @returns its state; for a folder the weightiest in it, and undefined for one that does not differ.
   */
  readonly stateOf: (path: string) => GitState | undefined
}

/** A state worth more than another, for a folder that has both. */
function weightier(first: GitState | undefined, second: GitState): GitState {
  return first !== undefined && WEIGHT.indexOf(first) <= WEIGHT.indexOf(second) ? first : second
}

function* foldersAbove(path: string): Generator<string> {
  for (let slash = path.lastIndexOf('/'); slash > 0; slash = path.lastIndexOf('/', slash - 1)) yield path.slice(0, slash)
}

/** What is told of everything in a folder at once. */
function isOfAllInside(state: GitState | undefined): state is 'untracked' | 'ignored' {
  return state === 'untracked' || state === 'ignored'
}

/** Look the states up by path. @param directory - the tree's directory. @param own - by path below it. @returns the view. */
function viewOf(directory: string, own: ReadonlyMap<string, GitState>): GitView {
  const inside = new Map<string, GitState>()
  for (const [path, state] of own) {
    if (state === 'ignored') continue
    // What is gone has no row, and shows only as a change of the folders it was in.
    const shown = state === 'deleted' ? 'modified' : state
    for (const folder of foldersAbove(path)) inside.set(folder, weightier(inside.get(folder), shown))
  }
  const start = directory.replace(/\/+$/u, '').length + 1
  return {
    stateOf: (absolute) => {
      const path = absolute.slice(start)
      const state = own.get(path) ?? inside.get(path)
      if (state !== undefined) return state
      for (const folder of foldersAbove(path)) {
        const above = own.get(folder)
        if (isOfAllInside(above)) return above
      }
      const ofAll = own.get('')
      return isOfAllInside(ofAll) ? ofAll : undefined
    },
  }
}

/** Another try after the connection to the Host was lost. */
const AGAIN_MS = 3000

/** The states of one tab's directory. */
export class GitStates {
  private readonly source = new ValueSource<GitView | undefined>(undefined)
  /** What the rows show; undefined for a directory without a repository, and while nothing is known. */
  readonly view: HostObservable<GitView | undefined> = this.source
  private known = new Map<string, GitState>()
  private directory: string | undefined

  /** @param remoteNow - the Host's side; undefined while it is not there. */
  constructor(private readonly remoteNow: () => GitSource | undefined) {}

  /**
   * Follow a directory. What was known of the same one is shown until the Host says otherwise.
   * @param directory - its absolute path.
   * @returns the way to stop.
   */
  follow(directory: string): () => void {
    if (this.directory !== directory) {
      this.directory = directory
      this.known = new Map()
      this.source.set(undefined)
    }
    const stopping = new AbortController()
    void this.listen(directory, stopping.signal)
    return () => { stopping.abort() }
  }

  private async listen(directory: string, signal: AbortSignal): Promise<void> {
    const isWanted = (): boolean => !signal.aborted
    while (isWanted()) {
      try {
        const remote = this.remoteNow()
        for await (const frame of remote?.followGit(directory, signal) ?? []) if (isWanted()) this.take(directory, frame)
      } catch (error) {
        if (isWanted()) console.warn('files: the Git states could not be followed', error)
      }
      await new Promise((resolve) => { setTimeout(resolve, AGAIN_MS) })
    }
  }

  private take(directory: string, frame: GitFrame): void {
    if (frame.type === 'none') {
      this.known = new Map()
      this.source.set(undefined)
      return
    }
    const before = frame.type === 'all'
      ? []
      : [...this.known].filter(([path]) => !frame.paths.some(each => path === each || path.startsWith(`${each}/`)))
    this.known = new Map([...before, ...frame.entries])
    this.source.set(viewOf(directory, this.known))
  }
}
