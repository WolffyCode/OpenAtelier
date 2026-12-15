import type { Context } from '@deepseek-ai/cordis'
import type {} from '@openatelier/hosts/client/contract'
import { CHAT_CONTENT_SLOT, type ChatContentProvider } from '@openatelier/component-chat/client/contract'
import { ConversationPanel, EmbeddedBody, EmbeddedSessions } from './body.tsx'

/** Services used by the embedded DSH renderer. */
export const inject = ['chatComponent', 'sessions', 'uiWorkspace', 'conversation', 'slots', 'hosts']

/**
 * Register the local Session renderer and its Session-scoped panel.
 * @param ctx - browser plugin scope.
 */
export function apply(ctx: Context): void {
  const sessions = new EmbeddedSessions(ctx)
  const provider: ChatContentProvider = {
    id: 'dsh-session',
    resolve(target, host) {
      const local = host === undefined || host === ctx.hosts.local
      // eslint-disable-next-line typescript/no-unnecessary-condition -- Plugins add target kinds outside this TS project.
      return Promise.resolve(local && target.type === 'session' ? 'mine' : 'not-mine')
    },
  }
  ctx.effect(() => () => { sessions.dispose() }, 'embedded: pending references')
  const input = {
    acquire: sessions.acquire.bind(sessions),
    picker: sessions.picker.bind(sessions),
    focus: sessions.focus.bind(sessions),
  }
  ctx.effect(() => ctx.slots.inject(CHAT_CONTENT_SLOT, () => ctx.slots.register({
    name: CHAT_CONTENT_SLOT, key: provider.id, inject: () => input,
    children: { 'oa.chat.embedded.panel': { kind: 'single', scope: 'session' } },
  }, EmbeddedBody)), 'embedded: content')
  ctx.effect(() => ctx.slots.inject('oa.chat.embedded.panel', () => ctx.slots.register({
    name: 'oa.chat.embedded.panel',
  }, ConversationPanel)), 'embedded: panel')
  ctx.effect(() => ctx.chatComponent.registerContentProvider(provider), 'embedded: local sessions')
}
