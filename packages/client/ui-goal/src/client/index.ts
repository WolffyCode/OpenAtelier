/**
 * Goal surface plugin, browser half: the `uiGoal` service, which hands each
 * Session's goal to whoever draws it, and the bubble of a `/goal` command. The
 * durable goal is the `goal` projection; the activation source owns the live
 * Remote read and event subscription, and the mutations go through the
 * generated Goal Remote API. Activation reads retain the Client Session through
 * completion and wait for its initial history open to succeed before contacting
 * the Host. This plugin does not create goals; deployments may expose /goal
 * separately.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: pulls the generated Remote API and ctx.remote merge through the Client assembly boundary.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
// Type-only: pulls the Session Controller service used for projected goal state.
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
// Type-only: pulls the Chat node slot and its keyed data map.
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
// Type-only: pulls the Conversation service.
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls the renderer-owned slots service.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: the `goal` SessionProjectionMap key merge (single source, the domain's pure outlet).
import type { GoalProjection, GoalRef } from '@deepseek-ai/dsh-goal/client'
import type { GoalActionResult, UiGoal } from './controls.ts'
import { createGoalActivationSource } from './activation-source.ts'
import { GoalCommandInputView } from './GoalCommandInputView.tsx'
import { GoalCommandReference } from './GoalCommandReference.tsx'
import { goalCommandInputDefinition } from './goal-command-input.ts'
import { goalCommandReferenceRule } from './user-text-rules.ts'
export type {} from './user-text-rules.ts'
import { en, ja, es, fr, de, ru, pt, zh, type GoalKey } from './locales.ts'

export type { GoalActionResult, GoalActivationSnapshot, GoalControls, UiGoal } from './controls.ts'
export type { GoalKey } from './locales.ts'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    /** A live goal read waiting for initial history and its RPC result. */
    goalActivation: unknown
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Copy of the command bubble. */
    goal: GoalKey
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'goal'

/** Required services for the goal controls, command-input projection, Remote mutations, and copy. */
export const inject = ['slots', 'sessions', 'remote', 'remote.goals', 'locale', 'uiConversation']

/**
 * Client plugin body: the goal controls and the command bubble.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.uiConversation.events.register(goalCommandInputDefinition)
  ctx.uiConversation.userText.register(goalCommandReferenceRule)
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-goal: dictionaries')

  ctx.slots.inject('conversation.user.text.node', () => ctx.slots.register({
    name: 'conversation.user.text.node',
    key: 'command',
    priority: 100,
  }, GoalCommandReference))

  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node',
    key: 'command-input',
    locale: NS,
  }, GoalCommandInputView))

  const sessions = ctx.sessions

  /** The session's current projected CAS ref, read at verb call time (no staleness fence: the RPC's CAS is the guard). */
  const refOf = (sessionId: SessionId): GoalRef | undefined => {
    const face = sessions.binding(sessionId)?.session.projections.faceOf('goal')
    const projection = face?.getSnapshot() as GoalProjection | null | undefined
    if (projection == null) return undefined
    return { id: projection.goal.id, revision: projection.goal.revision }
  }

  const noCurrentGoal: GoalActionResult = {
    ok: false,
    error: { code: 'no-current-goal', message: 'no current goal to mutate' },
  }

  const uiGoal: UiGoal = {
    controlsOf: (sessionId) => {
      const binding = sessions.binding(sessionId)
      if (binding === undefined) throw new Error(`ui-goal: session "${sessionId}" is unavailable`)
      const goal = binding.session.projections.faceOf('goal') as HostObservable<GoalProjection | null | undefined>
      const activation = createGoalActivationSource({
        projection: goal,
        session: binding.session,
        getGoal: async () => {
          if (sessions.binding(sessionId) !== binding) {
            throw new Error(`ui-goal: session "${sessionId}" is unavailable`)
          }
          return sessions.using(sessionId, { source: 'goalActivation' }, async (reference) => {
            const state = reference.binding.session.getSnapshot()
            if (state.openState !== 'open') {
              throw state.openError ?? new Error(`session "${sessionId}" is not open`)
            }
            return ctx.remote.goals.get(sessionId)
          })
        },
        subscribeActivation: listener => ctx.remote.$on('goal/activation-changed', (event) => {
          if (event.sessionId === sessionId) listener(event.goal)
        }),
        subscribeReset: listener => ctx.on('connection/reset', listener),
      })
      const change = async (method: 'pause' | 'resume' | 'clear'): Promise<GoalActionResult> => {
        const ref = refOf(sessionId)
        return ref === undefined ? noCurrentGoal : await ctx.remote.goals[method](sessionId, ref)
      }
      return { goal, activation, pause: () => change('pause'), resume: () => change('resume'), clear: () => change('clear') }
    },
  }
  ctx.provide('uiGoal', uiGoal)
}
