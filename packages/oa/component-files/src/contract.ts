/**
 * The file tree plugin's public contract: its kind, the values a caller meets, and the service `ctx.files`. Types and
 * constants only, so any package can `import type` it.
 * @module @openatelier/component-files/client/contract
 */
import type { CardId, ComponentId } from '@openatelier/canvas/client/contract'

/** The file tree component kind. */
export const FILES_KIND = 'openatelier.files'
/** The literal type of {@link FILES_KIND}. */
export type FilesKind = typeof FILES_KIND
/** `<package>#<name>`: the key the body slot `canvas.component.body` dispatches on. */
export const FILES_IMPLEMENTATION = '@openatelier/component-files#tree'
/** The service name of {@link FilesService}. */
export const FILES_SERVICE = 'files'

/** What a file tree tab keeps, as the canvas records it. */
export interface FilesTabState {
  /** The directory's absolute path on the computer the application runs on; absent until one is chosen. */
  readonly directory?: string
  /** What the user changed for this tab. */
  readonly view?: Partial<FilesView>
  /** The folders open in {@link directory}, by absolute path; at most {@link EXPANDED_KEPT}. */
  readonly expanded?: readonly string[]
  /** {@link directory} itself is closed, so that its row is all there is. */
  readonly isRootClosed?: true
  /** Where the tree is scrolled to, in pixels. */
  readonly scrollTop?: number
}

/** How a tab shows its folders. */
export interface FilesView {
  /** What the entries of a folder are ordered by; `type` is the extension, `modified` puts the newest first. */
  readonly sortBy: 'name' | 'type' | 'modified'
  readonly isReversed: boolean
  readonly foldersFirst: boolean
  /** Whether names in upper and lower case are ordered together, or those beginning with one of them first. */
  readonly letterCase: 'mixed' | 'upper' | 'lower'
  /** Whether folders that hold nothing but the next are one row. */
  readonly isCompact: boolean
  /** Whether files are listed under others, as a test under what it tests. */
  readonly isNested: boolean
  /** Whether names are colored by how they differ from the last Git commit. */
  readonly isGitShown: boolean
  /** Whether what a `.gitignore` leaves out is listed. */
  readonly isIgnoredShown: boolean
  /** Whether the tree goes to the file that comes in front among the files of its links. */
  readonly isFollowing: boolean
}

/** What a tab shows its folders like until the user changes it, there or for every tab in the settings. */
export const DEFAULT_VIEW: FilesView = {
  sortBy: 'name', isReversed: false, foldersFirst: true, letterCase: 'mixed', isCompact: true, isNested: false, isGitShown: true,
  isIgnoredShown: true, isFollowing: true,
}
/** How many open folders a tab remembers over a restart. */
export const EXPANDED_KEPT = 500

/** A file tree tab as it is now. */
export interface FilesSnapshot {
  readonly tabId: ComponentId
  /** The absolute path of the directory it shows; undefined until one is chosen. */
  readonly directory: string | undefined
}

/** Options of {@link FilesService.open}. */
export interface OpenFilesOptions {
  /** The absolute path of the directory to show; without it the tab opens empty and asks for one. */
  readonly directory?: string
  /** The open card, on the canvas shown, that takes the tab; without it a new card opens beside the focused one. */
  readonly cardId?: CardId
}

/** What {@link FilesService.open} came to. */
export type OpenFilesResult =
  | { readonly status: 'opened'; readonly tabId: ComponentId; readonly cardId: CardId }
  | {
    readonly status: 'rejected'
    /**
     * `relative-directory`: `directory` is not absolute. `no-card`: `cardId` names no open card of the canvas shown, or
     * the canvas takes none now.
     */
    readonly reason: 'relative-directory' | 'no-card'
  }

/** Options of {@link FilesService.locate}. */
export interface LocateOptions {
  /** The absolute path of the file or folder to show. */
  readonly path: string
  /** The tab it is asked for from: a tree of the same links goes before another, and a new one opens beside its card. */
  readonly from?: ComponentId
}

/** What {@link FilesService.locate} came to. */
export type LocateResult =
  /** `revealed`: in a tree that was there. `opened`: in a new one, of the folder it is in. */
  | { readonly status: 'revealed' | 'opened'; readonly tabId: ComponentId; readonly cardId: CardId }
  /** `relative-path`: `path` is not absolute. `no-card`: the canvas takes no card now. */
  | { readonly status: 'rejected'; readonly reason: 'relative-path' | 'no-card' }

/** What {@link FilesService.setDirectory} came to. */
export type SetDirectoryResult =
  | { readonly status: 'changed' }
  | {
    readonly status: 'rejected'
    /**
     * `relative-directory`: the path is not absolute. `no-tab`: no file tree tab of that id is on the canvas shown.
     * `not-saved`: the change could not be recorded, and the tab stays where it was.
     */
    readonly reason: 'relative-directory' | 'no-tab' | 'not-saved'
  }

/** `ctx.files`: the file trees on the canvas. */
export interface FilesService {
  /**
   * Open a file tree in a new tab. Whether the directory is there is not asked first: a tree that cannot be listed says so.
   * @param options - the directory and the card.
   * @returns the tab and its card, or why nothing opened.
   */
  open(options?: OpenFilesOptions): Promise<OpenFilesResult>
  /**
   * Show where a file or a folder is: bring forward a tree whose directory it is in, open the folders on the way and select
   * it. Without such a tree on the canvas shown, one opens beside.
   * @param options - the entry, and the tab it is asked for from.
   * @returns the tree's tab and card, or why nothing showed.
   */
  locate(options: LocateOptions): Promise<LocateResult>
  /**
   * Show another directory in a tab, whether or not its card is in sight.
   * @param tabId - the tab.
   * @param directory - the directory's absolute path.
   * @returns that it changed, or why not.
   */
  setDirectory(tabId: ComponentId, directory: string): Promise<SetDirectoryResult>
  /**
   * A file tree tab as it is now.
   * @param tabId - the tab.
   * @returns its snapshot; undefined while no file tree tab of that id is on the canvas shown.
   */
  getSnapshot(tabId: ComponentId): FilesSnapshot | undefined
  /**
   * Hear of each change of a tab's snapshot, its coming and its going included.
   * @param tabId - the tab; one that is not there yet counts once it comes.
   * @param listener - called after each change.
   * @returns the release.
   */
  subscribe(tabId: ComponentId, listener: () => void): () => void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The file trees on the canvas, provided by `@openatelier/component-files`. */
    files: FilesService
  }
}
