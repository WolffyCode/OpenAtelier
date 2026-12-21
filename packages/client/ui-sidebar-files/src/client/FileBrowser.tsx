/**
 * A tree of any directory of the Host, for a surface of its own: the same rows, search, watches and kept state as the
 * Sidebar's, of a directory its owner names instead of a Session's. The owner draws what stands above the tree, keeps
 * the search control there, and decides what opening a file does.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { PaneId, TabId } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import { relativeDirectoryUnder } from '@deepseek-ai/dsh-util-workspace-path'
import type { OrderableEntry } from '@deepseek-ai/dsh-api-workspace-files/order'
import type { WorkspaceDirectoryOrder } from '@deepseek-ai/dsh-api-workspace-files/types'
import type { ContextMenuTarget } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { ExpandingEnd, FilesInjected } from './face.ts'
import { NavigatorView, type NavigatorLook, type NavigatorRows } from './FileNavigator.tsx'
import type { TreeEntry, TreeEntryKind } from './FileTree.tsx'
import type {} from './locales.ts'
import type { createFilesStore } from './store.ts'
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
  /** @returns the selected entries, without those in a selected directory. */
  readonly selected: () => readonly FileBrowserEntry[]
  /**
   * Select entries and bring the last into sight; ones that are not listed yet count once they are.
   * @param paths - their absolute paths.
   * @param takesKeyboard - whether the keyboard goes to the last.
   */
  readonly select: (paths: readonly string[], takesKeyboard: boolean) => void
  /** Open a directory whose row is there. @param path - its absolute path. */
  readonly openDirectory: (path: string) => void
  /**
   * Open a directory and everything in it, level by level, but for links.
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
  /** Where the tree is scrolled to, in px. */
  readonly scrollTop: number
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
  /** What stands above the tree. @param controls - what the header's controls and menus do. @returns the header. */
  readonly header: (controls: FileBrowserControls) => ReactNode
  /** The order of every directory; directories first, then by name, without it. Keep it stable between renders. */
  readonly order?: WorkspaceDirectoryOrder | undefined
  /** Draw a directory whose only entry is a directory in one row with it. */
  readonly isCompact?: boolean | undefined
  /** Names the tree leaves out even while hidden entries are shown. Keep it stable between renders. */
  readonly leftOut?: ReadonlySet<string> | undefined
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
  /** Absolute path of the directory something dragged would go into; {@link directory} itself is the owner's to mark. */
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

/** An entry a command is for. */
export interface FileBrowserEntry {
  /** Its absolute path. */
  readonly path: string
  readonly name: string
  readonly type: TreeEntryKind
  readonly isReadOnly: boolean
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
 * @param props - the directory, the mark, what a file does and the header, with the store records, the face and copy.
 * @returns the header above the tree.
 */
export function FileBrowser({
  id, signal, directory, current, onOpen, header, order, isCompact, leftOut, naming, dimmed, onRename, startAt, onPlace, menuTarget,
  colors, dropInto, isDraggable, onExpandAll,
  focus, refresh, scrolled, useContextMenu,
  ...pane
}: FactoryComponentPropsOf<'files.browser'>): ReactNode {
  const paneId = id as PaneId
  const {
    actions, useStore, collapseAll, selectedEntries, selectEntries, openDirectory, expandAll, listedIn, setQuery,
    setSearchPreferences, useSearchPreferences,
  } = pane
  const { getTriggerProps } = useContextMenu()
  const isSearchOpen = useStore(store => store.byPane[paneId]?.searchBarOpen) === true
  const isShowingHidden = useSearchPreferences(directory)?.showHidden === true
  const toggleSearch = useCallback((): void => {
    if (isSearchOpen) actions.searchBarShown(paneId, false)
    else focus(paneId)
  }, [actions, focus, isSearchOpen, paneId])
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
    selected: () => selectedEntries(paneId).map(browserEntry),
    select: (paths, takesKeyboard) => { selectEntries(paneId, paths, takesKeyboard) },
    openDirectory: (path) => { openDirectory(paneId, path) },
    expandAll: (path, skips, signal) => expandAll(paneId, path, skips, signal),
    listedIn: path => listedIn(paneId, path),
  }), [
    isSearchOpen, toggleSearch, isShowingHidden, setSearchPreferences, directory, refresh, collapseAll, selectedEntries, selectEntries,
    openDirectory, expandAll, listedIn, actions, setQuery, paneId,
  ])
  const rows = useMemo((): NavigatorRows => ({
    onOpen: (_root, paths, how) => { onOpen?.(paths, how) },
    canOpen: () => onOpen !== undefined,
    ...onRename === undefined ? {} : { onRename: (entry: TreeEntry) => { onRename(browserEntry(entry)) } },
    ...onExpandAll === undefined ? {} : { onExpandAll: (entry: TreeEntry) => { onExpandAll(entry.path) } },
    ...menuTarget === undefined ? {} : {
      triggerProps: (_path, _kind, entries) => getTriggerProps(() => menuTarget(entries().map(browserEntry))),
    },
  }), [onOpen, onRename, onExpandAll, menuTarget, getTriggerProps])
  // The place is where a tree starts; what the owner keeps of it afterwards does not move the one drawn.
  const [start] = useState({ directory, place: startAt })
  const place = start.directory === directory ? start.place : undefined
  const treeNaming = useMemo((): NavigatorLook['naming'] => {
    if (naming === undefined) return undefined
    const { type, path, field } = naming
    if (type === 'rename') return { type, key: path, field }
    // The tree knows its root without the separator a file system's own root ends with.
    return { type, level: path === directory ? treeRootOf(path) : path, field }
  }, [naming, directory])
  const look = useMemo((): NavigatorLook => ({
    order, isCompact, leftOut, dimmed, colors, dropInto, isDraggable, naming: treeNaming,
    expanded: place?.expanded, scrollTop: place?.scrollTop,
  }), [order, isCompact, leftOut, dimmed, colors, dropInto, isDraggable, treeNaming, place])
  const markedIn = useCallback((root: string): string | undefined => relativeDirectoryUnder(root, current), [current])

  const expanded = useStore(store => store.byPane[paneId]?.tree?.root === directory ? store.byPane[paneId].tree.expanded : undefined)
  const scrollTop = useRef(place?.scrollTop ?? 0)
  const tellPlace = useCallback((): void => {
    if (expanded === undefined) return
    onPlace?.({ expanded: expanded.filter(path => path !== directory), scrollTop: scrollTop.current })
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
      {header(controls)}
      <div className={css.content} data-files-content>
        <NavigatorView {...pane} scrolled={onScrolled} paneId={paneId} tabId={id as TabId} signal={signal} contentId={NOTHING_TO_REVEAL}
          page directory={directory} marks="file" markedIn={markedIn} rows={rows} look={look} />
      </div>
    </div>
  )
}

function browserEntry({ path, name, meta }: TreeEntry): FileBrowserEntry {
  return { path, name, type: meta?.kind ?? 'other', isReadOnly: meta?.isReadOnly === true }
}
