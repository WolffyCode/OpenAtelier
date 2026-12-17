/**
 * What a chat tab puts first in its right-click menu (卡片实现规格 3.3, 9.3): the conversation's own actions. Session
 * actions have one owner, DSH's `session` menu target; the tab resolves that target and shows its actions, so nothing
 * is registered twice. Actions that open a submenu stay in DSH's own menus.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type { MenuActionView } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { CanvasTabMenuItem, ComponentRef } from '@openatelier/canvas/client/contract'
import { toDshSessionId } from '@openatelier/chat-content-embedded/session-ids'
import type { CHAT_KIND } from '../contract.ts'

/** The conversation a tab shows, as DSH's `session` menu target names it. */
interface ShownSession {
  readonly sessionId: SessionId
  readonly displayTitle: string
}

/**
 * The tab menu of the chat kind.
 * @param ctx - the chat plugin scope.
 * @returns the kind's `tabMenu`: the conversation's actions, none for a tab that shows no Session yet.
 */
export function chatTabMenu(ctx: Context): (ref: ComponentRef<typeof CHAT_KIND>) => Promise<readonly CanvasTabMenuItem[]> {
  const shownSessionOf = ({ state: { target } }: ComponentRef<typeof CHAT_KIND>): ShownSession | undefined => {
    // eslint-disable-next-line typescript/no-unnecessary-condition -- Plugins add target kinds outside this TS project.
    if (target.type !== 'session') return undefined
    const sessionId = toDshSessionId(target.session)
    const summary = ctx.sessions.list.getSnapshot().byId[sessionId]
    if (summary === undefined) return undefined
    return { sessionId, displayTitle: summary.displayTitle }
  }

  // The shared popup ends DSH's resolution before it runs an item, so an item resolves the target afresh and selects
  // the same action there: DSH checks the session again at that moment, as its own menu does.
  const runSessionAction = async (session: ShownSession, actionId: string): Promise<void> => {
    const fresh = ctx.contextMenus.resolve({ kind: 'session', value: session })
    try {
      await fresh.ready
      fresh.select(actionId)
    } finally {
      fresh.dispose()
    }
  }
  const toTabItem = (session: ShownSession) => (view: MenuActionView): CanvasTabMenuItem => ({
    id: view.id,
    label: view.label,
    ...view.commandId === undefined ? {} : { commandId: view.commandId },
    ...view.separatorBefore === true ? { separatorBefore: true } : {},
    // DSH greys an action it cannot run now without always saying why; the row is greyed with what it says.
    ...view.disabled === true ? { enabled: () => view.disabledReason ?? '' } : {},
    run: () => runSessionAction(session, view.id),
  })

  return async (ref) => {
    const session = shownSessionOf(ref)
    if (session === undefined) return []
    const resolution = ctx.contextMenus.resolve({ kind: 'session', value: session })
    try {
      await resolution.ready
      const views = resolution.source.getSnapshot().filter(view => view.children === undefined)
      const [first, ...rest] = views.map(toTabItem(session))
      if (first === undefined) return []
      const { separatorBefore: _first, ...leading } = first
      return [leading, ...rest]
    } finally {
      resolution.dispose()
    }
  }
}
