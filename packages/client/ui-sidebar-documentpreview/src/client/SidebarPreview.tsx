/**
 * The document preview as a right-Sidebar tab: the `document.preview` Factory with what only the Sidebar has around
 * it, the pane's workspace navigator, the header path's context menu, and the files page that takes over a tab whose
 * address names a directory. Registered under `sidebar.right.pane.tab` as `text`.
 */
import { useMemo } from 'react'
import type { ReactNode } from 'react'
import { selectSessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { TabId } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import type { UseSidebarRightTabInfo } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { InjectFace, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { revealableDirectory } from './directory-handoff.ts'
import type { SidebarSurroundings } from './TextPreview.tsx'

/** Private registration inputs; the framework binds each `hooks` source to its `use<Name>` hook. */
export interface SidebarPreviewInjected {
  readonly hooks: {
    /** Whether the `files` page type is registered to show a directory, bound to `useDirectoryPreviews`. */
    readonly directoryPreviews: ObservableSnapshot<boolean>
  }
}

/** The tab, its Session, and the files page's registration. */
export type SidebarPreviewProps =
  & PropsRuntime<'sidebar.right.pane.tab'>
  & PropsRenderFactories
  & InjectFace<SidebarPreviewInjected>

/**
 * The tab reader the preview keeps its view state by. A tab id counts within one Session's layout, while the preview
 * is shared by every Session, so the id handed on names the Session too.
 * @param useTabInfo - the Sidebar's reader.
 * @param sessionId - the Session whose layout holds the tab.
 * @returns the reader with an id unique across Sessions.
 */
function sessionTabInfo(useTabInfo: UseSidebarRightTabInfo, sessionId: SessionId): UseSidebarRightTabInfo {
  return function useSessionTabInfo() {
    const info = useTabInfo()
    return useMemo(() => ({ ...info, tab: { ...info.tab, id: `${sessionId}/${info.tab.id}` as TabId } }), [info])
  }
}

/**
 * Draw a file tab of the right Sidebar.
 * @param props - composed slot props.
 * @returns the document with the Sidebar's surroundings.
 */
export function SidebarPreview({
  useTabInfo, sessionId, useSessions, useContextMenu, useDirectoryPreviews, renderFactorySlot,
}: SidebarPreviewProps): ReactNode {
  const { panel } = useTabInfo()
  const { getTriggerProps } = useContextMenu()
  const cwd = useSessions(sessions => selectSessionDirectory(sessions, sessionId))
  const isBrowsable = useDirectoryPreviews(isRegistered => isRegistered)
  const useSessionTabInfo = useMemo(() => sessionTabInfo(useTabInfo, sessionId), [useTabInfo, sessionId])
  const sidebar: SidebarSurroundings = {
    useTabInfo,
    pathTrigger: (path, line) => getTriggerProps({
      kind: 'file', value: { sessionId, path, paneId: panel.id, ...line === undefined ? {} : { line } },
    }),
    canReveal: file => isBrowsable && revealableDirectory(file, sessionId, cwd),
  }
  return renderFactorySlot('document.preview', { useTabInfo: useSessionTabInfo, sidebar })
}
