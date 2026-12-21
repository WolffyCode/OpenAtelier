/**
 * The model of one file tab, behind `ctx.editor` and behind the tab's body. It lives as long as the tab: the body comes
 * and goes with what is in sight, while the session goes on watching the file, keeps the line last asked for, and holds
 * the lifetime the document preview keeps its reading position by.
 * @module
 */
import { classifyFileType } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { WorkspaceFileStat } from '@deepseek-ai/dsh-api-workspace-files/types'
import type { Resources, ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { directoryPlace, HOME_DIRECTORY } from '@deepseek-ai/dsh-session/directory-place'
import { sessionFileAddress, workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import type { ComponentId } from '@openatelier/canvas/client/contract'
import { ValueSource } from '@openatelier/canvas/client/observable'
import type { TabSession } from '@openatelier/canvas/client/tab-sessions'
import type { EditorFailure, EditorSnapshot, EditorTabState } from '../contract.ts'

/** Where a tab was last asked to go. */
export interface FileNavigation {
  /** The line asked for; undefined when only the file was. */
  readonly line: number | undefined
  /** Grows with each request, so that the same line asked for again is gone to again. */
  readonly revision: number
}

/** The slice of the resource model a session follows its file through. */
export type FileResources = Pick<Resources, 'source'>

/**
 * The address the file service reads a file by. A file of the canvas belongs to no conversation; its path is absolute,
 * so the folder the address names as its owner only says that much, and the home folder is always there to be named.
 * @param path - the file's absolute path.
 * @returns the address.
 */
export function addressOf(path: string): string {
  return sessionFileAddress(directoryPlace(HOME_DIRECTORY), path)
}

function failureOf(failure: NonNullable<ResourceSnapshot<unknown>['failure']>): EditorFailure {
  if (failure.code === 'workspace-file/not-found') return { reason: 'missing', message: failure.message }
  if (failure.code === 'workspace-file/not-regular-file') return { reason: 'not-a-file', message: failure.message }
  return { reason: 'unavailable', message: failure.message }
}

function sameSnapshot(left: EditorSnapshot, right: EditorSnapshot): boolean {
  return left.status === right.status && left.failure?.reason === right.failure?.reason
    && left.failure?.message === right.failure?.message
}

/** One file tab's model. */
export class EditorSession implements TabSession {
  /** The address the preview draws. */
  readonly address: string
  /** The file as it is now. */
  readonly snapshot: HostObservable<EditorSnapshot>
  /** The line last asked for. */
  readonly navigation: HostObservable<FileNavigation>
  /** Ends with the tab: what the preview keeps for the tab goes then. */
  readonly signal: AbortSignal
  private readonly lifetime = new AbortController()
  private readonly file: ValueSource<EditorSnapshot>
  private readonly asked = new ValueSource<FileNavigation>({ line: undefined, revision: 0 })
  private readonly stopWatching: () => void

  /**
   * @param tabId - the tab.
   * @param state - its record.
   * @param resources - the live metadata of files.
   */
  constructor(readonly tabId: ComponentId, state: EditorTabState, resources: FileResources) {
    this.address = addressOf(state.path)
    this.signal = this.lifetime.signal
    this.navigation = this.asked
    const title = workspaceTitleOf(state.path)
    const source = resources.source(this.address)
    const read = (): EditorSnapshot => {
      const { status, failure } = source.getSnapshot() as ResourceSnapshot<WorkspaceFileStat>
      const facts = { tabId, path: state.path, title, type: classifyFileType(title) }
      if (failure !== undefined) return { ...facts, status: 'failed', failure: failureOf(failure) }
      return { ...facts, status: status === 'live' ? 'ready' : 'loading' }
    }
    this.file = new ValueSource(read(), sameSnapshot)
    this.snapshot = this.file
    this.stopWatching = source.subscribe(() => { this.file.set(read()) })
  }

  /**
   * Go to a line, or only take note that the file was asked for again.
   * @param line - the line, counted from 1; undefined leaves the reader where they are.
   */
  goTo(line: number | undefined): void {
    if (line === undefined) return
    this.asked.set({ line, revision: this.asked.getSnapshot().revision + 1 })
  }

  /** The tab is gone. */
  dispose(): void {
    this.stopWatching()
    this.lifetime.abort()
  }
}
