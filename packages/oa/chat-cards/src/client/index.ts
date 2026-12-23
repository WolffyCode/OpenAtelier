/** Conversation cards: `ctx.chatCards`, the fences in an agreed form, and the cards after a turn's reply. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { CHAT_CARDS_SERVICE } from '../contract.ts'
import { cardActions } from './actions.ts'
import { chooseCard } from './cards/choose/index.ts'
import { chooseWords } from './cards/choose/locales.ts'
import { NOTES_LANGUAGE } from './model/notes.ts'
import { ChatCardRegistry } from './model/registry.ts'
import { turnCommands } from './model/turn-commands.ts'
import { FenceCard } from './view/FenceCard.tsx'
import type { CardPlaceInjected } from './view/place.ts'
import { TurnCards } from './view/TurnCards.tsx'

/** Window services the plugin uses. */
export const inject = ['slots', 'sessions', 'uiConversation', 'sidebarRight', 'locale']

/** The cards stand before the changed files. */
const TURN_CARDS_ORDER = -10

/**
 * Provide the kinds of cards and the two places they are drawn in.
 * @param ctx - window services.
 */
export function apply(ctx: Context): void {
  const registry = new ChatCardRegistry()
  ctx.uiConversation.events.register(turnCommands)
  ctx.effect(() => ctx.reflect.provide(CHAT_CARDS_SERVICE, registry), 'chat cards: ctx.chatCards')
  ctx.effect(() => ctx.locale.register(chooseCard.locale, chooseWords), 'chat cards: words of the choice')
  ctx.effect(() => registry.register(chooseCard), 'chat cards: choice')
  const bindWords = (namespace: string): Translate => ctx.locale.bind(namespace)
  const inject = (sessionId: SessionId): CardPlaceInjected => ({
    hooks: { cardReader: registry.reader, language: ctx.locale }, bindWords, actions: cardActions(ctx, sessionId),
  })
  // Notes are read by the cards they are about; alone they say too little to stand in the reply.
  ctx.slots.inject('conversation.chat.markdown.fence', () => ctx.slots.register({
    name: 'conversation.chat.markdown.fence', key: NOTES_LANGUAGE, id: '@openatelier/chat-cards/notes',
  }, () => null))
  ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
    name: 'conversation.chat.turnTail', id: '@openatelier/chat-cards', order: TURN_CARDS_ORDER, inject,
  }, TurnCards))

  // One layer for each language that has a card, following the kinds as they come and go.
  ctx.slots.inject('conversation.chat.markdown.fence', () => {
    let release: (() => void)[] = []
    const follow = (): void => {
      for (const dispose of release) dispose()
      release = registry.languages.getSnapshot().map(language => ctx.slots.register({
        name: 'conversation.chat.markdown.fence', key: language, id: `@openatelier/chat-cards/fence/${language}`, inject,
      }, FenceCard))
    }
    const stop = registry.languages.subscribe(follow)
    follow()
    return () => {
      stop()
      for (const dispose of release) dispose()
    }
  })
}
