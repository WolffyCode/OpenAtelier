/**
 * The tab as the document preview reads one. The preview is DSH's and speaks of the right Sidebar's tabs; a canvas tab
 * answers with the same facts: its id, its lifetime, the file's address and the line last asked for.
 * @module
 */
import { useMemo } from 'react'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { PaneId, TabId } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import type { SidebarRightTabInfo, UseSidebarRightTabInfo } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CanvasComponentInfo } from '@openatelier/canvas/client/contract'
import { EDITOR_KIND, type EditorKind } from '../../contract.ts'
import type { EditorSession } from '../sessions.ts'
import { useObserved } from '@openatelier/canvas/client/use-observed'

/** What stands around the preview in the Sidebar, where it is always unfolded beside the conversation. */
const SURROUNDINGS: SidebarRightTabInfo['sidebar'] = { expanded: true, fullscreen: false }

/** The commands of a Sidebar tab, answered for a canvas tab: the canvas opens and arranges tabs, the preview does not. */
function actionsOf(actions: CanvasComponentInfo<EditorKind>['actions']): SidebarRightTabInfo['tab']['actions'] {
  return {
    bindCommands: () => () => {},
    openResource: () => {},
    openTab: () => {},
    close: () => { void actions.close() },
  }
}

/**
 * The preview's reader of a canvas tab.
 * @param session - the tab's model.
 * @param info - what the canvas hands the tab's body.
 * @returns the hook the preview reads the tab by; the same session and body give an equal reader.
 */
export function tabInfoOf(session: EditorSession, info: CanvasComponentInfo<EditorKind>): UseSidebarRightTabInfo {
  const isVisible: HostObservable<boolean> = info.component.visible
  const panel = { id: brandString<PaneId>(info.component.cardId), isFloating: false }
  const actions = actionsOf(info.actions)
  return function useTabInfo(): SidebarRightTabInfo {
    const visible = useObserved(isVisible)
    const { line, revision } = useObserved(session.navigation)
    return useMemo(() => ({
      sidebar: SURROUNDINGS,
      panel,
      tab: {
        id: brandString<TabId>(session.tabId), kind: EDITOR_KIND, contentId: session.address,
        title: session.snapshot.getSnapshot().title, visible, signal: session.signal, actions,
        navigation: { address: session.address, params: line === undefined ? undefined : { line }, revision },
      },
    }), [visible, line, revision])
  }
}
