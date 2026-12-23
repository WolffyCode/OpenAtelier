/**
 * The file tree's view state, one record per right-Sidebar pane: which
 * directories are expanded, what each loaded level contains, how the
 * navigator is shown, and the pane's search. A Slot-standard exclusive store
 * (one instance per Session) keyed by pane, so every file tab of a pane draws
 * the same tree; the face decides when a pane's record is forgotten
 * (`FilesInjected.attach`). Beside it live pure reads shared by the face and
 * the drawings: path keys, where a tab's file sits in the listed tree, and the
 * navigator's geometry.
 */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { RemoteFailure } from '@deepseek-ai/dsh-api-remotes/client'
import type { PaneId } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import type { WorkspaceDirectoryEntry, WorkspaceDirectoryOrder } from '@deepseek-ai/dsh-api-workspace-files/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { isAbsoluteWorkspacePath, parseFileAddress, relativePathUnder } from '@deepseek-ai/dsh-util-workspace-path'
import type { TreeReveal } from './FileTree.tsx'
import type { FoundShape, NameRanges } from './search-tree.ts'
import { NO_SELECTION, type TreeSelection } from './tree-selection.ts'

/** The navigator's width before a pane has a preference, in CSS pixels. */
export const DEFAULT_NAVIGATOR_WIDTH = 260

/** The narrowest navigator, when the row has room for it. */
const NAVIGATOR_MINIMUM = 180
/** What a navigator floating over the row leaves of it uncovered. */
const ROW_REMAINDER = 120
/**
 * The row width from which a preview's navigator takes its width from the
 * body instead of floating over it. Fixed, so resizing the tree never moves
 * the navigator between the two layouts.
 */
export const PUSH_FROM = 560
/** The body width a navigator that takes its width from the body leaves. */
const PREVIEW_MINIMUM = 320
/** The navigator card's left plus right margin in that layout (FilesBody.module.css `.push`). */
const PUSH_MARGINS = 16

/**
 * Fit the navigator to the row it shares with the preview. In a row at least
 * `PUSH_FROM` wide the navigator sits beside the body, so it is at most the
 * row less its card's margins and `PREVIEW_MINIMUM`; in a narrower row it
 * floats over the body and is at most the row less `ROW_REMAINDER`.
 * @param available - the row's width in CSS pixels; `undefined` before it is measured.
 * @param width - the pane's width preference.
 * @returns the resize bounds and the width drawn.
 */
export function navigatorGeometry(available: number | undefined, width: number): {
  readonly minimum: number
  readonly maximum: number
  readonly width: number
} {
  // Unmeasured, the preference is drawn as asked until the row reports its width.
  if (available === undefined) {
    const drawn = Math.max(NAVIGATOR_MINIMUM, width)
    return { minimum: NAVIGATOR_MINIMUM, maximum: drawn, width: drawn }
  }
  const maximum = Math.max(0, available - (available >= PUSH_FROM ? PUSH_MARGINS + PREVIEW_MINIMUM : ROW_REMAINDER))
  const minimum = Math.min(NAVIGATOR_MINIMUM, maximum)
  return { minimum, maximum, width: Math.min(Math.max(minimum, width), maximum) }
}

/**
 * One directory's contents, as one expanded level of the tree.
 *
 * The endpoint's listing also names the directory as a workspace-relative path;
 * the tree keys every level by absolute path instead, so the adapter drops it.
 */
export interface DirLevel {
  /** The directory's entries, in the order they were listed in. */
  readonly entries: readonly WorkspaceDirectoryEntry[]
  /** The order they were asked for in, and so are in; without it their order means nothing. */
  readonly order?: WorkspaceDirectoryOrder | undefined
  /** The listing's first page alone; the rest is on its way. */
  readonly isPartial?: true
}

/**
 * What one directory level is doing right now. A `loading` level marked `isSlow`
 * is worth a line that says so. A `ready` level marked
 * `refreshing` keeps its last listing until the next one settles: the listing
 * in flight, or, once its directory opens again, the first listing there. An
 * entry missing from it is not yet known to be absent. A directory whose
 * listing fails also clears the mark on every level below it, which it does
 * not list.
 */
export type LevelState =
  | { readonly kind: 'loading'; readonly isSlow?: true }
  | { readonly kind: 'ready'; readonly level: DirLevel; readonly failure?: RemoteFailure; readonly refreshing?: true }
  | { readonly kind: 'failed'; readonly failure: RemoteFailure }

/**
 * One pane's tree: its root, the levels it has asked for, and what is open.
 *
 * Every path here is absolute: the root is the session's working directory as
 * the Host reports it, and a child is the parent joined with the entry name.
 */
export interface FilesTreeState {
  autoRefresh: boolean
  /** Absolute path of the workspace root this tree is rooted at. */
  root: string
  /** Level state by absolute directory path; a path absent here was never asked for. */
  levels: Record<string, LevelState>
  /** Expanded absolute directory paths, root included while it is open; only a tree that draws its root's row closes it. */
  expanded: string[]
  /** Absolute paths of the files whose own files are shown under them. */
  openNests?: string[]
}

/**
 * What a search found so far, as the pane draws it instead of the tree, or why
 * the Host could not search.
 */
export type FilesSearchResult =
  | {
    readonly kind: 'found'
    /** Tells one search's results from another's; the same while they grow, and when files changed and they are found again. */
    readonly series: number
    /** The trimmed query the search answers, which the rows highlight. */
    readonly query: string
    /** The matches as a tree. */
    readonly tree: FoundTreeState
    /** How many entries are drawn. */
    readonly count: number
    /** How many matched, those not returned included. */
    readonly total: number
    /** More entries matched than the Host returns, so only the best `count` are drawn. */
    readonly truncated: boolean
    /** How many files were searched, when the workspace has more than the Host lists. */
    readonly searchedFirst?: number
    /** A directory could not be read, so part of the workspace was not searched. */
    readonly incomplete: boolean
    /** Whether the search was asked to leave out hidden entries; it does not say that any were. */
    readonly hiddenLeftOut: boolean
    /** Whether the search was given at least one enabled exclusion rule; it does not say that a rule matched. */
    readonly excluded: boolean
    /** Whether the search was asked to respect ignore files; it does not say that one ignored anything. */
    readonly ignored: boolean
  }
  | {
    readonly kind: 'failed'
    /** The trimmed query the failed search asked for. */
    readonly query: string
    /** Why the Host could not search. */
    readonly failure: RemoteFailure
  }

/** What a search found, as a tree whose directories are all open but those the reader put away. */
export interface FoundTreeState {
  /** Absolute path of the directory searched. */
  readonly root: string
  readonly shape: FoundShape
  /** Tree keys of the directories put away. */
  collapsed: string[]
}

/** One entry a search returned, by its key in the tree. */
export interface FoundEntry {
  readonly path: string
  readonly type: WorkspaceDirectoryEntry['type']
  /** What of its name matched, when the Host says so. */
  readonly ranges?: NameRanges
}

/** One pane's search while its query is not blank. */
export interface FilesSearchState {
  /** A search is running, and what is drawn is what it found so far, or the last one's result until it finds something. */
  readonly pending: boolean
  /** What is drawn; `undefined` until the pane's first search finds something or ends. */
  readonly result: FilesSearchResult | undefined
}

/** One pane's navigator: whether and how wide it is shown, its tree once started, and its search. */
export interface FilesPaneState {
  /**
   * Whether a preview's navigator is shown; `undefined`, hidden, until the
   * pane's first choice. The `files` page shows its tree regardless.
   */
  open: boolean | undefined
  /** The reader's width preference in CSS pixels; the navigator clamps it to the room it has. */
  width: number
  /** The tree, listed once the navigator is first shown. */
  tree: FilesTreeState | undefined
  /** Which rows are selected, of the tree or of the search results in its place, and where the keyboard is. */
  selection: TreeSelection
  /** The row last asked to be brought into sight. */
  reveal: TreeReveal | undefined
  /** The search field's text, as typed; not persisted. */
  query: string
  /** Whether the files page draws its search bar; hiding it retains the query and results. */
  searchBarOpen: boolean
  /** The pane's search, which the navigator draws instead of the tree; `undefined` while the query is blank. */
  search: FilesSearchState | undefined
}

/** Every pane's navigator, keyed by pane id. */
export interface FilesState {
  byPane: Record<PaneId, FilesPaneState>
}

/**
 * The absolute path of one child entry.
 *
 * Joined with `/` whatever the parent's separators: the Host resolves mixed
 * separators, and the tree only needs a stable key.
 * @param parent - absolute path of the listed directory.
 * @param name - the entry's basename.
 * @returns the child's absolute path.
 */
export function childPath(parent: string, name: string): string {
  return `${parent.replace(/[/\\]+$/, '')}/${name}`
}

/** Where a file sits in the listed tree. */
export interface TreeFileLocation {
  /** Listed ancestor directories, outermost first, with the parent each is listed under. */
  readonly ancestors: readonly { readonly parent: string; readonly path: string }[]
  /** The file's tree key, once every level on the way is listed and holds it. */
  readonly current: string | undefined
  /** A level on the way is still being listed, or is listed again and lacks the next name. */
  readonly pending: boolean
}

/**
 * Whether a root is a Windows drive or UNC path, in either separator spelling,
 * where names compare regardless of case.
 * @param root - the tree's root, or a prefix built from it.
 * @returns `true` for a drive letter followed by a separator, or a leading double separator.
 */
function windowsRoot(root: string): boolean {
  const path = root.replace(/\\/g, '/')
  return /^[A-Za-z]:\//.test(path) || path.startsWith('//')
}

/**
 * Walk the listed levels to a workspace-relative path, keeping the listing's
 * spelling of each name; a Windows root also matches names regardless of case.
 * @param tree - the pane's tree.
 * @param relativePath - the path under the tree's root, `/`-separated.
 * @param last - what the last segment may name: a file only, or the directory a
 *   reveal walks to as well, which joins the ancestors so it is expanded.
 * @returns the ancestors found so far, the path's tree key, and whether a level is pending.
 */
export function locateFile(tree: FilesTreeState, relativePath: string, last: 'file' | 'any' = 'file'): TreeFileLocation {
  return locateIn(tree.root, path => tree.levels[path], relativePath, last)
}

/**
 * As {@link locateFile}, in whatever knows its levels by path.
 * @param root - the tree's root.
 * @param levelAt - the level of a directory by its absolute path.
 * @param relativePath - the path under the root, `/`-separated.
 * @param last - what the last segment may name.
 * @returns the location.
 */
export function locateIn(
  root: string, levelAt: (path: string) => LevelState | undefined, relativePath: string, last: 'file' | 'any',
): TreeFileLocation {
  const caseless = windowsRoot(root)
  const parts = relativePath.split('/')
  const ancestors: { parent: string; path: string }[] = []
  let parent = root
  for (const [index, part] of parts.entries()) {
    const level = levelAt(parent)
    if (level?.kind !== 'ready') return { ancestors, current: undefined, pending: level === undefined || level.kind === 'loading' }
    const final = index === parts.length - 1
    const candidates = level.level.entries.filter(entry => (
      final ? last === 'any' || entry.type === 'file' : entry.type === 'directory'
    ))
    const entry = candidates.find(candidate => candidate.name === part)
      ?? (caseless ? candidates.find(candidate => candidate.name.toLowerCase() === part.toLowerCase()) : undefined)
    if (entry === undefined) return { ancestors, current: undefined, pending: level.refreshing === true }
    const path = childPath(parent, entry.name)
    if (entry.type === 'directory') ancestors.push({ parent, path })
    parent = path
  }
  return { ancestors, current: parent, pending: false }
}

/**
 * The workspace-relative path of the file a tab shows, when it is a file of
 * this Session under the tree's root; dot segments are not resolved here. An
 * absolute path is under a Windows drive or UNC root regardless of case and
 * separator spelling, and under a POSIX root only with the root's exact case.
 * @param address - the tab's content address.
 * @param sessionId - the Session the tree lists.
 * @param root - the tree's root.
 * @returns the `/`-separated relative path, or `undefined` for anything else.
 */
export function relativeFileOf(address: string, sessionId: SessionId, root: string): string | undefined {
  const file = parseFileAddress(address)
  if (file?.scope !== 'session' || file.sessionId !== sessionId) return undefined
  const path = file.path.replace(/\\/g, '/')
  const normalized = isAbsoluteWorkspacePath(path) ? relativePathUnder(root, path) : path
  if (normalized === undefined || normalized === '' || isAbsoluteWorkspacePath(normalized)) return undefined
  return normalized.split('/').some(part => part === '' || part === '.' || part === '..') ? undefined : normalized
}

/**
 * One pane's record, created by its first write.
 * @param state - the draft.
 * @param paneId - the pane being written.
 * @returns the pane's record.
 */
function pane(state: FilesState, paneId: PaneId): FilesPaneState {
  state.byPane[paneId] ??= {
    open: undefined, width: DEFAULT_NAVIGATOR_WIDTH, tree: undefined, selection: NO_SELECTION, reveal: undefined, query: '', searchBarOpen: false,
    search: undefined,
  }
  return state.byPane[paneId]
}

/**
 * One pane's tree, which every writer after `start` relies on: the face only
 * dispatches while it holds the pane's records, and `forget` runs as it drops them.
 * @param state - the draft.
 * @param paneId - the pane being written.
 * @returns the pane's tree.
 */
function tree(state: FilesState, paneId: PaneId): FilesTreeState {
  const started = state.byPane[paneId]?.tree
  if (started === undefined) throw new Error(`ui-sidebar-files: no tree for pane "${paneId}"`)
  return started
}

/** What a tree has open from the start. */
export interface StartingPlace {
  /** Directories below the root, absolute paths. */
  readonly expanded?: readonly string[] | undefined
  /** The root itself is closed, and is not read until it opens. */
  readonly isRootClosed?: boolean | undefined
}

/** The tree store's write set; every action names the pane it writes. */
type FilesActions = {
  autoRefresh: (draft: FilesState, paneId: PaneId, enabled: boolean) => void
  start: (draft: FilesState, paneId: PaneId, root: string, place?: StartingPlace) => void
  loading: (draft: FilesState, paneId: PaneId, path: string) => void
  slow: (draft: FilesState, paneId: PaneId, path: string) => void
  loaded: (draft: FilesState, paneId: PaneId, path: string, level: DirLevel) => void
  failed: (draft: FilesState, paneId: PaneId, path: string, failure: RemoteFailure) => void
  toggled: (draft: FilesState, paneId: PaneId, paths: readonly string[], isExpanding: boolean) => void
  nestToggled: (draft: FilesState, paneId: PaneId, path: string, isOpening: boolean) => void
  collapsedAll: (draft: FilesState, paneId: PaneId) => void
  selected: (draft: FilesState, paneId: PaneId, selection: TreeSelection) => void
  revealAsked: (draft: FilesState, paneId: PaneId, reveal: TreeReveal) => void
  shown: (draft: FilesState, paneId: PaneId, open: boolean) => void
  searchBarShown: (draft: FilesState, paneId: PaneId, open: boolean) => void
  resized: (draft: FilesState, paneId: PaneId, width: number) => void
  forget: (draft: FilesState, paneId: PaneId) => void
  queried: (draft: FilesState, paneId: PaneId, query: string) => void
  searching: (draft: FilesState, paneId: PaneId) => void
  searched: (draft: FilesState, paneId: PaneId, result: FilesSearchResult, isPending?: boolean) => void
  searchToggled: (draft: FilesState, paneId: PaneId, path: string) => void
}

/**
 * Declare the file tree's store.
 *
 * A factory rather than a shared handle: the registration declares it as an
 * exclusive store, so the framework mints one instance per session.
 * @returns the store handle to declare on the registration.
 */
export function createFilesStore(): EngineStoreHandle<FilesState, FilesActions> {
  return defineStore({
    init: (): FilesState => ({ byPane: {} }),
    actions: {
      autoRefresh: (d, paneId: PaneId, enabled: boolean) => { tree(d, paneId).autoRefresh = enabled },
      /**
       * Seed one pane's tree at its workspace root, with the root expanded unless it was closed.
       * @param d - draft state.
       * @param paneId - the pane being drawn.
       * @param root - absolute path of the workspace root.
       * @param place - what to have open from the start: the root itself unless it says otherwise, and directories below it.
       */
      start: (d, paneId: PaneId, root: string, { expanded = [], isRootClosed = false }: StartingPlace = {}) => {
        const started = pane(d, paneId)
        started.tree = { root, levels: {}, expanded: isRootClosed ? [...expanded] : [root, ...expanded], autoRefresh: true }
        started.selection = NO_SELECTION
        started.reveal = undefined
      },
      /**
       * Mark one directory as being listed; a listed level keeps its entries and is marked refreshing.
       * @param d - draft state.
       * @param paneId - the pane being drawn.
       * @param path - absolute directory path.
       */
      loading: (d, paneId: PaneId, path: string) => {
        const state = tree(d, paneId)
        const level = state.levels[path]
        if (level?.kind !== 'ready') state.levels[path] = { kind: 'loading' }
        else if (level.refreshing !== true) state.levels[path] = { ...level, refreshing: true }
      },
      /**
       * Mark one directory's first listing as taking long.
       * @param d - draft state.
       * @param paneId - the pane being drawn.
       * @param path - absolute directory path.
       */
      slow: (d, paneId: PaneId, path: string) => {
        const state = tree(d, paneId)
        if (state.levels[path]?.kind === 'loading') state.levels[path] = { kind: 'loading', isSlow: true }
      },
      /**
       * Record one directory's contents.
       * @param d - draft state.
       * @param paneId - the pane being drawn.
       * @param path - absolute directory path.
       * @param level - the listing to show under it.
       */
      loaded: (d, paneId: PaneId, path: string, level: DirLevel) => {
        const state = tree(d, paneId)
        const previous = state.levels[path]
        if (previous?.kind === 'ready') {
          const directories = new Set(level.entries.filter(entry => entry.type === 'directory').map(entry => entry.name))
          for (const entry of previous.level.entries) {
            if (entry.type !== 'directory' || directories.has(entry.name)) continue
            const removed = childPath(path, entry.name)
            state.expanded = state.expanded.filter(value => value !== removed && !value.startsWith(`${removed}/`))
            state.levels = Object.fromEntries(Object.entries(state.levels)
              .filter(([key]) => key !== removed && !key.startsWith(`${removed}/`)))
          }
        }
        state.levels[path] = { kind: 'ready', level }
      },
      /**
       * Record why one directory could not be listed, and end the refresh of the levels below it.
       * @param d - draft state.
       * @param paneId - the pane being drawn.
       * @param path - absolute directory path.
       * @param failure - the settled Remote failure.
       */
      failed: (d, paneId: PaneId, path: string, failure: RemoteFailure) => {
        const state = tree(d, paneId)
        const level = state.levels[path]
        state.levels[path] = level?.kind === 'ready'
          ? { kind: 'ready', level: level.level, failure }
          : { kind: 'failed', failure }
        // A directory that failed to list lists none below it, so their kept listings are the latest known.
        const below = `${path.replace(/[/\\]+$/, '')}/`
        for (const [key, kept] of Object.entries(state.levels)) {
          if (!key.startsWith(below) || kept.kind !== 'ready' || kept.refreshing !== true) continue
          state.levels[key] = kept.failure === undefined
            ? { kind: 'ready', level: kept.level }
            : { kind: 'ready', level: kept.level, failure: kept.failure }
        }
      },
      /**
       * Open directories, or collapse them.
       *
       * A collapsed level keeps what it loaded, so reopening it draws at once.
       * @param d - draft state.
       * @param paneId - the pane being drawn.
       * @param paths - absolute directory paths: one, or those one row stands for.
       * @param isExpanding - whether they open.
       */
      toggled: (d, paneId: PaneId, paths: readonly string[], isExpanding: boolean) => {
        const state = tree(d, paneId)
        const others = state.expanded.filter(path => !paths.includes(path))
        state.expanded = isExpanding ? [...others, ...paths] : others
      },
      /**
       * Show the files listed under a file, or put them away.
       * @param d - draft state.
       * @param paneId - the pane being drawn.
       * @param path - the file's absolute path.
       * @param isOpening - which.
       */
      nestToggled: (d, paneId: PaneId, path: string, isOpening: boolean) => {
        const state = tree(d, paneId)
        const others = (state.openNests ?? []).filter(each => each !== path)
        state.openNests = isOpening ? [...others, path] : others
      },
      /**
       * Collapse every directory below the root.
       * @param d - draft state.
       * @param paneId - the pane being drawn.
       */
      collapsedAll: (d, paneId: PaneId) => {
        const state = tree(d, paneId)
        state.expanded = state.expanded.filter(path => path === state.root)
        delete state.openNests
      },
      /**
       * Record which rows are selected and where the keyboard is.
       * @param d - draft state.
       * @param paneId - the pane being drawn.
       * @param selection - the selection.
       */
      selected: (d, paneId: PaneId, selection: TreeSelection) => { pane(d, paneId).selection = selection },
      /**
       * Ask for a row to be brought into sight.
       * @param d - store draft.
       * @param paneId - pane holding the tree.
       * @param reveal - the row.
       */
      revealAsked: (d, paneId: PaneId, reveal: TreeReveal) => { pane(d, paneId).reveal = reveal },
      /**
       * Show or hide one pane's navigator.
       * @param d - draft state.
       * @param paneId - the pane being drawn.
       * @param open - whether the navigator is shown.
       */
      shown: (d, paneId: PaneId, open: boolean) => { pane(d, paneId).open = open },
      /**
       * Show or hide the files page's search bar without changing its search.
       * @param d - draft state.
       * @param paneId - the pane being drawn.
       * @param open - whether the search bar is shown.
       */
      searchBarShown: (d, paneId: PaneId, open: boolean) => { pane(d, paneId).searchBarOpen = open },
      /**
       * Record one pane's navigator width preference.
       * @param d - draft state.
       * @param paneId - the pane being drawn.
       * @param width - the preferred width, in CSS pixels.
       */
      resized: (d, paneId: PaneId, width: number) => { pane(d, paneId).width = width },
      /**
       * Forget one pane's navigator and tree.
       * @param d - draft state.
       * @param paneId - the pane whose records go.
       */
      forget: (d, paneId: PaneId) => {
        d.byPane = Object.fromEntries(Object.entries(d.byPane).filter(([id]) => id !== paneId))
      },
      /**
       * Record the search field's text. A blank query ends the search, and the
       * pane draws its tree again; otherwise the last result stays drawn until
       * the next is recorded.
       * @param d - draft state.
       * @param paneId - the pane being drawn.
       * @param query - the text as typed.
       */
      queried: (d, paneId: PaneId, query: string) => {
        const state = pane(d, paneId)
        state.query = query
        if (query.trim() === '') state.search = undefined
      },
      /**
       * Record that a search started, keeping the last result drawn; ignored while the query is blank.
       * @param d - draft state.
       * @param paneId - the pane being drawn.
       */
      searching: (d, paneId: PaneId) => {
        const state = d.byPane[paneId]
        const result = state?.search?.result
        if (state !== undefined && state.query.trim() !== '') {
          state.search = { pending: true, result: result?.kind === 'failed' ? undefined : result }
        }
      },
      /**
       * Record what a search found; ignored while the query is blank.
       * @param d - draft state.
       * @param paneId - the pane being drawn.
       * @param result - what the search found, or why it failed.
       * @param isPending - there may be more to come; the search has ended without it.
       */
      searched: (d, paneId: PaneId, result: FilesSearchResult, isPending = false) => {
        const state = d.byPane[paneId]
        if (state !== undefined && state.query.trim() !== '') state.search = { pending: isPending, result }
      },
      /**
       * Open a collapsed directory of the search's tree, or collapse an open
       * one; the listed tree's expansion stays as it was.
       * @param d - draft state.
       * @param paneId - the pane being drawn.
       * @param path - the directory's tree key.
       */
      searchToggled: (d, paneId: PaneId, path: string) => {
        const result = d.byPane[paneId]?.search?.result
        if (result?.kind !== 'found') return
        const { collapsed } = result.tree
        const at = collapsed.indexOf(path)
        if (at >= 0) collapsed.splice(at, 1)
        else collapsed.push(path)
      },
    },
  })
}

/** One Session's live instance of the tree's store, as the face reads and writes it. */
export type FilesStoreInstance = ReturnType<ReturnType<typeof createFilesStore>['create']>
