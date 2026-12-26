import { HarnessError } from '@deepseek-ai/dsh-error'
import { workspaceArchiveOwner } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@openatelier/chat-agent-sessions/client/service'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SyncedConfig } from '@deepseek-ai/dsh-client-config/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { parseSubagentChatAddress } from '@deepseek-ai/dsh-client-ui-subagent/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { ReferenceChatChoice, ReferenceChatChooser } from '@deepseek-ai/dsh-client-ui-reference/client'
import {
  CANVAS_EXCERPT_MENU_TARGET, CANVAS_FILES_MENU_TARGET, isReadOnly,
  type Availability, type CanvasComponentType, type ComponentId, type TabActivity,
} from '@openatelier/canvas/client/contract'
import { toDshSessionId } from '@openatelier/chat-content-embedded/session-ids'
import { BAR_BUTTON_IDS, BAR_BUTTON_SLOT } from '@openatelier/shell/client/contract'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import { CHAT_KIND, CHAT_SCENES, NEW_SESSION_COMMAND, type ConversationTarget } from '../contract.ts'
import { CHAT_BEGINNING_SLOT, type ChatComponentService, type ChatContentProvider } from './service.ts'
import { TakeOverButton, type TakeOverButtonInjected } from './take-over.tsx'
import type { Config } from '../index.ts'
import { followAppearance } from './appearance-settings.tsx'
import { ChatBody, contentHook } from './content.tsx'
import { BAR_BUTTON_ICONS, SearchButton, SessionsButton, type CommandKeys } from './bar-buttons.tsx'
import { SessionsPanel, sessionsPanelStore } from './sessions-panel.tsx'
import { recentSessions } from './recent.tsx'
import { SEARCH_TOGGLE_COMMAND } from '@openatelier/search/client/contract'
import { declarePluginIcon } from '@openatelier/ui-brand/client/plugin-icons'
import { chatTabMenu } from './tab-menu.ts'
import { chatCommands } from './commands.ts'
import { conversationsTab } from './search-provider.ts'
import { AddToConversation, choiceLook, type ChoiceWords } from './add-to-conversation.ts'
import { ConnectionLine, type ConnectionLineInjected } from './connection-line.tsx'
import { followReadOnlyComposers } from './read-only-composer.tsx'
import { followReadOnlySessions, type ReadOnlySessionIds } from './read-only-sessions.ts'
import { holdReadOnlySelections, registerNothingOffered } from './read-only-selection.tsx'
import { CHAT_PLUGIN, CONTENT_PLUGINS, CONVERSATION_MENU_ICON, NEW_CONVERSATION_MENU_ICON } from './chat-look.ts'
import { CanvasSessions, conversationTargetOf, titleOf } from './sessions.ts'
import { OA_CHAT_ALREADY_EXISTS, OA_CHAT_CONFIG_UNAVAILABLE } from './error-codes.ts'
import { StartingChat, StartingDrafts } from './starting.tsx'
import { observe, sessionTarget, Targets } from './targets.ts'
import { readWholeHistory } from './whole-history.ts'
import { SessionStatusModel } from './session-status.ts'
import { CHAT_NOTICE_PLUGIN, ChatNotices } from './notices.ts'
import { dictionaries, type ChatLocaleKey } from './locales.ts'

const implementation = '@openatelier/component-chat#chat'
const locale = 'oaChat'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    oaChat: ChatLocaleKey
  }
}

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
export const inject = ['appearance', 'agentSessions', 'canvas', 'contextMenus', 'slots', 'locale', 'sessions', 'workspaces', 'uiWorkspace', 'hosts', 'hostStatus', 'shortcuts', 'uiSession', 'uiSession.sessionStatus', 'remote', 'search', 'pluginIcons']

/**
 * @param ctx - browser plugin scope.
 * @param config - live content resolution deadline.
 */
export function apply(ctx: Context, config: SyncedConfig<Config>): void {
  declarePluginIcon(ctx, CHAT_PLUGIN, { glyph: 'g-chat', color: 'sky' })
  ctx.effect(() => {
    let previous: ReturnType<typeof ctx.workspaces.list.getSnapshot>['detached']
    const applyReleases = () => {
      const records = ctx.workspaces.list.getSnapshot().detached
      if (records === previous) return
      previous = records
      if (records?.length) ctx.sessions.applyDetachedSessions(records.map(record => record.sessionId))
    }
    applyReleases()
    return ctx.workspaces.list.subscribe(applyReleases)
  }, 'component-chat: independent session routes')
  const targets = new Targets()
  const providers = createSnapshotStore<readonly ChatContentProvider[]>([])
  const starting = new StartingDrafts(providers)
  const sessions = new CanvasSessions(ctx, targets, starting)
  const addTo = new AddToConversation(ctx, sessions, providers, () => t('newSession'))
  const recent = recentSessions(ctx, sessions)
  // What each conversation is doing, for its tabs (K9); the chat notices (E6) follow the same DSH table.
  const starts = observe([ctx.sessions.list, ctx.agentSessions.states], () => {
    const states = ctx.agentSessions.states.getSnapshot()
    const { projectionsBySession } = ctx.sessions.list.getSnapshot()
    return {
      get: (id: SessionId) => states.get(id)?.turn?.startedAt ?? projectionsBySession[id]?.values.subagentTiming?.active?.since,
    }
  })
  const sessionStatuses = new SessionStatusModel(ctx.uiSession.sessionStatus, () => Date.now(), starts)
  const service: ChatComponentService = {
    sessionsOnCanvas: sessions.sessionsOnCanvas,
    switchWorkspace: sessions.switchWorkspace.bind(sessions),
    reuseUnwritten: sessions.reuseUnwritten.bind(sessions),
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
  ctx.effect(() => ctx.locale.register(locale, dictionaries), 'component-chat: locale')
  const t = ctx.locale.bind(locale)
  ctx.effect(() => targets.register(sessionTarget), 'component-chat: sessions')
  const type: CanvasComponentType = {
    newCardCommand: NEW_SESSION_COMMAND as ShortcutCommandId,
    kind: CHAT_KIND, implementation, label: () => t('chat'), plugin: CHAT_PLUGIN, order: 10,
    defaultSize: { w: 440, h: 360 }, minSize: { w: 260, h: 180 },
    host: 'per-host', saysOffline: true, multiple: true,
    start: context => sessions.start(context),
    state: targets.state,
    identity: state => targets.identity(state),
    mergeSame: present => present,
    accepts: {
      [CHAT_SCENES.conversation]: ({ target }) => targets.has(target.type) ? { target } : undefined,
      // A sub-agent a conversation names by its address opens as that sub-agent's own conversation (S9 「子 agent」).
      [CHAT_SCENES.subagent]: ({ address }) => {
        const session = parseSubagentChatAddress(address)
        return session === undefined ? undefined : { target: conversationTargetOf(session) }
      },
    },
    tabMenu: chatTabMenu(ctx),
    // What a conversation opens all goes into one card of its own out of the box (S9 出厂默认, owner 2026-12-17).
    opens: [
      { scene: CHAT_SCENES.code, label: () => t('link.class.code'), look: { icon: 'fileTypes/typeScript', color: 'lime' }, rule: 'pin' },
      { scene: CHAT_SCENES.document, label: () => t('link.class.document'), look: { icon: 'fileTypes/markdown', color: 'paper' }, rule: 'pin' },
      { scene: CHAT_SCENES.image, label: () => t('link.class.image'), look: { icon: 'image/fitContent', color: 'apricot' }, rule: 'pin' },
      { scene: CHAT_SCENES.folder, label: () => t('link.class.folder'), look: { plugin: CONTENT_PLUGINS.folder }, rule: 'pin' },
      { scene: CHAT_SCENES.terminal, label: () => t('link.class.terminal'), look: { plugin: CONTENT_PLUGINS.terminal }, rule: 'pin' },
      { scene: CHAT_SCENES.web, label: () => t('link.class.web'), look: { plugin: CONTENT_PLUGINS.web }, rule: 'pin' },
      { scene: CHAT_SCENES.subagent, label: () => t('link.class.subagent'), look: { icon: 'oi/toolwindows/agents', color: 'sky' }, rule: 'pin' },
    ],
    // Files from the system dropped on a chat card go into its input (S9 L6).
    filesDropLabel: ref => t('drop.into', { name: ctx.canvas.titleOf(ref.id)?.getSnapshot() ?? t('chat') }),
    title: ({ state: { target } }) => observe([ctx.sessions.list], () => {
      // eslint-disable-next-line typescript/no-unnecessary-condition -- Plugins add target kinds outside this TS project.
      if (target.type !== 'session') return t('chat')
      return titleOf(ctx.sessions.list.getSnapshot().byId[toDshSessionId(target.session)]) ?? t('newSession')
    }),
    // eslint-disable-next-line typescript/no-unnecessary-condition -- Plugins add target kinds outside this TS project.
    status: ({ state: { target } }) => target.type === 'session' ? sessionStatuses.statusOf(target.session) : IDLE,
    availability: ({ state: { target } }) => {
      // eslint-disable-next-line typescript/no-unnecessary-condition -- Plugins can register non-session targets.
      const owner = target.type === 'session'
        ? workspaceArchiveOwner(ctx.workspaces.list, ctx.sessions.list, toDshSessionId(target.session))
        : undefined
      const sources = [ctx.sessions.list, ctx.workspaces.list, ctx.agentSessions.sessions, targets.revision, ...owner ? [owner] : []]
      return observe<Availability>(sources, () => {
        if (!targets.has(target.type)) return { kind: 'needs-plugin', label: () => target.type }
        // eslint-disable-next-line typescript/no-unnecessary-condition -- Plugins add target kinds outside this TS project.
        if (target.type !== 'session') return { kind: 'ok' }
        const id = toDshSessionId(target.session)
        const ancestor = owner?.getSnapshot()
        if (ancestor) return { kind: 'archived', ownerTitle: ancestor.ownerTitle }
        const entries = ctx.agentSessions.sessions.getSnapshot()
        const session = entries.get(id)
        let above = session?.parent
        while (above) {
          const entry = entries.get(toDshSessionId(above.id))
          if (entry?.archived) return { kind: 'archived', ownerTitle: entry.title }
          above = entry?.parent
        }
        // The workspaces may say it is archived before the Session list is in; its content cannot be drawn until then.
        const isListed = session !== undefined || ctx.sessions.list.getSnapshot().byId[id] !== undefined
        if (!isListed && !target.parent) return { kind: 'missing' }
        const isArchived = session?.archived === true
          || ctx.workspaces.list.getSnapshot().archivedSessionIds.includes(id)
        if (isArchived) {
          return { kind: 'archived', restore: () => ctx.uiWorkspace.unarchiveSession(id) }
        }
        return { kind: 'ok' }
      })
    },
  }
  ctx.effect(() => sessionStatuses.follow(), 'component-chat: session status')
  // Without the notices plugin the conversations work as before; they just tell nobody.
  ctx.inject(['notices'], (scope) => {
    const sessionOf = (id: SessionId) => ctx.sessions.list.getSnapshot().byId[id]
    const notices = new ChatNotices(scope.notices.channel(CHAT_NOTICE_PLUGIN), {
      table: ctx.uiSession.sessionStatus,
      titleOf: id => sessionOf(id)?.displayTitle || t('newSession'),
      updatedAtOf: id => sessionOf(id)?.updatedAt,
      approvalSummary: (pending) => {
        if (pending.displayReason !== undefined) return ctx.locale.resolveText(pending.displayReason)
        return pending.reason ?? pending.toolName
      },
      copy: () => ({
        replied: t('notice.replied'), approval: t('notice.approval'), question: t('notice.question'), error: t('notice.error'),
        goApprove: t('notice.goApprove'), goAnswer: t('notice.goAnswer'),
        allowOnce: t('notice.allowOnce'), reject: t('notice.reject'), allowedOnce: t('notice.allowedOnce'),
        rejected: t('notice.rejected'), answered: t('notice.answered'),
        listed: {
          approval: t('noticeKind.approval'), question: t('noticeKind.question'), error: t('noticeKind.error'),
          replied: t('noticeKind.replied'), repliedDetail: t('noticeKind.replied.detail'),
        },
      }),
    })
    scope.effect(() => notices.follow(), 'component-chat: notices')
  })
  ctx.effect(() => ctx.canvas.registerType(type), 'component-chat: kind')
  ctx.effect(() => sessions.watch(), 'component-chat: draft ownership')
  ctx.effect(() => ctx.agentSessions.showStarted((draft, session) => sessions.showSession(draft, session)), 'component-chat: started drafts')
  ctx.effect(() => ctx.agentSessions.showSessions(async (session) => { await sessions.openRecent(session) }), 'component-chat: conversations of agents')
  ctx.effect(() => ctx.agentSessions.knowOpen(session => sessions.isOpen(session)), 'component-chat: open conversations')
  ctx.effect(() => ctx.agentSessions.openBlanks((near, path, inTab) => sessions.createBlank(near, path, inTab)), 'component-chat: blank conversations')
  ctx.effect(() => chatCommands(ctx, sessions), 'component-chat: commands')
  ctx.effect(() => ctx.search.register(conversationsTab(ctx, t, sessions, recent.rows)), 'component-chat: search tab')
  const timeout = () => {
    const limit = config.contentResolveTimeoutMs.get()
    if (limit === undefined) throw new HarnessError('Missing contentResolveTimeoutMs', OA_CHAT_CONFIG_UNAVAILABLE)
    return limit
  }
  const look = followAppearance(ctx, t)
  ctx.effect(() => ctx.slots.inject('canvas.component.body', () => ctx.slots.register({
    name: 'canvas.component.body', key: implementation, locale,
    children: { 'oa.chat.content': { kind: 'keyed', scope: 'root', inject: { hooks: { chatContentInfo: contentHook } } } },
    inject: () => ({
      providers, timeout, switching: sessions.switching, hooks: { look },
      registerFind: (component: ComponentId, find: () => void) => ctx.search.registerFind(component, find),
      readHistory: (target: ConversationTarget, signal: AbortSignal) => readWholeHistory(ctx, target, signal),
    }),
  }, ChatBody)), 'component-chat: content')
  // An archived conversation's input gives way to the card's bar (S7), and a selection in a tab that can only be looked at
  // offers nothing to put there (过目单 157).
  const readOnly = createSnapshotStore<ReadOnlySessionIds>(new Set())
  const archived = createSnapshotStore<ReadOnlySessionIds>(new Set())
  ctx.effect(() => followReadOnlySessions(ctx, sessions, readOnly, isReadOnly), 'component-chat: read-only conversations')
  ctx.effect(() => followReadOnlySessions(ctx, sessions, archived, status => status?.kind === 'archived'), 'component-chat: archived conversations')
  ctx.effect(() => ctx.slots.inject('conversation.composer', () => followReadOnlyComposers(ctx, archived, readOnly)), 'component-chat: read-only composer')
  // What the user typed stays in sight while the host is gone, with the way back to it above.
  ctx.effect(() => ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock', id: 'oa-connection', order: -10, locale,
    inject: (): ConnectionLineInjected => ({
      hooks: { link: ctx.hostStatus.local.status }, reconnect: () => { ctx.hostStatus.local.reconnect() },
    }),
  }, ConnectionLine)), 'component-chat: connection line')
  ctx.inject(['uiConversation'], (scope) => {
    scope.effect(() => holdReadOnlySelections(scope.uiConversation.interactions, readOnly), 'component-chat: read-only selection')
  })
  ctx.effect(() => ctx.slots.inject('conversation.chat.text-interaction', () => registerNothingOffered(ctx)), 'component-chat: read-only selection surface')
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
  ctx.effect(() => ctx.slots.inject(CHAT_BEGINNING_SLOT, () => ctx.slots.register({
    name: CHAT_BEGINNING_SLOT, id: 'component-chat.take-over', locale,
    inject: (): TakeOverButtonInjected => ({ open: panel.takeOver, hooks: { canTakeOver: recent.canTakeOver } }),
  }, TakeOverButton)), 'component-chat: take over from an empty conversation')
  // What the chooser writes about each conversation (S9 七); the heading names what goes in.
  const choiceWords = (name: string): ChoiceWords => ({
    heading: t('addTo.heading', { name }), lastUsed: t('addTo.lastUsed'), viewing: t('addTo.viewing'), cannotTake: t('addTo.cannotTake'),
    offline: t('addTo.offline'),
  })
  // A file's 「添加到对话…」 lists the conversations on this canvas, the canvas being where they are all seen (S9 七).
  ctx.inject(['referenceChatTargets'], (chooserCtx) => {
    const chooser: ReferenceChatChooser = {
      icon: CONVERSATION_MENU_ICON,
      choices: async (origin, signal, file, targetId) => {
        const words = choiceWords(file.label)
        const choices = await addTo.choices(signal, targetId)
        return [
          ...choices.map((choice, index): ReferenceChatChoice => ({
            id: choice.componentId, label: choice.title, icon: CONVERSATION_MENU_ICON, ...choiceLook(choice, index === 0, words),
            add: references => addTo.add(choice.componentId, references),
          })),
          {
            id: 'new', label: t('addTo.new'), isNew: true, icon: NEW_CONVERSATION_MENU_ICON, separatorBefore: true,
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
  // Lines selected in a file go into the conversation chosen here, with where they are from.
  ctx.effect(() => ctx.contextMenus.register({
    id: 'component-chat.excerpt', target: CANVAS_EXCERPT_MENU_TARGET, order: 10,
    resolve: async (excerpt, signal) => {
      const words = choiceWords(excerpt.label)
      const choices = await addTo.choices(signal)
      return [
        ...choices.map((choice, index) => ({
          id: `to:${choice.componentId}`, label: choice.title, icon: CONVERSATION_MENU_ICON, ...choiceLook(choice, index === 0, words),
          run: () => addTo.quote(choice.componentId, excerpt),
        })),
        {
          id: 'new', label: t('addTo.new'), icon: NEW_CONVERSATION_MENU_ICON, separatorBefore: true,
          ...choices.length === 0 ? { headingBefore: { label: words.heading } } : {},
          run: () => addTo.inNew(undefined, componentId => addTo.quote(componentId, excerpt)),
        },
      ]
    },
  }), 'component-chat: lines selected in a file')
  ctx.effect(() => ctx.slots.inject(BAR_BUTTON_SLOT, () => ctx.slots.register({
    name: BAR_BUTTON_SLOT, id: BAR_BUTTON_IDS.search, locale,
    inject: () => ({
      toggle: () => { ctx.search.toggle() },
      hooks: { searchKeys: commandKeys(ctx, SEARCH_TOGGLE_COMMAND), searchOpen: ctx.search.isOpen },
    }),
  }, SearchButton)), 'component-chat: search')
  // The shell lists the buttons where their own drawing does not go: its 「⋯」 menu and the bar editor (S11 1.9).
  ctx.inject(['barButtons'], (scope) => {
    scope.effect(() => scope.barButtons.describe({
      id: BAR_BUTTON_IDS.sessions, icon: BAR_BUTTON_ICONS.sessions, press: (anchor) => { panel.toggle(anchor) },
    }), 'component-chat: sessions button description')
    scope.effect(() => scope.barButtons.describe({
      id: BAR_BUTTON_IDS.search, icon: BAR_BUTTON_ICONS.search, command: SEARCH_TOGGLE_COMMAND,
      press: () => { ctx.search.toggle() },
    }), 'component-chat: search description')
  })
  ctx.effect(() => ctx.uiWorkspace.registerNavigationOwner(sessions), 'component-chat: navigation')
}
