import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type {} from '@deepseek-ai/dsh-client-shortcuts/client'
import type { Context } from '@deepseek-ai/cordis'
import type { SyncedConfig } from '@deepseek-ai/dsh-client-config/types'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { Availability, CanvasComponentType } from '@openatelier/canvas/client/contract'
import { toDshSessionId } from '@openatelier/chat-content-embedded/session-ids'
import { ISLAND_ITEM_SLOT, ISLAND_ORDER } from '@openatelier/shell/client/contract'
import { CHAT_KIND, type ChatComponentService, type ChatContentProvider } from '../contract.ts'
import type { Config } from '../index.ts'
import { ChatBody, ChatIcon, CreateChat, contentHook } from './content.tsx'
import { IslandSearch, IslandSessions, NewSession, type IslandKeys } from './island.tsx'
import { recentSessions } from './recent.tsx'
import { registerCardMenu } from './card-menu.ts'
import { CanvasSessions } from './sessions.ts'
import { observe, sessionTarget, Targets } from './targets.ts'

const implementation = '@openatelier/component-chat#chat'
const locale = 'oaChat'
const en = {
  sessions: 'Sessions', recent: 'Recent sessions', filter: 'Search by title or workspace', opening: 'This session is opening.',
  showArchived: 'Show archived', archived: 'Archived', restore: 'Unarchive', locate: 'Locate on canvas',
  back: 'Back', close: 'Close', noResults: 'No sessions found', searchFailed: 'Content search failed. Showing local results.',
  sessionsUnread: 'Sessions · {count} unread', search: 'Search', searchHint: 'Find sessions, cards, canvases and commands',
  chat: 'Chat', newSession: 'New session', newChat: 'New chat', cancel: 'Cancel',
  unsupported: 'This conversation cannot be displayed yet.', conflict: 'Two providers claimed this conversation.',
  loading: 'Loading…', retry: 'Retry', noWorkspace: 'Choose a workspace first.', thisMachine: 'This computer',
}
const zh = {
  sessions: '会话', recent: '最近的会话', filter: '按标题或工作区搜索', opening: '这个会话正在打开。',
  showArchived: '显示已归档', archived: '已归档', restore: '取消归档', locate: '在画布上定位',
  back: '返回', close: '关闭', noResults: '没有找到会话', searchFailed: '正文搜索失败，已显示本地结果。',
  sessionsUnread: '会话 · {count} 个未读', search: '搜索', searchHint: '找会话、卡片、画布和命令',
  chat: '对话', newSession: '新会话', newChat: '新建对话', cancel: '取消',
  unsupported: '这一版还画不了', conflict: '这个会话有两种画法，出错了',
  loading: '正在加载……', retry: '重试', noWorkspace: '请先选择工作区', thisMachine: '本机',
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    oaChat: keyof typeof en
  }
}

// Commands registered by ui-workspace (packages/client/ui-workspace/src/client/shortcuts.ts); the island shows their keys.
const NEW_SESSION_COMMAND = 'session.new'
const SEARCH_COMMAND = 'session.search'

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
export const inject = ['canvas', 'contextMenus', 'slots', 'locale', 'sessions', 'workspaces', 'uiWorkspace', 'hosts', 'shortcuts', 'uiSession', 'uiSession.sessionStatus']

/**
 * @param ctx - browser plugin scope.
 * @param config - live content resolution deadline.
 */
export function apply(ctx: Context, config: SyncedConfig<Config>): void {
  const targets = new Targets()
  const sessions = new CanvasSessions(ctx, targets)
  const recent = recentSessions(ctx, sessions)
  const providers = createSnapshotStore<readonly ChatContentProvider[]>([])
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
    kind: CHAT_KIND, implementation, label: () => t('chat'), icon: 'chat', color: 'chat',
    defaultSize: { w: 440, h: 360 }, minSize: { w: 260, h: 180 },
    host: 'per-host', multiple: true, create: { order: 10 },
    state: targets.state,
    identity: state => targets.identity(state),
    accepts: {
      'openatelier.core/conversation': ({ target }) => targets.has(target.type) ? { target } : undefined,
    },
    title: ({ state: { target } }) => observe([ctx.sessions.list], () => {
      // eslint-disable-next-line typescript/no-unnecessary-condition -- Plugins add target kinds outside this TS project.
      if (target.type !== 'session') return t('chat')
      return ctx.sessions.list.getSnapshot().byId[toDshSessionId(target.session)]?.title?.trim() || t('newSession')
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
  ctx.effect(() => ctx.slots.inject('canvas.component.create', () => ctx.slots.register({
    name: 'canvas.component.create', key: implementation, locale,
    inject: () => ({ choose: sessions.choose.bind(sessions), recent }),
  }, CreateChat)), 'component-chat: creation')
  ctx.effect(() => ctx.slots.inject('canvas.component.icon', () => ctx.slots.register({
    name: 'canvas.component.icon', key: implementation,
  }, ChatIcon)), 'component-chat: icon')
  ctx.effect(() => ctx.slots.inject(ISLAND_ITEM_SLOT, () => ctx.slots.register({
    name: ISLAND_ITEM_SLOT, id: 'component-chat.sessions', order: ISLAND_ORDER.sessions, locale,
    inject: () => ({ recent, hooks: { unreadCount: recent.unreadCount } }),
  }, IslandSessions)), 'component-chat: recent sessions')
  ctx.effect(() => ctx.slots.inject(ISLAND_ITEM_SLOT, () => ctx.slots.register({
    name: ISLAND_ITEM_SLOT, id: 'component-chat.new', order: ISLAND_ORDER.newSession, locale,
    inject: () => ({ start: () => { ctx.uiWorkspace.startSession() }, hooks: { newSessionKeys: commandKeys(ctx, NEW_SESSION_COMMAND) } }),
  }, NewSession)), 'component-chat: new session')
  ctx.effect(() => ctx.slots.inject(ISLAND_ITEM_SLOT, () => ctx.slots.register({
    name: ISLAND_ITEM_SLOT, id: 'component-chat.search', order: ISLAND_ORDER.search, locale,
    inject: () => ({ hooks: { searchKeys: commandKeys(ctx, SEARCH_COMMAND) } }),
  }, IslandSearch)), 'component-chat: search')
  ctx.effect(() => ctx.contextMenus.register({
    id: 'component-chat.new', target: 'canvas', order: 20,
    resolve: ({ at }) => [{ id: 'new-chat', label: t('newChat'), run: () => sessions.newAt(at) }],
  }), 'component-chat: canvas menu')
  ctx.effect(() => registerCardMenu(ctx, targets, t), 'component-chat: card menu')
  ctx.effect(() => ctx.uiWorkspace.registerNavigationOwner(sessions), 'component-chat: navigation')
}
