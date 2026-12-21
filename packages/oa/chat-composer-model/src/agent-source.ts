/** The composer of a conversation an agent of the directory runs. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@openatelier/chat-agent-sessions/client/service'
import { agentCli, pickedChoice } from './agent-catalog.ts'
import type { Source } from './session.ts'
import { surroundingsOf } from './surroundings.ts'

/**
 * Show what a started conversation runs with.
 * @param ctx - embedded chat plugin scope.
 * @param binding - retained Session of the directory.
 * @returns the source of its composer.
 */
export function agentSource(ctx: Context, binding: SessionBinding): Source {
  const surroundings = surroundingsOf(ctx, binding)
  const { agents, sessions } = ctx.agentSessions
  return {
    read() {
      const entry = sessions.getSnapshot().get(binding.sessionId)
      const clis = agents.getSnapshot().filter(agent => agent.id === entry?.agentId)
        .map(agent => agentCli(agent, ctx.agentSessions.problemOf(agent)))
      return {
        ...surroundings.read(entry?.cwd), clis, current: entry === undefined ? null : pickedChoice(entry, clis[0]),
        error: null, loading: false, saving: false, canSwitch: false,
        meter: { pressure: undefined, breakdown: undefined, usage: undefined, stats: undefined },
      }
    },
    subscribe(listener) {
      const stops = [surroundings.subscribe(listener), agents.subscribe(listener), sessions.subscribe(listener)]
      return () => { for (const stop of stops) stop() }
    },
    refresh: () => ctx.agentSessions.refresh(),
    setDraft: surroundings.setDraft.bind(surroundings),
  }
}
