/**
 * A tree of any directory of the Host, for a surface of its own: the same rows, search, watches and kept state as the
 * Sidebar's, of a directory its owner names instead of a Session's. The owner draws what stands above the tree, keeps
 * the search control there, and decides what opening a file does.
 */
import { useCallback, useMemo, type ReactNode } from 'react'
import type { PaneId, TabId } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import { relativeDirectoryUnder } from '@deepseek-ai/dsh-util-workspace-path'
import type { FilesInjected } from './face.ts'
import { NavigatorView, type NavigatorRows } from './FileNavigator.tsx'
import type {} from './locales.ts'
import type { createFilesStore } from './store.ts'
import css from './FilesBody.module.css'

/** The tree's search bar, as the owner's control over it shows and moves it. */
export interface FileBrowserSearch {
  /** The bar is drawn; hiding it keeps the text and its results. */
  readonly isOpen: boolean
  /** Show the bar with the keyboard in its field, or hide it. */
  readonly toggle: () => void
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
  /** Open a file; without it files are listed greyed. Keep it stable between renders. @param path - its absolute path. */
  readonly onOpen?: ((path: string) => void) | undefined
  /** What stands above the tree. @param search - the search bar. @returns the header. */
  readonly header: (search: FileBrowserSearch) => ReactNode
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
  id, signal, directory, current, onOpen, header, focus, ...pane
}: FactoryComponentPropsOf<'files.browser'>): ReactNode {
  const paneId = id as PaneId
  const { actions, useStore } = pane
  const isOpen = useStore(store => store.byPane[paneId]?.searchBarOpen) === true
  const toggle = useCallback((): void => {
    if (isOpen) actions.searchBarShown(paneId, false)
    else focus(paneId)
  }, [actions, focus, isOpen, paneId])
  const rows = useMemo((): NavigatorRows => ({
    onOpen: (_root, path) => { onOpen?.(path) },
    canOpen: () => onOpen !== undefined,
  }), [onOpen])
  const markedIn = useCallback((root: string): string | undefined => relativeDirectoryUnder(root, current), [current])
  return (
    <div className={css.page} data-files-browser={id}>
      {header({ isOpen, toggle })}
      <div className={css.content} data-files-content>
        <NavigatorView {...pane} paneId={paneId} tabId={id as TabId} signal={signal} contentId={NOTHING_TO_REVEAL}
          page directory={directory} marks="file" markedIn={markedIn} rows={rows} />
      </div>
    </div>
  )
}
