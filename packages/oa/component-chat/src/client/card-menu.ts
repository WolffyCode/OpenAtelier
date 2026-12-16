/**
 * What a chat card adds to its header menu (spec 4-12, 实施方案 §3.6): the line naming the conversation's workspace
 * and host at the top, and the conversation's own actions in the middle. Session actions have one owner, DSH's
 * `session` menu target; the card resolves that target and shows its actions, so nothing is registered twice.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type { MenuAction, MenuActionView } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { CANVAS_CARD_MENU_TARGET, type CanvasCardMenuTarget } from '@openatelier/canvas/client/contract'
import { toDshSessionId } from '@openatelier/chat-content-embedded/session-ids'
import { CHAT_KIND } from '../contract.ts'
import type { Targets } from './targets.ts'

/** The header line sits above the canvas's own card items (canvas menus.ts orders them from 10). */
const HEADER_LINE_ORDER = 0
/** The conversation's actions sit between the canvas's card items and "Close this card" (canvas menus.ts, 90). */
const SESSION_ACTIONS_ORDER = 50

/** The conversation a card shows, as DSH's `session` menu target names it. */
interface ShownSession {
  readonly sessionId: SessionId
  readonly displayTitle: string
}

/**
 * Register the chat card's header menu items.
 * @param ctx - the chat plugin scope.
 * @param targets - the conversation target registry, which validates a component's state.
 * @param t - the plugin's copy.
 * @returns the disposer.
 */
export function registerCardMenu(ctx: Context, targets: Targets, t: (key: 'thisMachine') => string): () => void {
  const shownSessionOf = ({ cardId }: CanvasCardMenuTarget): ShownSession | undefined => {
    const card = ctx.canvas.cards.getSnapshot().find(summary => summary.id === cardId)
    const shown = ctx.canvas.components.getSnapshot().find(summary => summary.id === card?.selected)
    if (shown?.kind !== CHAT_KIND) return undefined
    const state = targets.state.safeParse(shown.state)
    if (!state.success) return undefined
    // eslint-disable-next-line typescript/no-unnecessary-condition -- Plugins add target kinds outside this TS project.
    if (state.data.target.type !== 'session') return undefined
    const sessionId = toDshSessionId(state.data.target.session)
    const summary = ctx.sessions.list.getSnapshot().byId[sessionId]
    if (summary === undefined) return undefined
    return { sessionId, displayTitle: summary.displayTitle }
  }

  const headerLine = (target: CanvasCardMenuTarget): readonly MenuAction[] => {
    const session = shownSessionOf(target)
    if (session === undefined) return []
    const workspace = ctx.workspaces.list.getSnapshot().items.find(item => item.sessionIds.includes(session.sessionId))
    const workspaceName = workspace === undefined ? undefined : workspace.title || workspace.path
    // The branch has no source on the canvas yet, so the line names only what it knows.
    const parts = [workspaceName, t('thisMachine')].filter(part => part !== undefined && part !== '')
    return [{ id: 'where', label: parts.join(' · '), disabled: true }]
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
  // DSH puts some session actions after component content in its own popup (afterContent); on the card they all stay
  // in the conversation's group, above "Close this card" (spec 4-12).
  const toCardAction = (session: ShownSession) => ({ afterContent: _afterContent, ...view }: MenuActionView): MenuAction => {
    if (view.children !== undefined) return { ...view, children: view.children.map(toCardAction(session)) }
    return { ...view, run: () => runSessionAction(session, view.id) }
  }
  const sessionActions = async (target: CanvasCardMenuTarget, signal: AbortSignal): Promise<readonly MenuAction[]> => {
    const session = shownSessionOf(target)
    if (session === undefined) return []
    const resolution = ctx.contextMenus.resolve({ kind: 'session', value: session })
    signal.addEventListener('abort', () => { resolution.dispose() }, { once: true })
    await resolution.ready
    const views = resolution.source.getSnapshot()
    resolution.dispose()
    const actions = views.map(toCardAction(session))
    const [first, ...rest] = actions
    if (first === undefined) return []
    return [{ ...first, separatorBefore: true }, ...rest]
  }

  const releases = [
    ctx.contextMenus.register({
      id: 'component-chat.card-header', target: CANVAS_CARD_MENU_TARGET, order: HEADER_LINE_ORDER, resolve: headerLine,
    }),
    ctx.contextMenus.register({
      id: 'component-chat.card-session', target: CANVAS_CARD_MENU_TARGET, order: SESSION_ACTIONS_ORDER, resolve: sessionActions,
    }),
  ]
  return () => {
    for (const release of releases) release()
  }
}
