import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type {} from '@deepseek-ai/dsh-client-shortcuts/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { Context } from '@deepseek-ai/cordis'
import type { SyncedConfig } from '@deepseek-ai/dsh-client-config/types'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { parseSubagentChatAddress } from '@deepseek-ai/dsh-client-ui-subagent/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { ReferenceChatChoice, ReferenceChatChooser } from '@deepseek-ai/dsh-client-ui-reference/client'
import { CANVAS_FILES_MENU_TARGET, type Availability, type CanvasComponentType, type UnfinishedWork } from '@openatelier/canvas/client/contract'
import { toDshSessionId } from '@openatelier/chat-content-embedded/session-ids'
import { ISLAND_ITEM_SLOT, ISLAND_ORDER } from '@openatelier/shell/client/contract'
import { CHAT_KIND, type ChatComponentService, type ChatContentProvider } from '../contract.ts'
import type { Config } from '../index.ts'
import { ChatBody, contentHook } from './content.tsx'
import { IslandSearch, IslandSessions, NewSession, type IslandKeys } from './island.tsx'
import { SessionsPanel, sessionsPanelStore } from './sessions-panel.tsx'
import { recentSessions } from './recent.tsx'
import { SEARCH_TOGGLE_COMMAND } from '@openatelier/search/client/contract'
import { registerCardMenu } from './card-menu.ts'
import { conversationsTab } from './search-provider.ts'
import { AddToConversation } from './add-to-conversation.ts'
import {
  CHAT_COLOR, CHAT_GLYPH, CONVERSATION_MENU_ICON, ConversationMenuIcon, NEW_CONVERSATION_MENU_ICON, NewConversationMenuIcon,
} from './menu-icons.tsx'
import { CanvasSessions, conversationTargetOf } from './sessions.ts'
import { StartingChat, StartingDrafts } from './starting.tsx'
import { observe, sessionTarget, Targets } from './targets.ts'

const implementation = '@openatelier/component-chat#chat'
const locale = 'oaChat'
const en = {
  sessions: 'Sessions', recent: 'Recent sessions', filter: 'Find sessions', opening: 'This session is opening.',
  restore: 'Unarchive', locate: 'On this canvas', unread: 'Unread', 'state.running': 'Running', defaultWorkspace: 'Default workspace',
  filters: 'Show', 'filter.all': 'All', 'filter.running': 'Running', 'filter.unread': 'Unread', 'filter.archived': 'Archived',
  noMatch: 'No session matches "{query}"', emptyFilter: 'No sessions here',
  'time.now': 'now', 'time.minutes': '{n} min', 'time.hours': '{n} h', 'time.yesterday': 'yesterday',
  'time.weekday.0': 'Sun', 'time.weekday.1': 'Mon', 'time.weekday.2': 'Tue', 'time.weekday.3': 'Wed', 'time.weekday.4': 'Thu',
  'time.weekday.5': 'Fri', 'time.weekday.6': 'Sat',
  pin: 'Pin to canvas', later: 'Later',
  back: 'Back', close: 'Close',
  sessionsUnread: 'Sessions · {count} unread', search: 'Search', searchHint: 'Find sessions, cards, canvases and commands',
  chat: 'Chat', newSession: 'New session',
  unsupported: 'This conversation cannot be displayed yet.', conflict: 'Two providers claimed this conversation.',
  loading: 'Loading…', retry: 'Retry', noWorkspace: 'Choose a workspace first.', thisMachine: 'This computer',
  'starting.placeholder': 'Describe what you want to build',
  'search.placeholder': 'Search sessions', 'search.replied': 'Replied', 'search.onCanvas': '{count} on this canvas',
  'search.openNew': '↩ Not open — opens in a new card', 'search.openChoose': '↩ Already open — choose where',
  'search.openChooseMany': '↩ {count} on this canvas — choose where',
  'search.empty': 'No conversation tree card and no open session on this canvas yet',
  'unfinished.running': 'Still running',
  'search.choiceHead': 'Which card?', 'search.choiceSub': 'Cards open here: {count}',
  'addTo.new': 'New conversation', 'addTo.choose': 'Add to chat…', 'drop.into': 'Into the input of “{name}”',
}
const zh = {
  sessions: '会话', recent: '最近的会话', filter: '找会话', opening: '这个会话正在打开。',
  restore: '取消归档', locate: '在这张画布上', unread: '未读', 'state.running': '在跑', defaultWorkspace: '默认工作区',
  filters: '显示', 'filter.all': '全部', 'filter.running': '在跑', 'filter.unread': '未读', 'filter.archived': '已归档',
  noMatch: '没有对得上「{query}」的会话', emptyFilter: '这一栏没有会话',
  'time.now': '刚刚', 'time.minutes': '{n} 分钟', 'time.hours': '{n} 小时', 'time.yesterday': '昨天',
  'time.weekday.0': '周日', 'time.weekday.1': '周一', 'time.weekday.2': '周二', 'time.weekday.3': '周三', 'time.weekday.4': '周四',
  'time.weekday.5': '周五', 'time.weekday.6': '周六',
  pin: '钉到画布', later: '以后',
  back: '返回', close: '关闭',
  sessionsUnread: '会话 · {count} 个未读', search: '搜索', searchHint: '找会话、卡片、画布和命令',
  chat: '对话', newSession: '新会话',
  unsupported: '这一版还画不了', conflict: '这个会话有两种画法，出错了',
  loading: '正在加载……', retry: '重试', noWorkspace: '请先选择工作区', thisMachine: '本机',
  'starting.placeholder': '描述你想要构建的内容',
  'search.placeholder': '搜会话', 'search.replied': '回了话', 'search.onCanvas': '这张画布上 {count} 张',
  'search.openNew': '↩ 没开着，新建卡片打开', 'search.openChoose': '↩ 已经开着，先选去哪',
  'search.openChooseMany': '↩ 这张画布上 {count} 张，先选去哪',
  'search.empty': '这张画布上还没有对话树卡，也没有开着的会话',
  'unfinished.running': '还在跑',
  'search.choiceHead': '去哪一张？', 'search.choiceSub': '开在 {count} 张卡里',
  'addTo.new': '新开一个对话', 'addTo.choose': '添加到对话…', 'drop.into': '放进「{name}」的输入框',
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    oaChat: keyof typeof en
  }
}

// Commands registered by ui-workspace (packages/client/ui-workspace/src/client/shortcuts.ts); the island shows their keys.
const NEW_SESSION_COMMAND = 'session.new'

/**
 * Follow a command's effective keycaps in the shortcut catalog, so a user rebinding shows on the island.
 * @param ctx - plugin scope with the shortcuts service.
 * @param id - the command.
 * @returns the keycaps, empty while the command is absent or unbound.
 */
function commandKeys(ctx: Context, id: string): IslandKeys {
  const catalog = ctx.shortcuts.catalog
  return observe([catalog], () => catalog.getSnapshot().find(entry => entry.id === id)?.keys ?? [])
}

/** Services required to present conversations and handle workspace navigation. */
export const inject = ['canvas', 'contextMenus', 'slots', 'locale', 'sessions', 'workspaces', 'uiWorkspace', 'hosts', 'shortcuts', 'uiSession', 'uiSession.sessionStatus', 'remote', 'search']

/**
 * @param ctx - browser plugin scope.
 * @param config - live content resolution deadline.
 */
export function apply(ctx: Context, config: SyncedConfig<Config>): void {
  const targets = new Targets()
  const providers = createSnapshotStore<readonly ChatContentProvider[]>([])
  const starting = new StartingDrafts(providers)
  const sessions = new CanvasSessions(ctx, targets, starting)
  const addTo = new AddToConversation(ctx, sessions, providers, () => t('newSession'))
  const recent = recentSessions(ctx, sessions)
  const service: ChatComponentService = {
    sessionsOnCanvas: sessions.sessionsOnCanvas,
    registerTargetType: definition => targets.register(definition),
    registerContentProvider(provider) {
      if (providers.getSnapshot().some(item => item.id === provider.id)) throw new Error('Duplicate provider: ' + provider.id)
      providers.set([...providers.getSnapshot(), provider])
      let active = true
      return () => {
        if (!active) return
        active = false
        providers.set(providers.getSnapshot().filter(item => item !== provider))
      }
    },
  }
  ctx.provide('chatComponent', service)
  ctx.effect(() => ctx.locale.register(locale, { en, zh }), 'component-chat: locale')
  const t = ctx.locale.bind(locale)
  ctx.effect(() => targets.register(sessionTarget), 'component-chat: sessions')
  const type: CanvasComponentType = {
    kind: CHAT_KIND, implementation, label: () => t('chat'), glyph: CHAT_GLYPH, color: CHAT_COLOR, order: 10,
    defaultSize: { w: 440, h: 360 }, minSize: { w: 260, h: 180 },
    host: 'per-host', multiple: true,
    start: context => sessions.start(context),
    state: targets.state,
    identity: state => targets.identity(state),
    accepts: {
      'openatelier.core/conversation': ({ target }) => targets.has(target.type) ? { target } : undefined,
      // A sub-agent a conversation names by its address opens as that sub-agent's own conversation (S9 「子 agent」).
      'openatelier.core/subagent': ({ address }) => {
        const session = parseSubagentChatAddress(address)
        return session === undefined ? undefined : { target: conversationTargetOf(session) }
      },
    },
    // What a conversation opens all goes into one card of its own out of the box (S9 出厂默认, owner 2026-12-17).
    opens: [
      { scene: 'openatelier.core/code', rule: 'pin' },
      { scene: 'openatelier.core/document', rule: 'pin' },
      { scene: 'openatelier.core/image', rule: 'pin' },
      { scene: 'openatelier.core/web', rule: 'pin' },
      { scene: 'openatelier.core/subagent', rule: 'pin' },
    ],
    // Files from the system dropped on a chat card go into its input (S9 L6).
    filesDropLabel: ref => t('drop.into', { name: ctx.canvas.titleOf(ref.id)?.getSnapshot() ?? t('chat') }),
    title: ({ state: { target } }) => observe([ctx.sessions.list], () => {
      // eslint-disable-next-line typescript/no-unnecessary-condition -- Plugins add target kinds outside this TS project.
      if (target.type !== 'session') return t('chat')
      return ctx.sessions.list.getSnapshot().byId[toDshSessionId(target.session)]?.title?.trim() || t('newSession')
    }),
    // A conversation whose agent is still on its turn is not finished: closing its tab asks first (卡片实现规格 8.3). A
    // draft is not unfinished work, it stays with the Session.
    unfinished: ({ state: { target } }) => observe<UnfinishedWork | undefined>([ctx.sessions.list, ctx.uiSession.sessionStatus], () => {
      // eslint-disable-next-line typescript/no-unnecessary-condition -- Plugins add target kinds outside this TS project.
      if (target.type !== 'session') return undefined
      const id = toDshSessionId(target.session)
      const status = ctx.uiSession.sessionStatus.getSnapshot().get(id)
      const isRunning = status?.running ?? ctx.sessions.list.getSnapshot().byId[id]?.running ?? false
      return isRunning ? { kind: 'running', detail: t('unfinished.running') } : undefined
    }),
    availability: ({ state: { target } }) => observe<Availability>(
      [ctx.sessions.list, ctx.workspaces.list, targets.revision], () => {
        if (!targets.has(target.type)) return { kind: 'needs-plugin', label: () => target.type }
        // eslint-disable-next-line typescript/no-unnecessary-condition -- Plugins add target kinds outside this TS project.
        if (target.type !== 'session') return { kind: 'ok' }
        const id = toDshSessionId(target.session)
        if (ctx.workspaces.list.getSnapshot().archivedSessionIds.includes(id)) {
          return { kind: 'archived', restore: () => ctx.uiWorkspace.unarchiveSession(id) }
        }
        const list = ctx.sessions.list.getSnapshot()
        if (!list.byId[id] && !target.parent) return { kind: 'missing' }
        return { kind: 'ok' }
      },
    ),
  }
  ctx.effect(() => ctx.canvas.registerType(type), 'component-chat: kind')
  ctx.effect(() => sessions.watch(), 'component-chat: draft ownership')
  ctx.effect(() => ctx.search.register(conversationsTab(ctx, t, sessions, recent.rows)), 'component-chat: search tab')
  const timeout = () => {
    const limit = config.contentResolveTimeoutMs.get()
    if (limit === undefined) throw new Error('Missing contentResolveTimeoutMs')
    return limit
  }
  ctx.effect(() => ctx.slots.inject('canvas.component.body', () => ctx.slots.register({
    name: 'canvas.component.body', key: implementation, locale,
    children: { 'oa.chat.content': { kind: 'keyed', scope: 'root', inject: { hooks: { chatContentInfo: contentHook } } } },
    inject: () => ({ providers, timeout }),
  }, ChatBody)), 'component-chat: content')
  ctx.effect(() => ctx.slots.inject('canvas.component.starting', () => ctx.slots.register({
    name: 'canvas.component.starting', key: implementation, locale,
    inject: () => ({ drafts: starting }),
  }, StartingChat)), 'component-chat: starting')
  const panel = sessionsPanelStore()
  ctx.effect(() => ctx.slots.inject(ISLAND_ITEM_SLOT, () => ctx.slots.register({
    name: ISLAND_ITEM_SLOT, id: 'component-chat.sessions', order: ISLAND_ORDER.sessions, locale,
    inject: () => ({ togglePanel: panel.toggle, hooks: { unreadCount: recent.unreadCount, sessionsPanel: panel.store } }),
  }, IslandSessions)), 'component-chat: island sessions')
  ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'component-chat.sessions-panel', locale,
    inject: () => ({
      recent, close: panel.close, folds: panel.folds, startSession: () => { ctx.uiWorkspace.startSession() },
      hooks: { sessionsPanel: panel.store },
    }),
  }, SessionsPanel)), 'component-chat: sessions panel')
  ctx.effect(() => ctx.slots.inject(ISLAND_ITEM_SLOT, () => ctx.slots.register({
    name: ISLAND_ITEM_SLOT, id: 'component-chat.new', order: ISLAND_ORDER.newSession, locale,
    inject: () => ({ start: () => { ctx.uiWorkspace.startSession() }, hooks: { newSessionKeys: commandKeys(ctx, NEW_SESSION_COMMAND) } }),
  }, NewSession)), 'component-chat: new session')
  ctx.effect(() => ctx.slots.inject('contextMenu.icon', function* () {
    yield ctx.slots.register({ name: 'contextMenu.icon', key: CONVERSATION_MENU_ICON }, ConversationMenuIcon)
    yield ctx.slots.register({ name: 'contextMenu.icon', key: NEW_CONVERSATION_MENU_ICON }, NewConversationMenuIcon)
  }), 'component-chat: menu icons')
  // A file's 「添加到对话…」 lists the conversations on this canvas, the canvas being where they are all seen (S9 七).
  ctx.inject(['referenceChatTargets'], (chooserCtx) => {
    const chooser: ReferenceChatChooser = {
      choices: async (origin, signal) => [
        ...(await addTo.choices(signal)).map((choice): ReferenceChatChoice => ({
          id: choice.componentId, label: choice.title, icon: { key: CONVERSATION_MENU_ICON }, disabled: !choice.canTake,
          add: references => addTo.add(choice.componentId, references),
        })),
        {
          id: 'new', label: t('addTo.new'), icon: { key: NEW_CONVERSATION_MENU_ICON }, separatorBefore: true,
          add: references => addTo.inNew(origin, componentId => addTo.add(componentId, references)),
        },
      ],
    }
    chooserCtx.effect(() => chooserCtx.referenceChatTargets.register(chooser), 'component-chat: add to conversation')
  })
  // Files let go on the empty canvas: the same choice of conversation, then they go in as if dropped on it (S9 L6).
  ctx.effect(() => ctx.contextMenus.register({
    id: 'component-chat.files', target: CANVAS_FILES_MENU_TARGET, order: 10,
    resolve: async ({ files }, signal) => [{
      id: 'addToChat', label: t('addTo.choose'), icon: { key: CONVERSATION_MENU_ICON },
      children: [
        ...(await addTo.choices(signal)).map(choice => ({
          id: `to:${choice.componentId}`, label: choice.title, icon: { key: CONVERSATION_MENU_ICON }, disabled: !choice.canTake,
          run: () => addTo.addFiles(choice.componentId, files),
        })),
        {
          id: 'new', label: t('addTo.new'), icon: { key: NEW_CONVERSATION_MENU_ICON }, separatorBefore: true,
          run: () => addTo.inNew(undefined, componentId => addTo.addFiles(componentId, files)),
        },
      ],
    }],
  }), 'component-chat: files on the empty canvas')
  ctx.effect(() => ctx.slots.inject(ISLAND_ITEM_SLOT, () => ctx.slots.register({
    name: ISLAND_ITEM_SLOT, id: 'component-chat.search', order: ISLAND_ORDER.search, locale,
    inject: () => ({
      toggle: () => { ctx.search.toggle() },
      hooks: { searchKeys: commandKeys(ctx, SEARCH_TOGGLE_COMMAND), searchOpen: ctx.search.isOpen },
    }),
  }, IslandSearch)), 'component-chat: search')
  ctx.effect(() => registerCardMenu(ctx, targets, t), 'component-chat: card menu')
  ctx.effect(() => ctx.uiWorkspace.registerNavigationOwner(sessions), 'component-chat: navigation')
}
