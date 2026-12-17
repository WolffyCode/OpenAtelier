import { HarnessError } from '@deepseek-ai/dsh-error'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { Context } from '@deepseek-ai/cordis'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SyncedConfig } from '@deepseek-ai/dsh-client-config/types'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { parseSubagentChatAddress } from '@deepseek-ai/dsh-client-ui-subagent/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { ReferenceChatChoice, ReferenceChatChooser } from '@deepseek-ai/dsh-client-ui-reference/client'
import { CANVAS_FILES_MENU_TARGET, type Availability, type CanvasComponentType, type TabActivity } from '@openatelier/canvas/client/contract'
import { toDshSessionId } from '@openatelier/chat-content-embedded/session-ids'
import { BAR_BUTTON_IDS, BAR_BUTTON_SLOT } from '@openatelier/shell/client/contract'
import { CHAT_KIND, type ChatComponentService, type ChatContentProvider } from '../contract.ts'
import type { Config } from '../index.ts'
import { ChatBody, contentHook } from './content.tsx'
import { BAR_BUTTON_ICONS, NewSessionButton, SearchButton, SessionsButton, type CommandKeys } from './bar-buttons.tsx'
import { SessionsPanel, sessionsPanelStore } from './sessions-panel.tsx'
import { recentSessions } from './recent.tsx'
import { SEARCH_TOGGLE_COMMAND } from '@openatelier/search/client/contract'
import { chatTabMenu } from './tab-menu.ts'
import { conversationsTab } from './search-provider.ts'
import { AddToConversation, choiceLook, type ChoiceWords } from './add-to-conversation.ts'
import { CHAT_COLOR, CHAT_GLYPH, CONVERSATION_MENU_ICON, NEW_CONVERSATION_MENU_ICON } from './chat-look.ts'
import { CanvasSessions, conversationTargetOf } from './sessions.ts'
import { OA_CHAT_ALREADY_EXISTS, OA_CHAT_CONFIG_UNAVAILABLE } from './error-codes.ts'
import { StartingChat, StartingDrafts } from './starting.tsx'
import { observe, sessionTarget, Targets } from './targets.ts'
import { SessionStatusModel } from './session-status.ts'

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
  search: 'Search', searchHint: 'Find sessions, cards, canvases and commands',
  chat: 'Chat', newSession: 'New session',
  unsupported: 'This conversation cannot be displayed yet.', conflict: 'Two providers claimed this conversation.',
  loading: 'Loading…', retry: 'Retry', noWorkspace: 'Choose a workspace first.',
  'starting.placeholder': 'Describe what you want to build',
  'search.placeholder': 'Search sessions', 'search.replied': 'Replied', 'search.onCanvas': '{count} on this canvas',
  'search.openNew': '↩ Not open — opens in a new card', 'search.openChoose': '↩ Already open — choose where',
  'search.openChooseMany': '↩ {count} on this canvas — choose where',
  'search.empty': 'No conversation tree card and no open session on this canvas yet',
  'search.choiceHead': 'Which card?', 'search.choiceSub': 'Cards open here: {count}',
  'addTo.new': 'New conversation', 'addTo.choose': 'Add to chat…', 'drop.into': 'Into the input of “{name}”',
  'addTo.heading': 'Add {name} to which chat', 'addTo.lastUsed': 'Last used', 'addTo.viewing': 'Viewing',
  'addTo.cannotTake': 'Can’t take files now', 'addTo.files': '{count} files', 'addTo.blank': 'On the empty canvas',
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
  search: '搜索', searchHint: '找会话、卡片、画布和命令',
  chat: '对话', newSession: '新会话',
  unsupported: '这一版还画不了', conflict: '这个会话有两种画法，出错了',
  loading: '正在加载……', retry: '重试', noWorkspace: '请先选择工作区',
  'starting.placeholder': '描述你想要构建的内容',
  'search.placeholder': '搜会话', 'search.replied': '回了话', 'search.onCanvas': '这张画布上 {count} 张',
  'search.openNew': '↩ 没开着，新建卡片打开', 'search.openChoose': '↩ 已经开着，先选去哪',
  'search.openChooseMany': '↩ 这张画布上 {count} 张，先选去哪',
  'search.empty': '这张画布上还没有对话树卡，也没有开着的会话',
  'search.choiceHead': '去哪一张？', 'search.choiceSub': '开在 {count} 张卡里',
  'addTo.new': '新开一个对话', 'addTo.choose': '添加到对话…', 'drop.into': '放进「{name}」的输入框',
  'addTo.heading': '把 {name} 添加到哪个对话', 'addTo.lastUsed': '上次用的', 'addTo.viewing': '正在看',
  'addTo.cannotTake': '现在收不了文件', 'addTo.files': '{count} 个文件', 'addTo.blank': '放在空白处',
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    oaChat: keyof typeof en
  }
}

// Commands registered by ui-workspace (packages/client/ui-workspace/src/client/shortcuts.ts); the bar buttons show their keys.
const NEW_SESSION_COMMAND = 'session.new' as ShortcutCommandId

/**
 * Follow a command's effective keycaps in the shortcut catalog, so a user rebinding shows on the bar buttons.
 * @param ctx - plugin scope with the shortcuts service.
 * @param id - the command.
 * @returns the keycaps, empty while the command is absent or unbound.
 */
function commandKeys(ctx: Context, id: string): CommandKeys {
  const catalog = ctx.shortcuts.catalog
  return observe([catalog], () => catalog.getSnapshot().find(entry => entry.id === id)?.keys ?? [])
}

/** What a conversation of a kind without a Session reports: nothing. */
const IDLE: HostObservable<TabActivity | undefined> = { getSnapshot: () => undefined, subscribe: () => () => {} }

/** Services required to present conversations and handle workspace navigation. */
export const inject = ['canvas', 'contextMenus', 'slots', 'locale', 'sessions', 'workspaces', 'uiWorkspace', 'hosts', 'hostStatus', 'shortcuts', 'uiSession', 'uiSession.sessionStatus', 'remote', 'search']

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
  // One table of what each conversation is doing: its tabs (K9) and the chat notices (E6) read it.
  const sessionStatuses = new SessionStatusModel(ctx.uiSession.sessionStatus, () => Date.now())
  const service: ChatComponentService = {
    sessionsOnCanvas: sessions.sessionsOnCanvas,
    registerTargetType: definition => targets.register(definition),
    registerContentProvider(provider) {
      if (providers.getSnapshot().some(item => item.id === provider.id)) {
        throw new HarnessError('Duplicate provider: ' + provider.id, OA_CHAT_ALREADY_EXISTS)
      }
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
    tabMenu: chatTabMenu(ctx),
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
    // eslint-disable-next-line typescript/no-unnecessary-condition -- Plugins add target kinds outside this TS project.
    status: ({ state: { target } }) => target.type === 'session' ? sessionStatuses.statusOf(target.session) : IDLE,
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
  ctx.effect(() => sessionStatuses.follow(), 'component-chat: session status')
  ctx.effect(() => ctx.canvas.registerType(type), 'component-chat: kind')
  ctx.effect(() => sessions.watch(), 'component-chat: draft ownership')
  ctx.effect(() => ctx.search.register(conversationsTab(ctx, t, sessions, recent.rows)), 'component-chat: search tab')
  const timeout = () => {
    const limit = config.contentResolveTimeoutMs.get()
    if (limit === undefined) throw new HarnessError('Missing contentResolveTimeoutMs', OA_CHAT_CONFIG_UNAVAILABLE)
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
  ctx.effect(() => ctx.slots.inject(BAR_BUTTON_SLOT, () => ctx.slots.register({
    name: BAR_BUTTON_SLOT, id: BAR_BUTTON_IDS.sessions, locale,
    inject: () => ({ togglePanel: panel.toggle, hooks: { anyRunning: recent.anyRunning, sessionsPanel: panel.store } }),
  }, SessionsButton)), 'component-chat: sessions button')
  ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'component-chat.sessions-panel', locale,
    inject: () => ({
      recent, close: panel.close, folds: panel.folds, startSession: () => { ctx.uiWorkspace.startSession() },
      hooks: { sessionsPanel: panel.store },
    }),
  }, SessionsPanel)), 'component-chat: sessions panel')
  ctx.effect(() => ctx.slots.inject(BAR_BUTTON_SLOT, () => ctx.slots.register({
    name: BAR_BUTTON_SLOT, id: BAR_BUTTON_IDS.newSession, locale,
    inject: () => ({ start: () => { ctx.uiWorkspace.startSession() }, hooks: { newSessionKeys: commandKeys(ctx, NEW_SESSION_COMMAND) } }),
  }, NewSessionButton)), 'component-chat: new session')
  // What the chooser writes about each conversation (S9 七); the heading names what goes in.
  const choiceWords = (name: string): ChoiceWords => ({
    heading: t('addTo.heading', { name }), lastUsed: t('addTo.lastUsed'), viewing: t('addTo.viewing'), cannotTake: t('addTo.cannotTake'),
  })
  // A file's 「添加到对话…」 lists the conversations on this canvas, the canvas being where they are all seen (S9 七).
  ctx.inject(['referenceChatTargets'], (chooserCtx) => {
    const chooser: ReferenceChatChooser = {
      icon: CONVERSATION_MENU_ICON,
      choices: async (origin, signal, file) => {
        const words = choiceWords(file.label)
        const choices = await addTo.choices(signal)
        return [
          ...choices.map((choice, index): ReferenceChatChoice => ({
            id: choice.componentId, label: choice.title, icon: CONVERSATION_MENU_ICON, ...choiceLook(choice, index === 0, words),
            add: references => addTo.add(choice.componentId, references),
          })),
          {
            id: 'new', label: t('addTo.new'), icon: NEW_CONVERSATION_MENU_ICON, separatorBefore: true,
            ...choices.length === 0 ? { headingBefore: { label: words.heading } } : {},
            add: references => addTo.inNew(origin, componentId => addTo.add(componentId, references)),
          },
        ]
      },
    }
    chooserCtx.effect(() => chooserCtx.referenceChatTargets.register(chooser), 'component-chat: add to conversation')
  })
  // Files let go on the empty canvas: the same choice of conversation, then they go in as if dropped on it (S9 L6).
  ctx.effect(() => ctx.contextMenus.register({
    id: 'component-chat.files', target: CANVAS_FILES_MENU_TARGET, order: 10,
    resolve: async ({ files }, signal) => {
      const [onlyFile] = files
      const words = choiceWords(files.length === 1 && onlyFile !== undefined ? onlyFile.name : t('addTo.files', { count: files.length }))
      const choices = await addTo.choices(signal)
      return [{
        id: 'addToChat', label: t('addTo.choose'), icon: CONVERSATION_MENU_ICON, headingBefore: { label: t('addTo.blank') },
        children: [
          ...choices.map((choice, index) => ({
            id: `to:${choice.componentId}`, label: choice.title, icon: CONVERSATION_MENU_ICON, ...choiceLook(choice, index === 0, words),
            run: () => addTo.addFiles(choice.componentId, files),
          })),
          {
            id: 'new', label: t('addTo.new'), icon: NEW_CONVERSATION_MENU_ICON, separatorBefore: true,
            ...choices.length === 0 ? { headingBefore: { label: words.heading } } : {},
            run: () => addTo.inNew(undefined, componentId => addTo.addFiles(componentId, files)),
          },
        ],
      }]
    },
  }), 'component-chat: files on the empty canvas')
  ctx.effect(() => ctx.slots.inject(BAR_BUTTON_SLOT, () => ctx.slots.register({
    name: BAR_BUTTON_SLOT, id: BAR_BUTTON_IDS.search, locale,
    inject: () => ({
      toggle: () => { ctx.search.toggle() },
      hooks: { searchKeys: commandKeys(ctx, SEARCH_TOGGLE_COMMAND), searchOpen: ctx.search.isOpen },
    }),
  }, SearchButton)), 'component-chat: search')
  // The shell lists the three where their own drawing does not go: its 「⋯」 menu and 「栏里放什么…」 (S11 1.9).
  ctx.inject(['barButtons'], (scope) => {
    scope.effect(() => scope.barButtons.describe({
      id: BAR_BUTTON_IDS.sessions, icon: BAR_BUTTON_ICONS.sessions, press: (anchor) => { panel.toggle(anchor) },
    }), 'component-chat: sessions button description')
    scope.effect(() => scope.barButtons.describe({
      id: BAR_BUTTON_IDS.newSession, icon: BAR_BUTTON_ICONS.newSession, command: NEW_SESSION_COMMAND,
      press: () => { ctx.uiWorkspace.startSession() },
    }), 'component-chat: new session description')
    scope.effect(() => scope.barButtons.describe({
      id: BAR_BUTTON_IDS.search, icon: BAR_BUTTON_ICONS.search, command: SEARCH_TOGGLE_COMMAND,
      press: () => { ctx.search.toggle() },
    }), 'component-chat: search description')
  })
  ctx.effect(() => ctx.uiWorkspace.registerNavigationOwner(sessions), 'component-chat: navigation')
}
