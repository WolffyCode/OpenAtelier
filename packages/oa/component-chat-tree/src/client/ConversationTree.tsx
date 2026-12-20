/** Standalone host of the workspace section of the sidebar. */
import type { SidebarSectionHookContext } from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './ConversationTree.module.css'

type Props = PropsRuntime<'canvas.component.body'> & PropsRenderSlots<'sidebar.workspaces'>

// The tab is always expanded. There is no navigation above the list to share its scroll distance.
const section = { bindScrollerRef: () => {} }
const hookContext: SidebarSectionHookContext = { useSectionScroller: () => section }
const owner = { wide: true, expandSidebar: () => {} }

/**
 * Render the same section the sidebar offers when expanded.
 * @param props - canvas body render capabilities.
 * @returns The workspace browser in its own size container.
 */
export function ConversationTree({ renderSlot }: Props) {
  return (
    <div className={css.viewport}>
      {renderSlot('sidebar.workspaces', owner, { hookContext })}
    </div>
  )
}
