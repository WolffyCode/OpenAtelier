/**
 * A tree of any directory of the Host, for a surface of its own: the same rows, search, watches and kept state as the
 * Sidebar's, of a directory its owner names instead of a Session's. The owner draws what stands above the tree, keeps
 * the search control there, and decides what opening a file does.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { PaneId, TabId } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import { relativeDirectoryUnder } from '@deepseek-ai/dsh-util-workspace-path'
import type { OrderableEntry } from '@deepseek-ai/dsh-api-workspace-files/order'
import type { WorkspaceDirectoryOrder } from '@deepseek-ai/dsh-api-workspace-files/types'
import type { ContextMenuTarget } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { ExpandingEnd, FilesInjected } from './face.ts'
import { NavigatorView, useShownEntries, type NavigatorLook, type NavigatorRows } from './FileNavigator.tsx'
import type { CommandEntry, TreeEntry, TreeEntryKind, TreeHandle } from './FileTree.tsx'
import type {} from './locales.ts'
import type { TreeFinding } from './FindBar.tsx'
import { defaultSearchPreferences } from './search-rules.ts'
import type { createFilesStore } from './store.ts'
import type { RowDecoration } from './tree-row-view.tsx'
import type { NestFiles } from './tree-rows.ts'
import { treeRootOf } from './workspace-tree.ts'
import css from './FilesBody.module.css'

/** The tree as its owner's controls and menus show and move it. */
export interface FileBrowserControls {
  /** The search bar is drawn; hiding it keeps the text and its results. */
  readonly isSearchOpen: boolean
  /** Show the search bar with the keyboard in its field, or hide it. */
  readonly toggleSearch: () => void
  /** Whether hidden entries are listed; the tree and its search share the choice, and so do all trees of the directory. */
  readonly isShowingHidden: boolean
  /** List hidden entries or leave them out. @param isShown - the choice. */
  readonly showHidden: (isShown: boolean) => void
  /** Read every open directory again. */
  readonly refresh: () => void
  /** Collapse every directory. */
  readonly collapseAll: () => void
  /** Clear the search and hide its bar, which shows the tree again. */
  readonly endSearch: () => void
  /**
   * What a command is for: of the selected entries those that have a row, or the one of the row it was given on when that
   * is not among them, which is then selected. The rows' own menus ask the same.
   * @param path - the absolute path of the row's entry; the selection without it.
   * @returns the entries from the top, without those in a directory that is among them; none while no tree is drawn.
   */
  readonly commandEntries: (path?: string) => readonly FileBrowserEntry[]
  /**
   * Where the keyboard goes once entries are gone: the next row, else the one before, else their directory; among the
   * results of a search only to an entry that was found. Ask while they still have their rows.
   * @param paths - their absolute paths.
   * @returns the absolute path of the entry to select; undefined when there is none.
   */
  readonly entryAfter: (paths: readonly string[]) => string | undefined
  /** Entries were changed by the owner: a search that is shown runs again, and what is selected stays. */
  readonly searchChanged: () => void
  /**
   * Select entries and bring the last into sight; ones that are not listed yet count once they are.
   * @param paths - their absolute paths; none to select nothing.
   * @param takesKeyboard - whether the keyboard goes to the last, or without any to the row it was on, else the first.
   */
  readonly select: (paths: readonly string[], takesKeyboard: boolean) => void
  /**
   * Bring an entry into sight and select it, opening the directories on the way; a search that is shown gives way to the tree.
   * @param path - its absolute path.
   * @param takesKeyboard - whether the keyboard goes to it.
   * @returns false while the tree is not there yet, and nothing was done.
   */
  readonly showEntry: (path: string, takesKeyboard: boolean) => boolean
  /** Open a directory whose row is there. @param path - its absolute path. */
  readonly openDirectory: (path: string) => void
  /**
   * Open a directory and everything in it that the tree lists, level by level, but for links.
   * @param path - its absolute path; the browser's own directory for the whole tree.
   * @param skips - whether to leave a directory closed. @param skips.path - its absolute path. @param skips.name - its name.
   * @param signal - stops it; what is open by then stays open.
   * @returns how it ended.
   */
  readonly expandAll: (path: string, skips: (path: string, name: string) => boolean, signal: AbortSignal) => Promise<ExpandingEnd>
  /**
   * What a directory holds, as it was last listed.
   * @param path - its absolute path.
   * @returns the entries, hidden ones included, in the order they were listed in; undefined while it is not listed.
   */
  readonly listedIn: (path: string) => readonly (OrderableEntry & { readonly isReadOnly?: boolean })[] | undefined
}

/** What of a tree outlasts the application when its owner keeps it. */
export interface FileBrowserPlace {
  /** The open directories below the root, absolute paths. */
  readonly expanded: readonly string[]
  /** The directory itself is closed; nothing in it is read until it opens. */
  readonly isRootClosed?: boolean
  /** Where the tree is scrolled to, in px. */
  readonly scrollTop: number
}

/** The directory's own row, the first of its tree. */
export interface FileBrowserRoot {
  readonly name: string
  /** Shown over the row once the pointer rests on it. */
  readonly title?: string | undefined
  /** What stands at the end of the row. @param controls - what buttons and menus there do. @returns the end. */
  readonly end: (controls: FileBrowserControls) => ReactNode
  /** What stands below the row, above the search bar and the tree. */
  readonly below?: ReactNode
}

/** The `files.browser` Factory's input. */
export interface FileBrowserInput {
  /** Names the tree among everything that draws this Factory: what it keeps is found by it when it is drawn again. */
  readonly id: string
  /** Ends when the tree is no longer wanted, and what is kept of it goes then: expansion, listing, scroll and search. */
  readonly signal: AbortSignal
  /** Absolute path of the directory; another one starts its tree afresh. */
  readonly directory: string
  /** Absolute path of the file to mark, while its row is listed. */
  readonly current?: string | undefined
  /**
   * Open files; without it files are listed greyed. Keep it stable between renders.
   * @param paths - their absolute paths, more than one when a key opens the selection.
   * @param how - `keep` leaves the keyboard in the tree, and `beside` opens them next to what is open.
   */
  readonly onOpen?: ((paths: readonly string[], how?: 'keep' | 'beside') => void) | undefined
  /** The directory's own row. Its menu is that of what surrounds the tree. Keep it stable between renders. */
  readonly root: FileBrowserRoot
  /** The order of every directory; directories first, then by name, without it. Keep it stable between renders. */
  readonly order?: WorkspaceDirectoryOrder | undefined
  /** Draw a directory whose only entry is a directory in one row with it. */
  readonly isCompact?: boolean | undefined
  /** Names the tree leaves out even while hidden entries are shown. Keep it stable between renders. */
  readonly leftOut?: ReadonlySet<string> | undefined
  /** Whether the tree leaves an entry out, by its name and its absolute path. Keep it stable between renders. */
  readonly isLeftOut?: ((name: string, path: string) => boolean) | undefined
  /**
   * The search finds by name, in a bar of its own that also says what is not searched. Without it the search matches one
   * run of characters, and a panel holds its exclusion rules. Keep it stable between renders.
   */
  readonly finding?: TreeFinding | undefined
  /** Whether hidden entries are listed and searched in a directory whose reader never chose. */
  readonly isShowingHidden?: boolean | undefined
  /** What else to show of an entry. Keep it stable between renders. */
  readonly decorate?: ((entry: DecoratedEntry) => RowDecoration | undefined) | undefined
  /** Which files of a directory are listed under others of it. Keep it stable between renders. */
  readonly nest?: NestFiles | undefined
  /** The tree's name for a screen reader, which hears a list of buttons without it. */
  readonly label?: string | undefined
  /**
   * An entry being named, in a field of the owner's: `rename` puts it over the entry of that absolute path, `create` in a
   * new row at the top of that directory. Keep it stable between renders.
   */
  readonly naming?: {
    readonly type: 'rename' | 'create'
    readonly path: string
    readonly field: ReactNode
  } | undefined
  /** Absolute paths of the entries drawn subdued, such as those that were cut. Keep it stable between renders. */
  readonly dimmed?: ReadonlySet<string> | undefined
  /** CSS colors of directories by absolute path: a bar before the row, and the line of what is in it. Keep it stable. */
  readonly colors?: ReadonlyMap<string, string> | undefined
  /** Absolute path of the directory something dragged would go into. */
  readonly dropInto?: string | undefined
  /** The rows can be dragged; their events reach the owner, whose drag it is. */
  readonly isDraggable?: boolean | undefined
  /** A directory was pressed to open everything in it, which {@link FileBrowserControls.expandAll} does. Keep it stable. */
  readonly onExpandAll?: ((path: string) => void) | undefined
  /** Enter was pressed on an entry, to give it another name; Enter presses the row without it. Keep it stable. @param entry - the entry. */
  readonly onRename?: ((entry: FileBrowserEntry) => void) | undefined
  /** Where the tree starts; read when the directory is first drawn. */
  readonly startAt?: FileBrowserPlace | undefined
  /** The place changed. Keep it stable between renders. @param place - where the tree is now. */
  readonly onPlace?: ((place: FileBrowserPlace) => void) | undefined
  /**
   * What the context menu of a row is about; rows have no menu without it. Keep it stable between renders.
   * @param entries - the selected entries, or the row's own when it is not one of them.
   * @returns the menu's target.
   */
  readonly menuTarget?: ((entries: readonly FileBrowserEntry[]) => ContextMenuTarget) | undefined
}

/** An entry as its decoration is asked for. */
export interface DecoratedEntry {
  /** Its absolute path. */
  readonly path: string
  readonly isDirectory: boolean
  /** Where a link leads, as it is written in it. */
  readonly linkTarget?: string
}

/** An entry a command is for. */
export interface FileBrowserEntry {
  /** Its absolute path. */
  readonly path: string
  readonly name: string
  readonly type: TreeEntryKind
  readonly isReadOnly: boolean
  /**
   * The files listed under it while they are put away: they have no row of their own, so a command that is for them too
   * should say how many it is for.
   */
  readonly putAway?: readonly FileBrowserEntry[]
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotFactoryMap {
    /** One directory's tree with its search, on a surface that belongs to no Session. */
    'files.browser': {
      scope: 'root'
      props: FileBrowserInput
      store: ReturnType<typeof createFilesStore>
      locale: 'sidebarFiles'
      inject: FilesInjected
    }
  }
}

/** The tree reveals no file of its own accord: its owner only marks one. */
const NOTHING_TO_REVEAL = ''

/**
 * The browser Factory's component.
 * @param props - the directory, its row, the mark and what a file does, with the store records, the face and copy.
 * @returns the tree, from the row of the directory.
 */
export function FileBrowser({
  id, signal, directory, current, onOpen, root, order, isCompact, leftOut, naming, dimmed, onRename, startAt, onPlace, menuTarget,
  colors, dropInto, isDraggable, onExpandAll, isLeftOut, finding, isShowingHidden: isShowingHiddenAtFirst, decorate, nest, label,
  focus, refresh, scrolled, useContextMenu,
  ...pane
}: FactoryComponentPropsOf<'files.browser'>): ReactNode {
  const paneId = id as PaneId
  const {
    actions, useStore, collapseAll, searchChanged, selectEntries, showEntry, openDirectory, expandAll, listedIn, setQuery,
    setSearchPreferences, useSearchPreferences, setPreferenceDefaults, leaveSearch,
  } = pane
  useLayoutEffect(() => {
    if (isShowingHiddenAtFirst !== undefined) setPreferenceDefaults({ ...defaultSearchPreferences(), showHidden: isShowingHiddenAtFirst })
  }, [isShowingHiddenAtFirst, setPreferenceDefaults])
  const isFinding = finding !== undefined
  const { getTriggerProps } = useContextMenu()
  const isSearchOpen = useStore(store => store.byPane[paneId]?.searchBarOpen) === true
  // The face resolves every key to a source, so the renderer never reports one unavailable.
  /* v8 ignore next -- the fallback only satisfies the keyed hook's optional snapshot type. */
  const preferences = useSearchPreferences(directory) ?? defaultSearchPreferences()
  const isShowingHidden = preferences.showHidden
  const isPlanted = useStore(store => store.byPane[paneId]?.tree?.root === directory)
  const shown = useShownEntries(preferences, { leftOut, isLeftOut })
  const handle = useRef<TreeHandle | null>(null)
  const toggleSearch = useCallback((): void => {
    if (!isSearchOpen) focus(paneId)
    else if (isFinding) leaveSearch(paneId, { takesKeyboard: true })
    else actions.searchBarShown(paneId, false)
  }, [actions, focus, isFinding, isSearchOpen, leaveSearch, paneId])
  const controls = useMemo((): FileBrowserControls => ({
    isSearchOpen,
    toggleSearch,
    isShowingHidden,
    showHidden: (showHidden) => { setSearchPreferences(directory, { showHidden }) },
    refresh: () => { refresh(paneId) },
    collapseAll: () => { collapseAll(paneId) },
    endSearch: () => {
      setQuery(paneId, directory, '')
      actions.searchBarShown(paneId, false)
    },
    commandEntries: path => (handle.current?.commandEntries(path) ?? []).map(commandEntry),
    entryAfter: paths => handle.current?.entryAfter(paths),
    searchChanged: () => { searchChanged(paneId) },
    select: (paths, takesKeyboard) => { selectEntries(paneId, paths, takesKeyboard) },
    showEntry: (path, takesKeyboard) => {
      if (!isPlanted) return false
      if (isSearchOpen) leaveSearch(paneId, { takesKeyboard, to: path })
      else showEntry(paneId, path, takesKeyboard)
      return true
    },
    openDirectory: (path) => { openDirectory(paneId, path) },
    expandAll: (path, skips, signal) => expandAll(paneId, path, shown, skips, signal),
    listedIn: path => listedIn(paneId, path),
  }), [
    isSearchOpen, toggleSearch, isShowingHidden, setSearchPreferences, directory, refresh, collapseAll, searchChanged, selectEntries,
    showEntry, leaveSearch, isPlanted, openDirectory, expandAll, shown, listedIn, actions, setQuery, paneId,
  ])
  const rows = useMemo((): NavigatorRows => ({
    onOpen: (_root, paths, how) => { onOpen?.(paths, how) },
    canOpen: () => onOpen !== undefined,
    ...onRename === undefined ? {} : { onRename: (entry: TreeEntry) => { onRename(browserEntry(entry)) } },
    ...onExpandAll === undefined ? {} : {
      onExpandAll: (entry: TreeEntry) => { onExpandAll(entry.path === treeRootOf(directory) ? directory : entry.path) },
    },
    ...menuTarget === undefined ? {} : {
      triggerProps: (_path, _kind, entries) => getTriggerProps(() => menuTarget(entries().map(commandEntry))),
    },
  }), [onOpen, onRename, onExpandAll, menuTarget, getTriggerProps, directory])
  // The place is where a tree starts, each time its directory comes; what the owner keeps of it afterwards does not move the one drawn.
  const [start, setStart] = useState({ directory, place: startAt })
  if (start.directory !== directory) setStart({ directory, place: startAt })
  const { place } = start
  const treeNaming = useMemo((): NavigatorLook['naming'] => {
    if (naming === undefined) return undefined
    const { type, path, field } = naming
    if (type === 'rename') return { type, key: path, field }
    // The tree knows its root without the separator a file system's own root ends with.
    return { type, level: path === directory ? treeRootOf(path) : path, field }
  }, [naming, directory])
  const treeDecorate = useMemo((): NavigatorLook['decorate'] => (
    decorate === undefined ? undefined : ({ path, meta }, isDirectory) => (
      decorate({ path, isDirectory, ...meta?.link === undefined ? {} : { linkTarget: meta.link.target } })
    )
  ), [decorate])
  const rootLook = useMemo((): NavigatorLook['root'] => ({ ...root, end: root.end(controls) }), [root, controls])
  const look = useMemo((): NavigatorLook => ({
    root: rootLook, order, isCompact, leftOut, isLeftOut, finding, decorate: treeDecorate, nest, label,
    dimmed, colors, dropInto: dropInto === directory ? treeRootOf(directory) : dropInto, isDraggable, naming: treeNaming,
    expanded: place?.expanded, isRootClosed: place?.isRootClosed, scrollTop: place?.scrollTop,
  }), [
    rootLook, directory, order, isCompact, leftOut, isLeftOut, finding, treeDecorate, nest, label, dimmed, colors, dropInto, isDraggable,
    treeNaming, place,
  ])
  const markedIn = useCallback((root: string): string | undefined => relativeDirectoryUnder(root, current), [current])

  const expanded = useStore(store => store.byPane[paneId]?.tree?.root === directory ? store.byPane[paneId].tree.expanded : undefined)
  const scrollTop = useRef(place?.scrollTop ?? 0)
  const tellPlace = useCallback((): void => {
    if (expanded === undefined) return
    onPlace?.({
      expanded: expanded.filter(path => path !== directory), scrollTop: scrollTop.current,
      ...expanded.includes(directory) ? {} : { isRootClosed: true },
    })
  }, [expanded, directory, onPlace])
  useEffect(tellPlace, [tellPlace])
  const onScrolled = useCallback((scrolledPane: PaneId, top: number): void => {
    scrolled(scrolledPane, top)
    // The results of a search are scrolled apart from the tree.
    if (pane.isTreeShown(scrolledPane)) {
      scrollTop.current = top
      tellPlace()
    }
  }, [scrolled, pane.isTreeShown, tellPlace])
  return (
    <div className={css.page} data-files-browser={id}>
      <div className={css.content} data-files-content>
        <NavigatorView {...pane} handle={handle} scrolled={onScrolled} paneId={paneId} tabId={id as TabId} signal={signal}
          contentId={NOTHING_TO_REVEAL} page directory={directory} marks="file" markedIn={markedIn} rows={rows} look={look} />
      </div>
    </div>
  )
}

function browserEntry({ path, name, meta }: TreeEntry): FileBrowserEntry {
  return { path, name, type: meta?.kind ?? 'other', isReadOnly: meta?.isReadOnly === true }
}

function commandEntry({ putAway, ...entry }: CommandEntry): FileBrowserEntry {
  return { ...browserEntry(entry), ...putAway === undefined ? {} : { putAway: putAway.map(browserEntry) } }
}
