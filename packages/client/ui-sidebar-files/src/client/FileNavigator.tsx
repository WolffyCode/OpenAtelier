/**
 * One pane's workspace navigator: the search bar, the tree, and the edge that
 * resizes it. The `files` page draws it below its header; beside a preview the
 * preview's own header is the only one. Everything it shows lives in the store
 * and face, keyed by pane, so a remount on a tab switch or replacement draws it
 * unchanged, keyboard focus included when the tree held it. Its layout
 * follows `PUSH_FROM`, `FILL_BELOW`, and `FULLSCREEN_QUERY`; the package
 * README describes its behavior, search included.
 *
 * `NavigatorView` draws any tree it is handed. The Factory here hands it the
 * Session's; `FileBrowser.tsx` hands it a directory that belongs to none.
 */
import { selectSessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, ReactNode, RefObject } from 'react'
import clsx from 'clsx'
import type { RemoteFailure } from '@deepseek-ai/dsh-api-remotes/client'
import type { ContextMenuTriggerProps } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { PaneId, TabId } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import type { UseSidebarRightTabInfo } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { CommandEntry, FileTreeInput, RootRow, TreeEntry, TreeHandle } from './FileTree.tsx'
import type { FactoryComponentPropsOf, RenderFactorySlot, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  Button, IconCloseOutlineRegular, IconEyeOffOutlineRegular, IconEyeOutlineRegular, IconInfoOutlineRegular, IconSearchOutlineRegular,
  StateDot, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { fileAddressFor, relativeDirectoryUnder, resolveWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import type { FilesInjected, HoldOptions } from './face.ts'
import type {} from './FileBrowser.tsx'
import type { SidebarFilesKey } from './locales.ts'
import { SearchSettings } from './SearchSettings.tsx'
import { FindBar, type TreeFinding } from './FindBar.tsx'
import { defaultSearchPreferences, excludedBy, type ExclusionRule, type WorkspaceSearchPreferences } from './search-rules.ts'
import {
  DEFAULT_NAVIGATOR_WIDTH, PUSH_FROM, locateFile, locateIn, navigatorGeometry, relativeFileOf, type createFilesStore,
} from './store.ts'
import type { FilesSearchResult, FilesSearchState, FilesTreeState, FoundEntry, FoundTreeState, LevelState } from './store.ts'
import { failureLine, FoundLevelBuilder, parentOf, treeRootOf, workspaceDirectories, workspaceLevels, type ShownEntries } from './workspace-tree.ts'
import { DEFAULT_DIRECTORY_ORDER, entryOrder } from '@deepseek-ai/dsh-api-workspace-files/order'
import type { WorkspaceDirectoryOrder } from '@deepseek-ai/dsh-api-workspace-files/types'
import type { TreeOpening } from './tree-keys.ts'
import type { TreeLevel } from './tree-rows.ts'
import { NO_SELECTION } from './tree-selection.ts'
import { FILL_BELOW } from './navigator-layout.ts'
import css from './FilesBody.module.css'

/** What a navigator occurrence is drawn for. */
export interface FileNavigatorInput {
  /** The tab the navigator is drawn beside, and its pane. */
  readonly useTabInfo: UseSidebarRightTabInfo
  /** Drawn for the `files` page: always shown and filling the page. */
  readonly page: boolean
  /** Ask the containing plugin to open a file. @param address - the file's resource address. */
  readonly onOpen: (address: string) => void
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotFactoryMap {
    /**
     * One pane's workspace tree with its width and show/hide state. The host renders it as a direct child of
     * the content row it shares with the body and hides that row's other children while the root it renders
     * reports `data-files-navigator-mode="fill"`, or any mode in a viewport narrower than 768px.
     */
    'sidebar.files.navigator': {
      scope: 'session'
      props: FileNavigatorInput
      store: ReturnType<typeof createFilesStore>
      locale: 'sidebarFiles'
      inject: FilesInjected
    }
  }
}

/** The field and the choices of a tree that finds by name; the exclusion rules open below them. */
const FIND_BAR_HEIGHT = 70

/** One keyboard resize step. */
const RESIZE_STEP = 20

/**
 * How a preview's navigator shares its row with the body: beside it, taking
 * width from it (`push`); floating over its right part (`overlay`); or
 * covering the whole row (`fill`).
 */
type NavigatorMode = 'push' | 'overlay' | 'fill'

/**
 * The layout a preview's navigator takes in a row; `FULLSCREEN_QUERY` makes every layout fill in CSS.
 * @param rowWidth - the row's width measured by the face; `undefined` before it is measured.
 * @returns `overlay` until measured, then the layout for the width.
 */
function navigatorMode(rowWidth: number | undefined): NavigatorMode {
  if (rowWidth === undefined) return 'overlay'
  return rowWidth >= PUSH_FROM ? 'push' : rowWidth >= FILL_BELOW ? 'overlay' : 'fill'
}

/**
 * Why an empty result may still hide matches.
 * @param result - a settled search with no entries.
 * @returns the hint's key, or `undefined` when the search left nothing out.
 */
function emptyHint(result: SearchFilters): SidebarFilesKey | undefined {
  const { hiddenLeftOut: hidden, excluded, ignored } = result
  if (hidden && excluded) return ignored ? 'search.emptyHint.all' : 'search.emptyHint.both'
  if (hidden) return ignored ? 'search.emptyHint.hiddenIgnored' : 'search.emptyHint.hidden'
  if (excluded) return ignored ? 'search.emptyHint.excludedIgnored' : 'search.emptyHint.excluded'
  return ignored ? 'search.emptyHint.ignored' : undefined
}

/**
 * Move keyboard focus between the search field and the rows: ↓ from the field
 * enters the first row, and ↑ on the first row returns to the field. The tree
 * moves it from row to row and leaves the key alone at its ends. A key that
 * composes text in an input method stays where it is.
 * @param event - a key pressed in the navigator.
 */
function moveBetweenFieldAndRows(event: KeyboardEvent<HTMLElement>): void {
  if (event.defaultPrevented || event.nativeEvent.isComposing) return
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const field = event.currentTarget.querySelector<HTMLElement>('[data-files-search]')
  const firstRow = event.currentTarget.querySelector<HTMLElement>('[data-files-body] [data-files-path] > div > button')
  let next: HTMLElement | null = null
  if (event.key === 'ArrowDown' && event.target === field) next = firstRow
  if (event.key === 'ArrowUp' && event.target === firstRow) next = field
  if (next === null) return
  event.preventDefault()
  next.focus()
}

/** Which filters a search applied, and so which of them an empty result may owe its emptiness to. */
type SearchFilters = { readonly hiddenLeftOut: boolean; readonly excluded: boolean; readonly ignored: boolean }

/**
 * What the results area shows below a search's result tree: that nothing
 * matched, with an information button whose tooltip names the filters that
 * left entries out, that only the best matches are drawn, and that not every
 * file was searched.
 */
function SearchNotes({ result, t }: { result: Extract<FilesSearchResult, { kind: 'found' }>; t: TranslateNS<'sidebarFiles'> }): ReactNode {
  const hint = result.count > 0 ? undefined : emptyHint(result)
  return (
    <>
      {result.count === 0 && (
        <p className={clsx(css.note, css.emptyNote)} data-files-row="search-empty">
          <span>{t('search.empty')}</span>
          {hint !== undefined && (
            <Tooltip label={t(hint)} side="bottom" maxWidth={300} portal openOnClick>
              <Button variant="ghost" size="sm" className={css.infoButton} aria-label={t('search.emptyHint.label')} data-files-search-hint>
                <IconInfoOutlineRegular size={11} aria-hidden="true" />
              </Button>
            </Tooltip>
          )}
        </p>
      )}
      {result.truncated && (
        <p className={css.note} data-files-row="search-truncated">{t('search.truncated', { count: String(result.count) })}</p>
      )}
      {result.searchedFirst !== undefined && (
        <p className={css.note} data-files-row="search-cut">{t('search.searchedFirst', { count: String(result.searchedFirst) })}</p>
      )}
      {result.incomplete && <p className={css.note} data-files-row="search-incomplete">{t('search.incomplete')}</p>}
    </>
  )
}

/**
 * What the results area shows for a search the Host could not run: why, and a control that runs it again.
 * @param props.failure - the failed search's Remote failure.
 * @param props.onRetry - runs the search again.
 * @param props.t - namespace-bound translate.
 * @returns the notice.
 */
function SearchFailure({ failure, onRetry, t }: {
  readonly failure: RemoteFailure
  readonly onRetry: () => void
  readonly t: TranslateNS<'sidebarFiles'>
}): ReactNode {
  return (
    <div className={css.searchFailure} data-files-row="search-failed">
      <p className={css.note} role="alert">{t('search.failed', { message: failureLine(t, failure) })}</p>
      <Button variant="outline" size="sm" className={css.searchRetry} data-files-search-retry onClick={onRetry}>{t('search.retry')}</Button>
    </div>
  )
}

const NO_LEVELS: ReadonlyMap<string, TreeLevel> = new Map()

/** A tree nothing is known of yet. */
function unlistedTree(root: string, isRootClosed: boolean): FilesTreeState {
  return { root, levels: {}, expanded: isRootClosed ? [] : [root], autoRefresh: true }
}

/** The open directories of a tree by the keys their rows have. */
function treeKeysOf({ root, expanded }: Pick<FilesTreeState, 'root' | 'expanded'>): readonly string[] {
  const rootKey = treeRootOf(root)
  return rootKey === root ? expanded : expanded.map(path => path === root ? rootKey : path)
}

/** One tree view the navigator hands the factory, before the occurrence's own entries and current row are known. */
type TreeViewInput = Omit<FileTreeInput, 'levels' | 'directories' | 'highlight' | 'marks' | 'markedInside' | 'current' | 'currentRef'>

/** The same view of what a search found. */
type ResultViewInput = TreeViewInput & Required<Pick<FileTreeInput, 'levels' | 'results'>>

const NOTHING_LISTED: readonly string[] = []

/** The key of the file or directory a tab marks, when a search found it. */
function locateFound({ root, shape }: FoundTreeState, relativePath: string, last: 'file' | 'any'): string | undefined {
  const levelAt = (path: string): LevelState | undefined => {
    const level = shape.levels.get(path === root ? treeRootOf(root) : path)
    if (level === undefined) return undefined
    return { kind: 'ready', level: { entries: level.entries.map(({ name, meta }) => ({ name, type: meta?.kind ?? 'other' })) } }
  }
  return locateIn(root, levelAt, relativePath, last).current
}

/**
 * What the navigator draws below its search bar: the tree, one search's matches, or that search's failure.
 * @param props - the tree view, the pane's search state, the factory and translate seats.
 * @returns the drawn body, or nothing while a shown search has not reported yet.
 */
function NavigatorBody({
  tree, levels, directories, current, search, result, found, resultView,
  resultCurrent, currentRef, onRetry, renderFactorySlot, t, marks, markedInside, isFinding,
}: {
  /** Where the entries that were found matched, and how many are in each directory. */
  readonly marks: FileTreeInput['marks']
  readonly markedInside: FileTreeInput['markedInside']
  /** The search bar says what came of the search. */
  readonly isFinding: boolean
  readonly tree: TreeViewInput
  readonly levels: NonNullable<FileTreeInput['levels']>
  readonly directories: FileTreeInput['directories']
  readonly current: string | undefined
  readonly search: FilesSearchState | undefined
  readonly result: FilesSearchResult | undefined
  readonly found: Extract<FilesSearchResult, { kind: 'found' }> | undefined
  readonly resultView: ResultViewInput | undefined
  readonly resultCurrent: string | undefined
  readonly currentRef: (row: HTMLElement | null) => void
  readonly onRetry: () => void
  readonly renderFactorySlot: RenderFactorySlot
  readonly t: TranslateNS<'sidebarFiles'>
}) {
  const resultInput = (): FileTreeInput | undefined => {
    if (resultView !== undefined && found !== undefined) {
      return {
        ...resultView,
        ...marks === undefined ? { highlight: found.query } : { marks },
        current: resultCurrent, currentRef,
      }
    }
    // The root's row stays while there is no result to draw below it.
    return tree.rootRow === undefined ? undefined : { ...tree, levels: NO_LEVELS, directories: { [tree.root]: { omitted: 'unmatched' } } }
  }
  const input = search === undefined ? { ...tree, levels, directories, marks, markedInside, current, currentRef } : resultInput()
  // One tree throughout, so that the root's row and whoever is on its buttons stay as a search comes and goes.
  return (
    <>
      {input !== undefined && renderFactorySlot('sidebar.files.tree', input)}
      {result?.kind === 'failed' && search !== undefined && <SearchFailure failure={result.failure} onRetry={onRetry} t={t} />}
      {found !== undefined && search !== undefined && !isFinding && <SearchNotes result={found} t={t} />}
    </>
  )
}

/**
 * The search settings one pane's navigator opens over its draft rules.
 * @param props.rules - the draft rules the panel edits.
 * @param props.defaults - the rules a restore gives.
 * @param props.isForTree - whether the rules also say what the tree lists.
 * @param props.trigger - the search-settings toggle the panel hands focus back to.
 * @param props.setDraft - replaces the draft rules.
 * @param props.respectGitignore - whether the pane's search skips ignored files.
 * @param props.cwd - the directory the pane searches.
 * @param props.setSearchPreferences - saves one of the pane's search preferences.
 * @param props.closeSettings - closes the panel over the draft it may save.
 * @param props.t - namespace-bound translate.
 * @returns the settings panel.
 */
function SearchSettingsPanel({
  rules, defaults, isForTree, trigger, setDraft, respectGitignore, cwd, setSearchPreferences, closeSettings, t,
}: {
  readonly rules: readonly ExclusionRule[]
  readonly defaults: readonly ExclusionRule[]
  readonly isForTree: boolean
  readonly trigger: RefObject<HTMLElement | null>
  readonly setDraft: (rules: readonly ExclusionRule[]) => void
  readonly respectGitignore: boolean
  readonly cwd: string
  readonly setSearchPreferences: FilesInjected['setSearchPreferences']
  readonly closeSettings: (rules: readonly ExclusionRule[], refocus: boolean) => void
  readonly t: TranslateNS<'sidebarFiles'>
}) {
  const changeGitignore = useCallback((respectGitignore: boolean): void => {
    setSearchPreferences(cwd, { respectGitignore })
  }, [cwd, setSearchPreferences])
  const close = useCallback((refocus: boolean): void => { closeSettings(rules, refocus) }, [closeSettings, rules])
  return (
    <SearchSettings rules={rules} defaults={defaults} isForTree={isForTree} trigger={trigger} onChange={setDraft}
      respectGitignore={respectGitignore}
      onRespectGitignore={changeGitignore} onClose={close} t={t} />
  )
}

/**
 * The navigator Factory's component: the tree of the Session's working directory, for one tab.
 * @param props - the tab it is drawn for, the pane's store records, the tree's face, and copy.
 * @returns the navigator, or nothing while hidden or without a workspace.
 */
export function FileNavigator({
  useTabInfo, page, onOpen, sessionId, useSessions, useCanOpen, placeBeside, useContextMenu, ...pane
}: FactoryComponentPropsOf<'sidebar.files.navigator'>): ReactNode {
  const { tab, panel } = useTabInfo()
  const { getTriggerProps } = useContextMenu()
  const paneId = panel.id
  // The tree is rooted at the directory the Session works in; the face searches again when it changes.
  const cwd = useSessions(sessions => selectSessionDirectory(sessions, sessionId))
  const canOpen = useCanOpen(check => check)
  // Only a navigator that can draw a tree keeps the workspace command on its tab.
  useEffect(() => page || cwd === undefined ? undefined : placeBeside(tab.id), [page, cwd, placeBeside, tab.id])

  // A file tab marks the file it shows; the page marks the directory its own
  // navigation names, so a link to a folder lands on that folder's row. A
  // preview beside it reads no such parameters and never inherits the mark.
  const target = page ? tab.navigation.params?.path : undefined
  const revealPath = target === undefined || cwd === undefined ? undefined : resolveWorkspacePath(cwd, target)
  const { contentId } = tab
  const markedIn = useCallback(
    (root: string): string | undefined => page ? relativeDirectoryUnder(root, revealPath) : relativeFileOf(contentId, sessionId, root),
    [page, revealPath, contentId, sessionId],
  )
  const rows = useMemo((): NavigatorRows => ({
    onOpen: (root, paths) => { for (const path of paths) onOpen(fileAddressFor(sessionId, root, path)) },
    canOpen: (root, path) => canOpen(fileAddressFor(sessionId, root, path)),
    triggerProps: (path, kind) => getTriggerProps(kind === 'directory'
      ? { kind, value: { sessionId, path } }
      : { kind, value: { sessionId, path, paneId } }),
  }), [sessionId, paneId, canOpen, onOpen, getTriggerProps])
  const handle = useRef<TreeHandle | null>(null)
  return (
    <NavigatorView {...pane} handle={handle} paneId={paneId} tabId={tab.id} signal={tab.signal} contentId={contentId}
      page={page} directory={cwd} marks={page ? 'directory' : 'file'} markedIn={markedIn} rows={rows} />
  )
}

/** What a tree's rows do. Stable between renders, as the tree redraws when it changes. */
export interface NavigatorRows {
  /**
   * Open files.
   * @param root - the tree's root.
   * @param paths - the files' absolute paths, more than one when a key opens the selection.
   * @param how - whether the keyboard stays in the tree, or the files open beside what is open.
   */
  readonly onOpen: (root: string, paths: readonly string[], how?: Exclude<TreeOpening, 'open'>) => void
  /** Give an entry another name; Enter presses a row without it. @param entry - the entry. */
  readonly onRename?: FileTreeInput['onRename']
  /** Open everything in a directory; such a press opens the directory alone without it. @param entry - the directory. */
  readonly onExpandAll?: FileTreeInput['onExpandAll']
  /**
   * Whether a file can be opened.
   * @param root - the tree's root.
   * @param path - the file's absolute path.
   * @returns `false` to grey its row.
   */
  readonly canOpen: (root: string, path: string) => boolean
  /**
   * A row's context menu handlers; rows have no menu of their own without it.
   * @param path - the entry's absolute path.
   * @param kind - what the row is.
   * @param entries - what a command on the row is for, read when the menu opens; as {@link TreeHandle.commandEntries} says.
   * @returns the handlers.
   */
  readonly triggerProps?: (path: string, kind: 'file' | 'directory', entries: () => readonly CommandEntry[]) => ContextMenuTriggerProps
}

/** The row of a navigator's directory itself. */
export interface NavigatorRoot extends Omit<RootRow, 'place'> {
  /** What stands below the row, above everything else. */
  readonly below?: ReactNode
}

/** How a navigator shows its tree. */
export interface NavigatorLook {
  /** Draw the directory as the first row, above the search bar and what scrolls. */
  readonly root?: NavigatorRoot | undefined
  /** The directory is closed in a tree started now. */
  readonly isRootClosed?: boolean | undefined
  /** The order of every directory. */
  readonly order?: WorkspaceDirectoryOrder | undefined
  /** Draw a directory whose only entry is a directory in one row with it. */
  readonly isCompact?: boolean | undefined
  /** Directories a tree started now has open. */
  readonly expanded?: readonly string[] | undefined
  /** Where a tree started now is scrolled to, in px. */
  readonly scrollTop?: number | undefined
  /** Names left out even while hidden entries are shown. */
  readonly leftOut?: ReadonlySet<string> | undefined
  /** An entry being named in the tree. */
  readonly naming?: FileTreeInput['naming']
  /** Entries drawn subdued, by absolute path. */
  readonly dimmed?: ReadonlySet<string> | undefined
  /** CSS colors of directories, by absolute path. */
  readonly colors?: ReadonlyMap<string, string> | undefined
  /** Key of the directory something dragged would go into. */
  readonly dropInto?: string | undefined
  readonly isDraggable?: boolean | undefined
  /** The search finds by name, in a bar that says how, and the exclusion rules say what the tree lists too. */
  readonly finding?: TreeFinding | undefined
  /** Whether an entry is left out, by its name and its absolute path. */
  readonly isLeftOut?: ((name: string, path: string) => boolean) | undefined
  /** What else to show of an entry. */
  readonly decorate?: FileTreeInput['decorate']
  /** Which files are listed under others. */
  readonly nest?: FileTreeInput['nest']
  /** The tree's name for a screen reader. */
  readonly label?: string | undefined
}

/**
 * What of a tree is drawn: hidden entries as its reader chose, and what its owner and, where they are the tree's too, the
 * exclusion rules leave out.
 * @param directory - the tree's root.
 * @param preferences - the reader's choices.
 * @param look - the owner's.
 * @returns the choice, the same while nothing of it changes.
 */
export function useShownEntries(
  directory: string | undefined, { showHidden, rules }: Pick<WorkspaceSearchPreferences, 'showHidden' | 'rules'>,
  { leftOut, isLeftOut, finding }: Pick<NavigatorLook, 'leftOut' | 'isLeftOut' | 'finding'>,
): ShownEntries {
  const rulesOfTree = finding === undefined ? undefined : rules
  return useMemo((): ShownEntries => {
    if (leftOut === undefined && isLeftOut === undefined && rulesOfTree === undefined) return { showHidden }
    const isExcluded = excludedBy(rulesOfTree ?? [])
    const below = treeRootOf(directory ?? '').length + 1
    const isLeftOutByOwner = (name: string, path: string): boolean => leftOut?.has(name) === true || isLeftOut?.(name, path) === true
    return { showHidden, isLeftOut: (name, path) => isLeftOutByOwner(name, path) || isExcluded(name, () => path.slice(below)) }
  }, [showHidden, leftOut, isLeftOut, rulesOfTree, directory])
}

/** The sizes the style sheet is told: a preview's width, and where the rules open below a bar that finds by name. */
function measuresOf(width: number | undefined, isFinding: boolean): CSSProperties {
  return {
    ...width === undefined ? {} : { '--files-navigator-width': `${String(width)}px` },
    ...isFinding ? { '--files-search-bar-height': `${String(FIND_BAR_HEIGHT)}px` } : {},
  } as CSSProperties
}

/** How many entries that were found are in each directory, the root included. */
function countInside(matches: readonly FoundEntry[], rootKey: string): ReadonlyMap<string, number> {
  const counts = new Map<string, number>()
  for (const { path } of matches) {
    for (let end = path.lastIndexOf('/'); end > rootKey.length; end = path.lastIndexOf('/', end - 1)) {
      const directory = path.slice(0, end)
      counts.set(directory, (counts.get(directory) ?? 0) + 1)
    }
  }
  counts.set(rootKey, matches.length)
  return counts
}

/** The keys of the entries that were found, as the tree would list them from its top. */
function inTreeOrder(matches: readonly FoundEntry[], order: WorkspaceDirectoryOrder): readonly string[] {
  const compare = entryOrder(order)
  const entries = matches.map(({ path, type }) => ({ path, type, names: path.split('/') }))
  return entries.sort((first, second) => {
    const shared = first.names.findIndex((name, at) => name !== second.names[at])
    // One of them is a directory the other is in.
    if (shared < 0 || shared >= second.names.length) return first.names.length - second.names.length
    const at = ({ names, type }: typeof first) => ({ name: names[shared] ?? '', type: shared < names.length - 1 ? 'directory' as const : type })
    return compare(at(first), at(second))
  }).map(({ path }) => path)
}

/** The tree a navigator draws, and the pane records and face it draws it through. */
interface NavigatorViewProps extends Pick<FactoryComponentPropsOf<'files.browser'>,
  | 'useStore' | 'actions' | 'useRowWidth' | 'useSearchPreferences' | 'attach' | 'hold' | 'toggle' | 'scrolled' | 'bodyDrawn'
  | 'currentDrawn' | 'navigatorDrawn' | 'settleScroll' | 'collapseAll' | 'setQuery' | 'toggleSearch' | 'retrySearch' | 'setSearchPreferences' | 'searchDrawn'
  | 'leaveSearch' | 'showEntry' | 'usePreferenceDefaults'
  | 't' | 'renderFactorySlot'> {
  readonly paneId: PaneId
  /** The tab the pane's records last for, with its lifetime and content address. */
  readonly tabId: TabId
  readonly signal: AbortSignal
  readonly contentId: string
  /** Always shown and filling the page, rather than beside a preview. */
  readonly page: boolean
  /** Absolute path of the tree's root; nothing is drawn without one. */
  readonly directory: string | undefined
  /** Whether the marked row names a directory or a file. */
  readonly marks: 'directory' | 'file'
  /** The `/`-separated path to mark under the tree's root, or `undefined` for none. */
  readonly markedIn: (root: string) => string | undefined
  readonly rows: NavigatorRows
  /** Set while the tree, or the results of its search, are drawn. */
  readonly handle: RefObject<TreeHandle | null>
  /** Keep it stable between renders. */
  readonly look?: NavigatorLook | undefined
}

const PLAIN_LOOK: NavigatorLook = {}

/**
 * Draw one directory's tree with its search.
 * @param props - the directory, its pane's records and face, the mark, and what its rows do.
 * @returns the navigator, or nothing while hidden or without a directory.
 */
export function NavigatorView({
  paneId, tabId, signal, contentId, page, directory: cwd, marks, markedIn, rows, handle, look = PLAIN_LOOK,
  useStore, actions, useRowWidth, useSearchPreferences, attach, hold, toggle, scrolled, bodyDrawn, currentDrawn, navigatorDrawn,
  settleScroll, collapseAll, setQuery, toggleSearch, retrySearch, setSearchPreferences, searchDrawn, leaveSearch, showEntry,
  usePreferenceDefaults, t, renderFactorySlot,
}: NavigatorViewProps): ReactNode {
  const state = useStore(store => store.byPane[paneId])
  const rowWidth = useRowWidth(paneId)
  const open = page || state?.open === true
  // Measured by the face; the viewport rule is CSS's, read again when a file opens.
  const mode = navigatorMode(rowWidth)
  const started = state?.tree?.root === cwd ? state?.tree : undefined
  const { root: rootLook, isRootClosed } = look
  const isRooted = rootLook !== undefined
  // The root's row is there before anything is known of what is in it.
  const starting = useMemo(
    () => cwd === undefined || !isRooted ? undefined : unlistedTree(cwd, isRootClosed === true), [cwd, isRooted, isRootClosed],
  )
  const tree = started ?? starting
  const [rootPlace, setRootPlace] = useState<HTMLElement | null>(null)
  // The face resolves every key to a source, so the renderer never reports one unavailable.
  /* v8 ignore next -- the fallback only satisfies the keyed hook's optional snapshot type. */
  const preferences: WorkspaceSearchPreferences = useSearchPreferences(cwd ?? '') ?? defaultSearchPreferences()
  const defaults = usePreferenceDefaults(value => value)
  const query = state?.query ?? ''
  const searchBarOpen = !page || state?.searchBarOpen === true
  const search = state?.search
  const { finding } = look
  const isMarking = finding?.shows === 'mark'
  const pending = search?.pending === true
  const result = search?.result
  const found = result?.kind === 'found' ? result : undefined
  const [dragging, setDragging] = useState(false)
  const [draft, setDraft] = useState<readonly ExclusionRule[] | undefined>(undefined)
  const settings = draft !== undefined
  const rulesAsked = state?.rulesAsked ?? 0
  const rulesShown = useRef(rulesAsked)
  useEffect(() => {
    if (rulesShown.current === rulesAsked) return
    rulesShown.current = rulesAsked
    setDraft(preferences.rules)
  }, [rulesAsked, preferences.rules])
  const drag = useRef<{ readonly x: number; readonly width: number } | undefined>(undefined)
  const input = useRef<HTMLInputElement | null>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  // Stable, so each element registers once per drawing rather than on every render.
  const navigatorRef = useCallback(
    (element: HTMLElement | null) => { navigatorDrawn(paneId, element, !page) },
    [navigatorDrawn, paneId, page],
  )
  // Also new when the container switches between the tree and the results, so
  // the face restores that view's scroll offset once its rows are drawn.
  const shownSearch = isMarking ? undefined : search
  const resultsShown = shownSearch !== undefined
  const bodyRef = useCallback(
    (body: HTMLDivElement | null) => { bodyDrawn(paneId, contentId, body, isMarking) },
    [bodyDrawn, paneId, contentId, resultsShown, isMarking],
  )
  const inputRef = useCallback((element: HTMLInputElement | null) => {
    input.current = element
    searchDrawn(paneId, element)
  }, [searchDrawn, paneId])
  // Also new when the container switches between the tree and the results: a
  // row the switch reuses keeps its element, and the face must record it as
  // this drawing's current row rather than the one the results drew.
  const currentRef = useCallback((row: HTMLElement | null) => { currentDrawn(paneId, row) }, [currentDrawn, paneId, resultsShown])

  useEffect(() => attach(paneId, tabId, signal), [attach, paneId, tabId, signal])
  const { order, expanded: expandedFirst, scrollTop } = look
  const isExact = finding?.isExact
  const skips = finding?.skips
  const matching = isExact === true ? 'words' : 'loose'
  const holdOptions = useMemo((): HoldOptions => ({
    order, expanded: expandedFirst, isRootClosed, scrollTop, ...skips === undefined ? {} : { finding: { matching, skips } },
  }), [order, expandedFirst, isRootClosed, scrollTop, matching, skips])
  useEffect(() => cwd === undefined || !open ? undefined : hold(paneId, cwd, holdOptions), [cwd, open, paneId, hold, holdOptions])

  const relativePath = tree === undefined ? undefined : markedIn(tree.root)
  // A directory's mark ends at a directory; a file's names the file shown, and only a regular file is that.
  const last = marks === 'directory' ? 'any' : 'file'
  const location = useMemo(
    () => tree === undefined || relativePath === undefined ? undefined : locateFile(tree, relativePath, last),
    [tree, relativePath, last],
  )
  const root = tree?.root
  const levels = tree?.levels
  const expanded = tree?.expanded
  // The folder the page was opened at is drawn even while its name is hidden,
  // through the same keys that mark its row. The folder belongs to the page, so
  // a preview's tree beside it never inherits it.
  const asked = useMemo(
    () => marks === 'directory' ? location?.ancestors.map(ancestor => ancestor.path) : undefined,
    [marks, location],
  )
  const shownEntries = useShownEntries(cwd, preferences, look)
  const drawnLevels = useMemo(
    () => root === undefined || levels === undefined ? undefined : workspaceLevels({ root, levels }, shownEntries, asked),
    [root, levels, shownEntries, asked],
  )
  // A tree started with a place is scrolled there once its rows reach that far.
  useLayoutEffect(() => { settleScroll(paneId) }, [settleScroll, paneId, drawnLevels])
  const directories = useMemo(
    () => root === undefined || levels === undefined || expanded === undefined
      ? undefined
      : workspaceDirectories({ root, levels, expanded }, t, shownEntries),
    [root, levels, expanded, t, shownEntries],
  )
  const resultTree = found !== undefined && found.count > 0 ? found.tree : undefined
  const resultCurrent = useMemo(
    () => resultTree === undefined || relativePath === undefined ? undefined : locateFound(resultTree, relativePath, last),
    [resultTree, relativePath, last],
  )
  const [foundLevels] = useState(() => new FoundLevelBuilder())
  const shape = resultTree?.shape
  const resultLevels = useMemo(
    () => shape === undefined ? undefined : foundLevels.levels(shape, shownEntries), [foundLevels, shape, shownEntries],
  )
  // Kept between renders, so the tree redraws only when what it shows changes,
  // not on every measure of the row or render of the host.
  const { isCompact, naming, dimmed, colors, dropInto, isDraggable, decorate, nest, label } = look
  const { onRename, onExpandAll } = rows
  const reveal = state?.reveal
  const selection = state?.selection ?? NO_SELECTION
  const onSelect = useCallback<NonNullable<FileTreeInput['onSelect']>>(
    (next) => { actions.selected(paneId, next) }, [actions, paneId],
  )
  const rowTriggerProps = useMemo((): FileTreeInput['rowTriggerProps'] => {
    const { triggerProps } = rows
    return triggerProps === undefined ? undefined : (entry, kind, entries) => triggerProps(entry.path, kind, entries)
  }, [rows])
  const onToggleNest = useCallback<NonNullable<FileTreeInput['onToggleNest']>>(
    (entry, isOpening) => { actions.nestToggled(paneId, entry.path, isOpening) }, [actions, paneId],
  )
  const onCollapseAll = useCallback((): void => { collapseAll(paneId) }, [collapseAll, paneId])
  const canOpen = useCallback((entry: TreeEntry): boolean => root === undefined || rows.canOpen(root, entry.path), [rows, root])
  const onOpenTogether = useCallback<NonNullable<FileTreeInput['onOpenTogether']>>((entries, how) => {
    if (root !== undefined) rows.onOpen(root, entries.map(entry => entry.path), how)
  }, [rows, root])
  const onOpen = useCallback<FileTreeInput['onOpen']>((entry, how) => { onOpenTogether([entry], how) }, [onOpenTogether])
  const rootRow = useMemo((): RootRow | undefined => {
    if (rootLook === undefined) return undefined
    const { below: _below, ...row } = rootLook
    return { ...row, place: rootPlace }
  }, [rootLook, rootPlace])
  const view = useMemo((): TreeViewInput | undefined => tree === undefined ? undefined : {
    root: treeRootOf(tree.root),
    rootRow,
    expanded: treeKeysOf(tree),
    order,
    isCompact,
    selection,
    onSelect,
    naming,
    dimmed,
    colors,
    dropInto,
    isDraggable,
    reveal,
    onRename,
    onExpandAll,
    decorate,
    nest,
    openNests: tree.openNests,
    onToggleNest,
    label,
    handle,
    onCollapseAll,
    onOpen,
    onOpenTogether,
    canOpen,
    rowTriggerProps,
    onToggle: (entry: TreeEntry, _isExpanding: boolean, run: readonly TreeEntry[] = [entry]) => {
      if (entry.path === treeRootOf(tree.root)) {
        toggle(paneId, tree.root, tree.root, tree.expanded)
        return
      }
      const paths = run.map(each => each.path)
      toggle(paneId, parentOf(tree, paths[0] ?? entry.path), paths[0] ?? entry.path, tree.expanded, paths.slice(1))
    },
  }, [
    tree, rootRow, order, isCompact, selection, naming, dimmed, colors, dropInto, isDraggable, reveal, onRename, onExpandAll,
    decorate, nest, onToggleNest, label,
    onSelect, onCollapseAll, onOpen, onOpenTogether, canOpen,
    rowTriggerProps, toggle, paneId, handle,
  ])
  const series = found?.series
  // The results keep their own expansion; every other gesture acts as on the tree.
  const collapsed = resultTree?.collapsed
  const resultView = useMemo(() => {
    if (view === undefined || resultLevels === undefined) return undefined
    if (shape === undefined || collapsed === undefined || series === undefined) return undefined
    return {
      ...view,
      expanded: NOTHING_LISTED,
      isCompact: finding !== undefined && isCompact,
      nest: undefined,
      levels: resultLevels.levels,
      results: { series, collapsed, found: shape.marks, versions: resultLevels.versions },
      onToggle: (entry: TreeEntry) => { toggleSearch(paneId, entry.path) },
    }
  }, [view, resultLevels, shape, collapsed, toggleSearch, paneId, finding, isCompact, series])
  const matches = useMemo(() => isMarking ? found?.tree.shape.entries() : undefined, [isMarking, found])
  const foundMarks = finding === undefined ? undefined : found?.tree.shape.marks
  const markedInside = useMemo(() => {
    if (matches === undefined || cwd === undefined) return undefined
    return countInside(matches, treeRootOf(cwd))
  }, [matches, cwd])
  const markedInOrder = useMemo(
    () => matches === undefined ? [] : inTreeOrder(matches, order ?? DEFAULT_DIRECTORY_ORDER), [matches, order],
  )
  const markedAt = markedInOrder.findIndex(path => path === selection.focus)
  const stepToMarked = useCallback((step: 1 | -1): void => {
    const count = markedInOrder.length
    // Nothing is selected yet: the first, or going back the last.
    const from = markedAt < 0 && step === -1 ? 0 : markedAt
    const next = markedInOrder[(from + step + count) % count]
    if (next !== undefined) showEntry(paneId, next, false)
  }, [markedInOrder, markedAt, showEntry, paneId])
  const openFound = useCallback((): void => {
    const entry = handle.current?.focused()
    if (root === undefined || entry === undefined) return
    if (entry.meta?.kind === 'file') rows.onOpen(root, [entry.path])
    else leaveSearch(paneId, { takesKeyboard: true, to: entry.path })
  }, [handle, root, rows, leaveSearch, paneId])
  const leaveFinding = useCallback((): void => { leaveSearch(paneId, { takesKeyboard: true }) }, [leaveSearch, paneId])
  const typeQuery = useCallback((text: string): void => { if (cwd !== undefined) setQuery(paneId, cwd, text) }, [setQuery, paneId, cwd])
  const closeSettings = useCallback((rules: readonly ExclusionRule[], refocus: boolean) => {
    setDraft(undefined)
    if (refocus) trigger.current?.focus()
    if (cwd !== undefined && rules !== preferences.rules) setSearchPreferences(cwd, { rules })
  }, [cwd, preferences.rules, setSearchPreferences])
  const toggleRules = useCallback((): void => {
    if (draft === undefined) setDraft(preferences.rules)
    else closeSettings(draft, true)
  }, [draft, preferences.rules, closeSettings])
  const retryFailedSearch = useCallback((): void => { retrySearch(paneId) }, [paneId, retrySearch])

  if (cwd === undefined || !open) return null
  const geometry = navigatorGeometry(rowWidth, state?.width ?? DEFAULT_NAVIGATOR_WIDTH)
  // The page's tree always fills the page; a preview's follows its row.
  const shown = page ? undefined : mode
  const clamp = (next: number): number => Math.min(Math.max(next, geometry.minimum), geometry.maximum)
  const clear = (): void => {
    setQuery(paneId, cwd, '')
    input.current?.focus()
  }
  return (
    <aside
      ref={navigatorRef}
      className={clsx(css.navigator, shown === undefined ? css.wholePage : css[shown], dragging && css.dragging)}
      style={measuresOf(page ? undefined : geometry.width, finding !== undefined)}
      aria-label={t('guide.title')}
      data-files-navigator={paneId}
      data-files-finding={finding === undefined ? undefined : true}
      data-files-navigator-mode={shown}
      data-files-state="tree"
      data-files-root={cwd}
      onKeyDown={(event) => {
        // A menu of the root's row is drawn elsewhere in the document, and its keys are its own.
        if (!event.currentTarget.contains(event.target as Node)) return
        moveBetweenFieldAndRows(event)
        // A settings panel keeps its own Escape; a menu or anything else that prevented it keeps it too.
        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return
        if (finding === undefined ? query === '' : !searchBarOpen) return
        event.preventDefault()
        event.stopPropagation()
        if (finding !== undefined) {
          leaveFinding()
          return
        }
        if (!searchBarOpen) event.currentTarget.querySelector<HTMLElement>('[data-files-body]')?.focus()
        clear()
      }}
    >
      {shown !== undefined && shown !== 'fill' && (
        <div
          className={css.separator}
          role="separator"
          aria-orientation="vertical"
          aria-label={t('navigator.resize')}
          aria-valuemin={geometry.minimum}
          aria-valuemax={geometry.maximum}
          aria-valuenow={geometry.width}
          tabIndex={0}
          data-files-navigator-resize
          onKeyDown={(event) => {
            const next = event.key === 'ArrowLeft' ? geometry.width + RESIZE_STEP
              : event.key === 'ArrowRight' ? geometry.width - RESIZE_STEP
                : event.key === 'Home' ? geometry.minimum
                  : event.key === 'End' ? geometry.maximum
                    : undefined
            if (next === undefined) return
            event.preventDefault()
            actions.resized(paneId, clamp(next))
          }}
          onPointerDown={(event) => {
            // Only the primary button drags; a secondary press leaves the context menu to the browser.
            if (event.button !== 0) return
            event.preventDefault()
            event.currentTarget.setPointerCapture(event.pointerId)
            drag.current = { x: event.clientX, width: geometry.width }
            setDragging(true)
          }}
          onPointerMove={(event) => {
            const origin = drag.current
            if (origin === undefined) return
            actions.resized(paneId, clamp(origin.width + origin.x - event.clientX))
          }}
          onPointerUp={(event) => {
            event.currentTarget.releasePointerCapture(event.pointerId)
          }}
          onLostPointerCapture={() => {
            drag.current = undefined
            setDragging(false)
          }}
        />
      )}
      {isRooted && <div ref={setRootPlace} className={css.rootPlace} data-files-root-row />}
      {rootLook?.below}
      {searchBarOpen && finding !== undefined && (
        <FindBar query={query} result={result} isPending={pending} at={markedAt < 0 ? undefined : markedAt + 1} finding={finding}
          inputRef={inputRef} rulesButton={trigger} isRulesOpen={settings} tree={handle} onQuery={typeQuery}
          onRules={toggleRules} onStep={stepToMarked} onOpen={openFound} onLeave={leaveFinding} t={t} />
      )}
      {searchBarOpen && finding === undefined && <div className={css.searchBar}>
        <div className={css.searchField}>
          <Tooltip label={t('search.settings')} side="bottom" portal>
            <button ref={trigger} type="button" className={clsx(css.tool, css.searchTool)} aria-label={t('search.settings')}
              aria-haspopup="dialog" aria-expanded={settings} data-files-search-settings-toggle
              // Pressing it while the panel is open must not move focus out of the panel first, which would close it before the click.
              onMouseDown={(event) => { if (settings) event.preventDefault() }}
              onClick={toggleRules}>
              <IconSearchOutlineRegular />
            </button>
          </Tooltip>
          <input
            ref={inputRef}
            className={css.searchInput}
            type="search"
            value={query}
            placeholder={t('search.placeholder')}
            aria-label={t('search.placeholder')}
            autoComplete="off"
            spellCheck={false}
            data-files-search
            onChange={(event) => { setQuery(paneId, cwd, event.target.value) }}
          />
          <Tooltip label={t('search.showHidden')} side="bottom" portal>
            <button type="button" className={clsx(css.tool, css.searchTool)} aria-pressed={preferences.showHidden}
              aria-label={t('search.showHidden')} data-files-show-hidden
              onClick={() => { setSearchPreferences(cwd, { showHidden: !preferences.showHidden }) }}>
              {preferences.showHidden ? <IconEyeOutlineRegular /> : <IconEyeOffOutlineRegular />}
            </button>
          </Tooltip>
          {query !== '' && (
            <Tooltip label={t('search.clear')} side="bottom" portal>
              <button type="button" className={clsx(css.tool, css.searchTool)} aria-label={t('search.clear')} data-files-search-clear
                onClick={clear}>
                <IconCloseOutlineRegular />
              </button>
            </Tooltip>
          )}
        </div>
      </div>}
      {/* Always mounted, so a screen reader announces each new text; empty, it takes no room. */}
      {finding === undefined && <p className={clsx(css.searchStatus, search === undefined && css.searchStatusIdle)} aria-live="polite" data-files-search-status>
        {found !== undefined && <span className={css.searchStatusLine}>{t('search.results', { count: String(found.count) })}</span>}
        {pending && <StateDot state="ongoing" size={12} className={css.searchSpinner} />}
      </p>}
      <div
        ref={bodyRef}
        className={clsx(css.body, isRooted && css.belowRoot)}
        tabIndex={-1}
        data-files-body
        data-files-view={resultsShown ? 'search' : 'tree'}
        aria-busy={pending}
        onScroll={(event) => { scrolled(paneId, event.currentTarget.scrollTop) }}
      >
        {view === undefined || drawnLevels === undefined || directories === undefined
          ? <p className={css.note} data-files-row="loading">{t('loading')}</p>
          : <NavigatorBody tree={view} levels={drawnLevels} directories={directories} current={location?.current}
            marks={foundMarks} markedInside={markedInside} isFinding={finding !== undefined}
            search={shownSearch} result={result} found={found} resultView={resultView}
            resultCurrent={resultCurrent} currentRef={currentRef}
            onRetry={retryFailedSearch} renderFactorySlot={renderFactorySlot} t={t} />}
      </div>
      {searchBarOpen && draft !== undefined && (
        <SearchSettingsPanel rules={draft} defaults={defaults.rules} isForTree={finding !== undefined} trigger={trigger} setDraft={setDraft}
          respectGitignore={preferences.respectGitignore} cwd={cwd}
          setSearchPreferences={setSearchPreferences} closeSettings={closeSettings} t={t} />
      )}
    </aside>
  )
}
