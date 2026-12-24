/**
 * The search panel's conversations tab (E4, S12 三, 对话, 图 01、02): the Sessions open in cards on the canvas shown,
 * a new one nothing was sent in yet too, each named as its card's tab names it. 2.0 has no conversation tree card yet;
 * the Sessions it lists join this tab when it comes. A row shows whether the Session runs or has replied, and how many
 * cards show it here; ↩ goes to a card it is open in, or opens a new card beside the focused one.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import { workspaceDisplayTitle } from '@deepseek-ai/dsh-api-workspace-controller/default-workspace'
import type { HostObservable, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { FocusTarget } from '@openatelier/canvas/client/contract'
import type {} from '@openatelier/ui-brand/client/plugin-icons'
import type { RowBadge, SearchItem, SearchProvider, SearchRow } from '@openatelier/search/client/contract'
import { CHAT_PLUGIN } from './chat-look.ts'
import type { SessionRow } from './recent.tsx'
import type { CanvasSessions } from './sessions.ts'
import { observe } from './targets.ts'

/** Conversations come first (S12 三). */
export const CONVERSATIONS_TAB_ORDER = 100

/** A Session on the canvas shown. */
interface ConversationItem extends SearchItem {
  readonly id: SessionId
  readonly running: boolean
  readonly unread: boolean
}

/** Running ones first, then the ones that replied, then the latest (S12 三, 没打字时). */
function attentionRank(item: ConversationItem): number {
  if (item.running) return 0
  return item.unread ? 1 : 2
}


const NO_ITEMS: readonly ConversationItem[] = []

/**
 * The conversations tab.
 * @param ctx - the plugin context with the canvas.
 * @param t - the conversation copy.
 * @param sessions - the Sessions in open cards on the canvas, and what a Session opens as.
 * @param rows - every Session with messages, the latest first, with its state and workspace.
 * @returns the provider.
 */
export function conversationsTab(
  ctx: Context, t: TranslateNS<'oaChat'>, sessions: CanvasSessions, rows: HostObservable<readonly SessionRow[]>,
): SearchProvider<ConversationItem> {
  const link = ctx.hostStatus.local.status
  const isOffline = () => link.getSnapshot().state !== 'connected'
  // Sessions live on the backend: while it is not reached the tab finds none and says why (S16 一); cards and commands
  // are this window's and search as usual.
  const items = observe([sessions.openSessions, rows, link], () => {
    if (isOffline()) return NO_ITEMS
    const rowOf = new Map(rows.getSnapshot().map(row => [row.id, row]))
    const open = [...sessions.openSessions.getSnapshot()]
    // A Session nothing was sent in yet has no row and is the newest, so it leads; the rest go by their rows' order.
    const rank = (id: SessionId): number => {
      const row = rowOf.get(id)
      return row === undefined ? Infinity : row.updatedAt
    }
    return open.toSorted(([left], [right]) => rank(right) - rank(left)).map(([id, componentId]): ConversationItem => {
      const row = rowOf.get(id)
      const title = ctx.canvas.titleOf(componentId)?.getSnapshot() || row?.title || t('newSession')
      const workspace = row === undefined ? undefined : workspaceDisplayTitle(row.workspace, t('defaultWorkspace'))
      return {
        id, running: row?.running ?? false, unread: row?.unread ?? false,
        keys: workspace === undefined ? { title } : { title, subtitle: workspace },
      }
    })
  })
  const placesHere = (item: ConversationItem): readonly FocusTarget[] => {
    const canvasId = ctx.canvas.currentCanvas.getSnapshot()
    return ctx.canvas.placesOf(sessions.sceneOf(item.id)).getSnapshot()
      .filter(place => place.canvasId === canvasId)
      .map(({ cardId, componentId }) => ({ cardId, componentId }))
  }
  const row = (item: ConversationItem): SearchRow<ConversationItem> => {
    const right: RowBadge[] = []
    if (item.running) right.push({ label: t('state.running'), tone: 'accent' })
    else if (item.unread) right.push({ label: t('search.replied'), tone: 'accent' })
    const count = placesHere(item).length
    if (count > 1) right.push({ label: t('search.onCanvas', { count }), tone: 'secondary', icon: 'sync-cards' })
    return { icon: item.running ? 'spinner' : ctx.pluginIcons.of(CHAT_PLUGIN).glyph, isIconAccent: item.running, ...right.length > 0 ? { right } : {} }
  }
  return {
    id: 'conversations',
    tab: () => t('chat'),
    placeholder: () => t('search.placeholder'),
    order: CONVERSATIONS_TAB_ORDER,
    candidates: () => items,
    recent: () => items.getSnapshot().toSorted((left, right) => attentionRank(left) - attentionRank(right)),
    row,
    openTargets: placesHere,
    open: (item, how) => {
      // The user chose it, so the camera goes there (S12 五).
      const opening = how.into === 'existing'
        ? ctx.canvas.reveal(how.target.componentId, { userInitiated: true, focus: true })
        : ctx.canvas.open(sessions.sceneOf(item.id), { userInitiated: true, inNewCard: true, ...nearFocused(ctx) })
      opening.catch((error: unknown) => { console.error('Cannot open conversation from search', error) })
      return undefined
    },
    chooserCopy: (_item, count) => ({ head: t('search.choiceHead'), sub: t('search.choiceSub', { count }) }),
    describeOpen: (_item, targets) => {
      if (targets.length === 0) return { icon: 'general/add', text: t('search.openNew') }
      const text = targets.length === 1 ? t('search.openChoose') : t('search.openChooseMany', { count: targets.length })
      return { icon: 'sync-cards', text }
    },
    emptyHint: () => {
      if (isOffline()) return t('search.offline')
      return items.getSnapshot().length === 0 ? t('search.empty') : undefined
    },
  }
}

/** A new card opens beside the focused card (K10). */
function nearFocused(ctx: Context): { readonly near?: FocusTarget['cardId'] } {
  const near = ctx.canvas.focused.getSnapshot()?.cardId
  return near === undefined ? {} : { near }
}
