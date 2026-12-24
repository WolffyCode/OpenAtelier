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
import { askWords } from './cards/ask/locales.ts'
import { askCard } from './cards/ask/Ask.tsx'
import { Answer, answersRule } from './cards/ask/Answer.tsx'
import { flowCard } from './cards/flow/Flow.tsx'
import { flowWords } from './cards/flow/locales.ts'
import { benchCard } from './cards/bench/Bench.tsx'
import { benchWords } from './cards/bench/locales.ts'
import { resultsCards } from './cards/results/Results.tsx'
import { resultsWords } from './cards/results/locales.ts'
import { stepsCard } from './cards/steps/Steps.tsx'
import { stepsWords } from './cards/steps/locales.ts'
import { compareCard } from './cards/compare/Compare.tsx'
import { compareWords } from './cards/compare/locales.ts'
import remote from '@openatelier/change-requests/remote'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@openatelier/shell/client/contract'
import { SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import { declarePluginIcon } from '@openatelier/ui-brand/client/plugin-icons'
import { mergeCard } from './cards/merge-request/Merge.tsx'
import { mergeWords } from './cards/merge-request/locales.ts'
import { chooseCard } from './cards/choose/index.ts'
import { chooseWords } from './cards/choose/locales.ts'
import { NOTES_LANGUAGE } from './model/notes.ts'
import { ChatCardRegistry } from './model/registry.ts'
import { pageWords } from './settings-words.ts'
import { turnCommands } from './model/turn-commands.ts'
import { FenceCard } from './view/FenceCard.tsx'
import type { CardPlaceInjected } from './view/place.ts'
import { TurnCards } from './view/TurnCards.tsx'

/** The plugin's package name, under which it gives its icon. */
const PLUGIN = '@openatelier/chat-cards'

/** Window services the plugin uses. */
export const inject = ['slots', 'remote', 'confirm', 'agentSessions', 'sessions', 'uiConversation', 'sidebarRight', 'locale']

/** The page stands after those of the parts that come with the application. */
const SETTINGS_ORDER = 1000
/** The cards stand before the changed files. */
const TURN_CARDS_ORDER = -10

/**
 * Provide the kinds of cards and the two places they are drawn in.
 * @param ctx - window services.
 * @returns the release of the remote bindings.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  declarePluginIcon(ctx, PLUGIN, { glyph: 'lucide/grid-2x2-plus', color: 'apricot' })
  ctx.effect(() => ctx.locale.register('oaChatCardsPage', pageWords), 'chat cards: words of the settings page')
  const pageWord = ctx.locale.bind('oaChatCardsPage')
  ctx.inject(['settingsPanel'], (scope) => {
    scope.effect(() => scope.settingsPanel.registerPage({
      id: SETTINGS_PAGES.chatCards, group: 'components', order: SETTINGS_ORDER, look: { plugin: PLUGIN }, label: () => pageWord('page'),
    }), 'chat cards: settings page')
  })
  const unmount = await ctx.remote.$mount(remote)
  const registry = new ChatCardRegistry()
  ctx.uiConversation.events.register(turnCommands)
  ctx.effect(() => ctx.reflect.provide(CHAT_CARDS_SERVICE, registry), 'chat cards: ctx.chatCards')
  ctx.effect(() => ctx.locale.register(chooseCard.locale, chooseWords), 'chat cards: words of the choice')
  ctx.effect(() => registry.register(chooseCard), 'chat cards: choice')
  ctx.effect(() => ctx.locale.register(askCard.locale, askWords), 'chat cards: questionnaire words')
  ctx.effect(() => registry.register(askCard), 'chat cards: questionnaire')
  ctx.effect(() => ctx.uiConversation.userText.register(answersRule), 'chat cards: submitted answers')
  ctx.slots.inject('conversation.user.text.node', () => ctx.slots.register({
    name: 'conversation.user.text.node', key: 'oaAnswers', priority: 100,
  }, Answer))
  ctx.effect(() => ctx.locale.register(flowCard.locale, flowWords), 'chat cards: flow words')
  ctx.effect(() => registry.register(flowCard), 'chat cards: flow')
  ctx.effect(() => ctx.locale.register(benchCard.locale, benchWords), 'chat cards: bench words')
  ctx.effect(() => registry.register(benchCard), 'chat cards: bench')
  ctx.effect(() => ctx.locale.register('oaResults', resultsWords), 'chat cards: results words')
  const readers = resultsCards((...args) => ctx.agentSessions.replayTests(...args))
  for (const card of readers) ctx.effect(() => registry.register(card), card.id)
  ctx.effect(() => ctx.locale.register('oaSteps', stepsWords), 'chat cards: steps words')
  ctx.effect(() => registry.register(stepsCard(ctx.agentSessions)), 'chat cards: steps')
  ctx.effect(() => ctx.locale.register(compareCard.locale, compareWords), 'chat cards: compare words')
  ctx.effect(() => registry.register(compareCard), 'chat cards: compare')
  ctx.effect(() => ctx.locale.register('oaMerge', mergeWords), 'chat cards: merge words')
  ctx.inject(['remote.oaChangeRequests'], (scope) => {
    scope.effect(() => registry.register(mergeCard(scope.remote.oaChangeRequests, ctx.confirm)), 'chat cards: merge')
  })
  const bindWords = (namespace: string): Translate => ctx.locale.bind(namespace)
  const inject = (sessionId: SessionId): CardPlaceInjected => ({
    sessionId, hooks: { cardReader: registry.reader, language: ctx.locale }, bindWords, actions: cardActions(ctx, sessionId),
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
    const release = new Map<string, () => void>()
    const follow = (): void => {
      const languages = new Set(registry.languages.getSnapshot())
      for (const [language, dispose] of release) {
        if (languages.has(language)) continue
        dispose()
        release.delete(language)
      }
      for (const language of languages) {
        if (release.has(language)) continue
        release.set(language, ctx.slots.register({
          name: 'conversation.chat.markdown.fence', key: language, id: `@openatelier/chat-cards/fence/${language}`, inject,
        }, FenceCard))
      }
    }
    const stop = registry.languages.subscribe(follow)
    follow()
    return () => {
      stop()
      for (const dispose of release.values()) dispose()
    }
  })
  return unmount
}
