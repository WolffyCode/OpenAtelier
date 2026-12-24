/** Browser approval consumer over the existing scoped Remote Event waterfall. */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type { ComposerChainProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { PendingInteractionPublisher } from '@deepseek-ai/dsh-client-ui-session/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TypertClientEventListener } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import { ApprovalCard } from './ApprovalCard.tsx'
import { ApprovalPanel } from './ApprovalPanel.tsx'
import {
  PendingApproval, type ApprovalDecision, type ApprovalInjected, type ApprovalPresentationRequest, type ApprovalRequests,
} from './contract/slots.ts'
import { en, ja, es, fr, de, ru, pt, zh } from './locales.ts'

export type {
  ApprovalAnswer,
  ApprovalCardInput,
  ApprovalChoice,
  ApprovalComposerProps,
  ApprovalDecision,
  ApprovalDetailOwnerProps,
  ApprovalLocation,
  ApprovalPresentationRequest,
  ApprovalRequests,
  PendingApproval,
} from './contract/slots.ts'
export type { ApprovalKey } from './locales.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The approval card for decisions that do not come from this Host's Agent. */
    approvalRequests: ApprovalRequests
  }
}

/** Required services: Agent scopes, Remote Events, Session UI, Slot registry, and copy. */
export const inject = ['sessions', 'remote', 'uiSession', 'slots', 'locale']

const NS = 'approval'

type ApprovalListener = TypertClientEventListener<'approval/request'>
type ClientApprovalOutcome = Awaited<ReturnType<ApprovalListener>>

/* jscpd:ignore-start -- Approval and Question intentionally mirror one Remote waterfall lifecycle. */
/** Present one request until the user answers or its lifetime ends; `delegated` decides a card its plugin gave up. */
async function present(
  sessionId: SessionId,
  request: ApprovalPresentationRequest,
  registerPendingInteraction: PendingInteractionPublisher<PendingApproval>,
  delegated: () => Promise<ClientApprovalOutcome>,
  answered: (pending: PendingApproval) => void = () => {},
): Promise<ClientApprovalOutcome> {
  const pending = new PendingApproval(sessionId, request)
  const completed = Promise.withResolvers<void>()
  const remove = registerPendingInteraction(pending, async () => {
    pending.delegate()
    await completed.promise
  })
  try {
    try {
      const outcome = await pending.result
      answered(pending)
      return outcome
    } catch (error) {
      if (pending.isDelegation(error)) return await delegated()
      throw error
    }
  } finally {
    remove()
    completed.resolve()
  }
}
/* jscpd:ignore-end */

/**
 * Install approval copy and the scoped waterfall consumer.
 * @param ctx - Client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-approval: dictionaries')
  ctx.inject(['shortcuts'], (scope) => {
    const t = ctx.locale.bind(NS)
    scope.effect(() => scope.shortcuts.registerFixed({
      id: 'approval.allow' as ShortcutCommandId, label: () => t('shortcutAllow'),
      // The keycap comes from the binding, as macOS writes Enter ↩.
      keys: scope.shortcuts.describeBinding({ code: 'Enter', modifiers: [] }).keys, bindings: [{ code: 'Enter', modifiers: [] }], group: 'approval',
      place: { group: 'chat', order: 110 },
    }), 'ui-approval: fixed allow reference')
    scope.effect(() => scope.shortcuts.registerFixed({
      id: 'approval.reject' as ShortcutCommandId, label: () => t('shortcutReject'), keys: ['Esc'], bindings: [{ code: 'Escape', modifiers: [] }], group: 'approval',
      place: { group: 'chat', order: 120 },
    }), 'ui-approval: fixed reject reference')
  })
  const registerPendingInteraction = ctx.uiSession.registerPendingInteraction<PendingApproval>(
    () => 0,
  )
  ctx.slots.registerFactory({
    name: 'conversation.approval.card', scope: 'session', locale: NS,
    children: { 'conversation.approval.detail': { kind: 'single', scope: 'session' } },
  }, ApprovalCard)
  ctx.slots.inject('conversation.composer.request', () => ctx.slots.register({
    name: 'conversation.composer.request',
    priority: 1,
    select: ({ pendingInteraction }: ComposerChainProps): PendingApproval | null =>
      pendingInteraction instanceof PendingApproval ? pendingInteraction : null,
    locale: NS,
    inject: (): ApprovalInjected => ({
      hooks: { waitingCounts: ctx.uiSession.pendingInteractionCounts },
      resolveReason: (reason: NonNullable<PendingApproval['displayReason']>) => ctx.locale.resolveText(reason),
    }),
  }, ApprovalPanel))
  ctx.remote.$on('approval/request', function (request, next) {
    const sessionId = ctx.sessions.scopeOf(this)
    if (sessionId === undefined) return next()
    return present(sessionId, {
      toolName: request.toolName,
      ...(request.callId === undefined ? {} : { callId: request.callId }),
      ...(request.reason === undefined ? {} : { reason: request.reason }),
      ...(request.displayReason === undefined ? {} : { displayReason: request.displayReason }),
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    }, registerPendingInteraction, next)
  })
  ctx.provide('approvalRequests', {
    ask: async (sessionId, request) => {
      const withdrawn = () => Promise.reject(/* plain-error: The caller only learns that its card is gone. */ new Error('The approval card was withdrawn'))
      let card: PendingApproval | undefined
      const decision = await present(sessionId, request, registerPendingInteraction, withdrawn, (pending) => { card = pending })
      if (card === undefined) return withdrawn()
      return card.answerOf(decision as ApprovalDecision)
    },
  } satisfies ApprovalRequests)
}
