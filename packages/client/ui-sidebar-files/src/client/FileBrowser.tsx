/**
 * A tree of any directory of the Host, for a surface of its own: the same rows, search, watches and kept state as the
 * Sidebar's, of a directory its owner names instead of a Session's. The owner draws what stands above the tree, keeps
 * the search control there, and decides what opening a file does.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { PaneId, TabId } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import { relativeDirectoryUnder } from '@deepseek-ai/dsh-util-workspace-path'
import type { WorkspaceDirectoryOrder } from '@deepseek-ai/dsh-api-workspace-files/types'
import type { ContextMenuTarget } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { FilesInjected } from './face.ts'
import { NavigatorView, type NavigatorLook, type NavigatorRows } from './FileNavigator.tsx'
import type { TreeEntry, TreeEntryKind } from './FileTree.tsx'
import type {} from './locales.ts'
import type { createFilesStore } from './store.ts'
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
  /** @returns the selected entries, without those in a selected directory. */
  readonly selected: () => readonly FileBrowserEntry[]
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
  id, signal, directory, current, onOpen, header, order, isCompact, leftOut, startAt, onPlace, menuTarget,
  focus, refresh, scrolled, useContextMenu,
  ...pane
}: FactoryComponentPropsOf<'files.browser'>): ReactNode {
  const paneId = id as PaneId
  const { actions, useStore, collapseAll, selectedEntries, setSearchPreferences, useSearchPreferences } = pane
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
    selected: () => selectedEntries(paneId).map(browserEntry),
  }), [isSearchOpen, toggleSearch, isShowingHidden, setSearchPreferences, directory, refresh, collapseAll, selectedEntries, paneId])
  const rows = useMemo((): NavigatorRows => ({
    onOpen: (_root, paths, how) => { onOpen?.(paths, how) },
    canOpen: () => onOpen !== undefined,
    ...menuTarget === undefined ? {} : {
      triggerProps: (_path, _kind, entries) => getTriggerProps(() => menuTarget(entries().map(browserEntry))),
    },
  }), [onOpen, menuTarget, getTriggerProps])
  // The place is where a tree starts; what the owner keeps of it afterwards does not move the one drawn.
  const [start] = useState({ directory, place: startAt })
  const place = start.directory === directory ? start.place : undefined
  const look = useMemo((): NavigatorLook => ({
    order, isCompact, leftOut, expanded: place?.expanded, scrollTop: place?.scrollTop,
  }), [order, isCompact, leftOut, place])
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
