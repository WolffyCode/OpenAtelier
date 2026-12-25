import type { Context } from '@deepseek-ai/cordis'
import type {} from '@openatelier/chat-agent-sessions/client/service'
import { createComposerRegistry } from '@openatelier/chat-composer-model'
import type { HostId } from '@openatelier/hosts/client/contract'
import type { ConversationTarget } from '@openatelier/component-chat/contract'
import { CHAT_CONTENT_SLOT, type ChatContentProvider } from '@openatelier/component-chat/client/service'
import { settingsCarrier } from './carried-settings.ts'
import type { DirectoryLock } from './directory-change.ts'
import { ConversationPanel, EmbeddedBody, EmbeddedSessions } from './body.tsx'
import { followHolds } from './held/follow-holds.ts'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { dictionaries } from './composer/locales.ts'
import { ComposerView } from './composer/ComposerView.tsx'
import { toDshSessionId } from '../session-ids.ts'

/** Ahead of DSH's default composer view (priority 0), so a card draws its own; elsewhere it draws DSH's. */
const COMPOSER_VIEW_PRIORITY = -1

/** Services used by the embedded DSH renderer. */
export const inject = [
  'agentSessions', 'locale', 'permissionOptions', 'chatComponent', 'canvas',
  'sessions', 'conversation', 'slots', 'hosts', 'hostStatus', 'modelDirectories', 'workspaces',
  'uiSession', 'uiSession.sessionStatus', 'sessionSources', 'remote', 'remote.models', 'remote.permissionPresets',
]

/**
 * Register the local Session renderer and its Session-scoped panel.
 * @param ctx - browser plugin scope.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('oaComposer', dictionaries), 'embedded: composer locale')
  const translate = ctx.locale.bind('oaComposer')
  const sessions = new EmbeddedSessions(ctx)
  const composers = createComposerRegistry(ctx)
  ctx.effect(() => () => { composers.dispose() }, 'embedded: composer models')
  ctx.effect(() => ctx.slots.inject('conversation.composer', () => followHolds(ctx, composers, translate)), 'embedded: conversations nobody can talk in')
  const claim = (target: ConversationTarget, host: HostId | undefined): 'mine' | 'not-mine' => {
    const local = host === undefined || host === ctx.hosts.local
    // eslint-disable-next-line typescript/no-unnecessary-condition -- Plugins add target kinds outside this TS project.
    return local && target.type === 'session' ? 'mine' : 'not-mine'
  }
  // The local Session a target names, while this window holds it.
  const bindingOf = (target: ConversationTarget) => {
    // eslint-disable-next-line typescript/no-unnecessary-condition -- Plugins add target kinds outside this TS project.
    if (target.type !== 'session') return undefined
    return ctx.sessions.binding(toDshSessionId(target.session))
  }
  const inputOf = (target: ConversationTarget) => {
    const binding = bindingOf(target)
    return binding === undefined ? undefined : ctx.conversation.input.for(binding.ctx)
  }
  const carrySettings = settingsCarrier(composers, translate)
  const provider: ChatContentProvider = {
    id: 'dsh-session',
    resolve: (target, host) => Promise.resolve(claim(target, host)),
    claimNow: claim,
    // What was typed into a card while its Session was made becomes that Session's whole draft, caret at the end.
    adoptDraft: (target, _host, text) => {
      const binding = bindingOf(target)
      if (binding === undefined) return
      ctx.conversation.input.requestDraftInitialization(binding, { prompt: text, whenDraftExists: 'replace', releaseAttachments: true })
    },
    resetBlank: (target) => {
      // eslint-disable-next-line typescript/no-unnecessary-condition -- Plugins add target kinds outside this TS project.
      return target.type === 'session' ? composers.reset(toDshSessionId(target.session)) : Promise.resolve(true)
    },
    isUnwritten: (target) => {
      const draft = inputOf(target)?.state.getSnapshot()
      return draft?.phase === 'plain' && draft.draft.trim() === '' && draft.attachmentIds.length === 0
    },
    carrySettings,
    canAttach: target => inputOf(target)?.canInsertReferences() ?? false,
    attach: (target, _host, references) => inputOf(target)?.addReferences(references) ?? false,
    quote: (target, _host, { path, lines, text, label }) =>
      inputOf(target)?.insertQuote(`${path}:${lines}\n${text}`, { label, title: path, detail: lines, body: text }) ?? false,
  }
  const input = {
    composers,
    acquire: sessions.acquire.bind(sessions),
    switchWorkspace: sessions.switchWorkspace.bind(sessions),
    focus: sessions.focus.bind(sessions),
    tell: sessions.tell.bind(sessions),
    directoryLock: {
      lock: session => composers.lockForDirectory(session, translate('changingDirectory')),
      words: { busy: () => translate('directoryBusy'), changing: () => translate('changingDirectory'), tooLong: () => translate('directoryTooLong') },
    } satisfies DirectoryLock,
    carrySettings,
  }
  ctx.effect(() => ctx.slots.inject(CHAT_CONTENT_SLOT, () => ctx.slots.register({
    name: CHAT_CONTENT_SLOT, key: provider.id, inject: () => input,
    children: { 'oa.chat.embedded.panel': { kind: 'single', scope: 'session' } },
  }, EmbeddedBody)), 'embedded: content')
  ctx.effect(() => ctx.slots.inject('oa.chat.embedded.panel', () => ctx.slots.register({
    name: 'oa.chat.embedded.panel', inject: () => ({ composers, translate, openReference: sessions.openReference.bind(sessions), home: ctx.remote.$host.home }),
  }, ConversationPanel)), 'embedded: panel')
  ctx.effect(() => ctx.slots.inject('conversation.composer.bar.view', () => ctx.slots.register({
    name: 'conversation.composer.bar.view', priority: COMPOSER_VIEW_PRIORITY,
  }, ComposerView)), 'embedded: composer view')
  ctx.effect(() => ctx.chatComponent.registerContentProvider(provider), 'embedded: local sessions')
}
