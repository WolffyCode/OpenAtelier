/** What stands above the composer while messages wait or have not arrived, and the settings of sending. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { SETTINGS_EXTRA_SLOT, SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import { ConversationSettings, REASONING_ANCHOR, type ConversationSettingsInjected } from '../ConversationSettings.tsx'
import { AgentDock, type AgentDockInjected } from '../dock/AgentDock.tsx'
import { NS } from '../locales.ts'
import type { WindowParts } from '../window-parts.ts'
import { BUSY_ENTER_ANCHOR } from './BusyEnterRow.tsx'
import { QueueStrip, type QueueStripInjected } from './QueueStrip.tsx'

/** Before DSH's own strip of waiting messages. */
const QUEUE_STRIP_PRIORITY = -1

/**
 * Register the strips above the composer.
 * @param parts - what they show and do.
 */
export function registerQueue({ scope, sessions, drafts, agents }: WindowParts): void {
  scope.slots.inject('conversation.input.dock', () => scope.slots.register({
    name: 'conversation.input.dock', id: 'agent-dock', order: 5, locale: NS,
    inject: (sessionId: SessionId): AgentDockInjected => ({
      hooks: {
        deliveries: sessions.deliveries.current, states: sessions.states.current, agents, entries: sessions.entries,
        choices: drafts.choices, origins: drafts.origins.current,
      },
      sessionId,
      leaveOrigin: () => { drafts.origins.set(sessionId, undefined) },
      seeOrigin: () => { sessions.deliveries.seeOrigin(sessionId) },
      sendWaiting: () => sessions.waiting.sendWaiting(sessionId),
      stopTurn: async () => {
        const stopped = await sessions.session.cancel({ sessionId })
        if (!stopped.ok) throw stopped.error
      },
      resend: () => sessions.deliveries.resend(sessionId),
      refreshComposer: () => { sessions.deliveries.refreshComposer(sessionId) },
      putBack: () => { sessions.deliveries.putBack(sessionId) },
    }),
  }, AgentDock))
  scope.slots.inject('conversation.input.dock', () => scope.slots.register({
    name: 'conversation.input.dock', id: 'queue', order: 20, priority: QUEUE_STRIP_PRIORITY, locale: NS,
    inject: (sessionId: SessionId): QueueStripInjected => {
      const session = scope.sessions.scope(sessionId)
      const conversation = session?.get('conversation')
      if (session === undefined || conversation === undefined) throw /* plain-error: Only a strip on screen asks. */ new Error(`Session ${sessionId} is not open`)
      return {
        hooks: { states: sessions.states.current },
        aboutOf: message => sessions.waiting.aboutOf(sessionId, message),
        remove: itemId => conversation.updateQueue(itemId, { kind: 'remove' }),
        sendNow: itemId => sessions.owns(sessionId) ? sessions.waiting.sendNow(sessionId, itemId) : conversation.updateQueue(itemId, { kind: 'steer' }),
        takeBack: itemId => sessions.waiting.takeBack(sessionId, itemId),
        notify: (level, text) => { conversation.input.for(session).notify(level, text) },
        loadImage: attachment => scope.uiConversation.imageUrl(sessionId, attachment),
      }
    },
  }, QueueStrip))
}

/**
 * Register the rows of the conversation settings, and what they are found by.
 * @param parts - what they show and do.
 */
export function registerSettings({ scope, preferences, busyEnter, translate }: WindowParts): void {
  const isReasoningOpen = () => preferences.getSnapshot().value?.autoExpandReasoning === true
  scope.slots.inject(SETTINGS_EXTRA_SLOT, () => scope.slots.register({
    name: SETTINGS_EXTRA_SLOT, key: SETTINGS_PAGES.chat, locale: NS,
    inject: (): ConversationSettingsInjected => ({
      hooks: { busyEnter: busyEnter.current, modEnter: busyEnter.modEnter, expandReasoning: {
        getSnapshot: isReasoningOpen, subscribe: listener => preferences.subscribe(listener),
      } },
      setReasoning: (open) => {
        preferences.set('autoExpandReasoning', open).catch((error: unknown) => { console.warn('[agent-sessions] reasoning preference', error) })
      },
      requireModifier: (required) => {
        busyEnter.requireModifier(required).catch((error: unknown) => { console.warn('[agent-sessions] send shortcut was not saved', error) })
      },
      pick: (behavior) => {
        busyEnter.pick(behavior).catch((error: unknown) => { console.warn('[agent-sessions] what Enter does was not saved', error) })
      },
    }),
  }, ConversationSettings))
  scope.inject(['settingsPanel'], (settings) => {
    settings.effect(() => settings.settingsPanel.describeRows(SETTINGS_PAGES.chat, () => [{
      anchor: 'sendShortcut', words: [translate('sendShortcut.title'), 'enter', 'ctrl', 'cmd'],
    }, {
      anchor: BUSY_ENTER_ANCHOR, words: [translate('busyEnter.title'), ...(['steer', 'queue', 'interrupt'] as const).map(value => translate(`busyEnter.${value}`)), 'enter'],
    }, { anchor: REASONING_ANCHOR, words: [translate('reasoning.title'), translate('reasoning.group')] }]), 'agent-sessions: settings search')
  })
}
