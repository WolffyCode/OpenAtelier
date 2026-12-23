/**
 * The file plugin's public contract: its kind, the values a caller meets, and the service `ctx.editor`. Types and
 * constants only, so any package can `import type` it. A file tab comes into being through a conversation link or
 * {@link EditorService.open}: no grid, menu or 「+」 offers the kind (the owner's rule of 2026-12-21).
 *
 * Files are shown, not edited, for now. Saving is to come as a method of its own; what is here does not change for it.
 * @module @openatelier/component-editor/client/contract
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CardId, ComponentId } from '@openatelier/canvas/client/contract'
import type { FileType } from '@deepseek-ai/dsh-client-ui-primitives/client'

/** The file component kind. */
export const EDITOR_KIND = 'openatelier.editor'
/** The literal type of {@link EDITOR_KIND}. */
export type EditorKind = typeof EDITOR_KIND
/** `<package>#<name>`: the key the body slot `canvas.component.body` dispatches on. */
export const EDITOR_IMPLEMENTATION = '@openatelier/component-editor#file'
/** The service name of {@link EditorService}. */
export const EDITOR_SERVICE = 'editor'

/** What a file tab keeps, as the canvas records it. */
export interface EditorTabState {
  /** The file's absolute path on the computer the application runs on. */
  readonly path: string
}

/** How a tab stands with its file. */
export type EditorFileStatus =
  /** The computer has not answered for the file yet. */
  | 'loading'
  /** The file is there. */
  | 'ready'
  /** The file is gone, is no file, or cannot be reached; `failure` says which. */
  | 'failed'

/** Why a file cannot be shown. */
export interface EditorFailure {
  /** `missing`: nothing is at that path. `not-a-file`: a folder or something else is. `unavailable`: anything else. */
  readonly reason: 'missing' | 'not-a-file' | 'unavailable'
  /** The computer's own words, for a log. */
  readonly message: string
}

/** A file tab as it is now. */
export interface EditorSnapshot {
  readonly tabId: ComponentId
  readonly path: string
  /** The file's name, as the tab shows it. */
  readonly title: string
  /** What the file is, by its name: `markdown`, `pdf`, `image`, a programming language… */
  readonly type: FileType
  readonly status: EditorFileStatus
  /** Present only while `status` is `failed`. */
  readonly failure?: EditorFailure
}

/** Options of {@link EditorService.open}. */
export interface OpenFileOptions {
  /**
   * The file's absolute path. Repeated separators, `.` and `..` are settled first, so that two spellings of one path are
   * one file; symbolic links are not followed.
   */
  readonly path: string
  /** The line to show, counted from 1; a file already open goes to it. A file without lines ignores it. */
  readonly line?: number
  /** The open card, on the canvas shown, that takes the file when it is not open yet. */
  readonly cardId?: CardId
  /** Put a file that is not open yet in a new card beside the focused one, rather than among the files; `cardId` wins over it. */
  readonly inNewCard?: boolean
}

/** What {@link EditorService.open} came to. */
export type OpenFileResult =
  /** `opened`: a new tab. `revealed`: the tab that already showed the file on this canvas. */
  | { readonly status: 'opened' | 'revealed'; readonly tabId: ComponentId; readonly cardId: CardId }
  | { readonly status: 'rejected'; readonly reason: OpenFileRefusal }

/** Why {@link EditorService.open} opened nothing. */
export type OpenFileRefusal =
  /** `path` is not absolute. */
  | 'relative-path'
  /** `line` is not a whole number from 1 up. */
  | 'invalid-line'
  /** The canvas did not take the tab: `cardId` names no open card of the canvas shown, or the canvas takes none now. */
  | 'no-card'

/** `ctx.editor`: the files open on the canvas. */
export interface EditorService {
  /**
   * Show a file. A file already open on the canvas shown is brought forward, never opened twice. Otherwise it becomes a
   * new tab: of `cardId` when given, else of the card with files used last, else of a new card beside the focused one.
   * Whether the file is there is not asked first: a tab whose file is gone says so.
   * @param options - the file, the line and the card.
   * @returns the tab and its card, or why nothing opened.
   */
  open(options: OpenFileOptions): Promise<OpenFileResult>
  /**
   * Navigate a tab just placed or revealed by the canvas.
   * @param tabId - the chosen file tab.
   * @param line - one-based line to show.
   */
  goTo(tabId: ComponentId, line: number): void
  /**
   * A file tab as it is now.
   * @param tabId - the tab.
   * @returns its snapshot; undefined while no file tab of that id is on the canvas shown.
   */
  getSnapshot(tabId: ComponentId): EditorSnapshot | undefined
  /**
   * Hear of each change of a tab's snapshot, its coming and its going included.
   * @param tabId - the tab; one that is not there yet counts once it comes.
   * @param listener - called after each change.
   * @returns the release.
   */
  subscribe(tabId: ComponentId, listener: () => void): () => void
  /**
   * The file in front: the one shown by the card with files used last on the canvas shown. Undefined without one.
   */
  readonly current: HostObservable<EditorSnapshot | undefined>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The files open on the canvas, provided by `@openatelier/component-editor`. */
    editor: EditorService
  }
}
