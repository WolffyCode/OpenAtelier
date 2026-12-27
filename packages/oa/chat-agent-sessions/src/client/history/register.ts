/** What a conversation shows beside its messages: notices, who answered, what a turn used, the outline and the forks. */
import type { Context } from '@deepseek-ai/cordis'
import { PILLS_NS } from '../dock/locales.ts'
import { NS } from '../locales.ts'
import { noticeDefinition } from '../notice/notice.ts'
import { type NoticeInjected, NoticeRow, OpenParent } from '../notice/NoticeRow.tsx'
import { PlanCall } from '../plan/PlanCall.tsx'
import type { ShowSession } from '../service.ts'
import { selectForge, SentForge } from '../transcript/ForgePills.tsx'
import { PLAN_CALL } from '../transcript/tool-call.ts'
import { turnClockDefinition } from '../transcript/turn-clock.ts'
import { TurnHeader, type TurnHeaderInjected } from '../turns/TurnHeader.tsx'
import type { WindowParts } from '../window-parts.ts'
import { ForkAction, type ForkInjected } from './ForkAction.tsx'
import { type OutlineInjected, PromptNavigation } from './PromptNavigation.tsx'
import { TurnUsage, type TurnUsageInjected } from './TurnUsage.tsx'

/** Before DSH's own line above a finished turn. */
const TURN_HEADER_PRIORITY = -1

/**
 * Register the rows an agent's transcript has beyond DSH's. They need no directory.
 * @param ctx - browser plugin scope.
 * @param show - brings a conversation to the user.
 */
export function registerRows(ctx: Context, show: ShowSession): void {
  ctx.uiConversation.events.register(noticeDefinition)
  ctx.uiConversation.events.register(turnClockDefinition)
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node', key: 'agent-notice', locale: NS, inject: (): NoticeInjected => ({ show }),
  }, NoticeRow))
  ctx.slots.inject('conversation.chat.inherited-history.actions', () => ctx.slots.register({
    name: 'conversation.chat.inherited-history.actions', id: 'agent-original', order: 0, locale: NS, inject: (): NoticeInjected => ({ show }),
  }, OpenParent))
  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({ name: 'tool.call.toolview', key: PLAN_CALL, locale: NS }, PlanCall))
}

/**
 * Register what is shown around the messages.
 * @param parts - what it shows and does.
 */
export function registerHistory({ scope, sessions, known, continuations }: WindowParts): void {
  scope.slots.inject('conversation.chat.user.before', () => scope.slots.register({
    name: 'conversation.chat.user.before', locale: PILLS_NS, select: selectForge,
  }, SentForge))
  scope.slots.inject('conversation.chat.node', () => scope.slots.register({
    name: 'conversation.chat.node', key: 'turn-process', priority: TURN_HEADER_PRIORITY, locale: 'chat',
    inject: (): TurnHeaderInjected => ({
      hooks: { authors: sessions.log.authors, entries: sessions.entries, known, moves: sessions.moves.current },
    }),
  }, TurnHeader))
  scope.slots.inject('conversation.chat.navigation', () => scope.slots.register({
    name: 'conversation.chat.navigation', locale: NS, select: () => true,
    inject: (): OutlineInjected => ({ hooks: { indexes: sessions.history.indexes, prompts: sessions.history.prompts } }),
  }, PromptNavigation))
  const forkActions = (): ForkInjected => ({
    hooks: { entries: sessions.entries, replies: sessions.history.replies },
    fork: (session, workspace, boundary) => continuations.fork(session, workspace, boundary),
  })
  scope.slots.inject('conversation.chat.assistant-actions', () => scope.slots.register({
    name: 'conversation.chat.assistant-actions', id: 'agent-fork', order: 0, locale: NS, inject: forkActions,
  }, ForkAction))
  scope.slots.inject('conversation.chat.turn-usage', () => scope.slots.register({
    name: 'conversation.chat.turn-usage', locale: 'chat', inject: (): TurnUsageInjected => ({ hooks: { usages: sessions.log.usages } }),
  }, TurnUsage))
}
