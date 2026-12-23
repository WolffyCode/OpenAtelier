/** What the pills of a conversation follow: the directory for one of its Sessions, DSH's own services for any other. */
import type { Context } from '@deepseek-ai/cordis'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionState, SessionEntry } from '@openatelier/agent-contracts/public'
import type { ShowSession } from '../service.ts'
import type { AgentSessions } from '../source.ts'
import { agentPills, type TaskActions } from './agent-pills.ts'
import { dshPills } from './dsh-pills.ts'
import type { PillFacts, PillTask } from './pills.ts'

/** The facts behind the pills of every conversation. */
export class PillSources {
  /**
   * @param ctx - scope with DSH's own services.
   * @param sessions - the directory's Sessions.
   * @param actions - what can be done with a task of the directory.
   */
  constructor(private readonly ctx: Context, private readonly sessions: AgentSessions, private readonly showChild: ShowSession,
    private readonly actions: TaskActions) {}

  /**
   * Follow the pills of one conversation.
   * @param session - the conversation.
   * @returns what its pills show, the same object until something in it changed.
   */
  of(session: SessionId): HostObservable<PillFacts> {
    const { sessions } = this
    const { current } = sessions.states
    // A conversation the directory lists only later has nothing of DSH's to show meanwhile.
    const own = sessions.owns(session) || this.ctx.sessions.binding(session) === undefined ? undefined : dshPills(this.ctx, session)
    let entries: ReadonlyMap<SessionId, SessionEntry> | undefined
    let told: SessionState | undefined
    let facts: PillFacts | undefined
    return {
      getSnapshot: () => {
        if (own !== undefined && !sessions.owns(session)) return own.getSnapshot()
        const state = current.getSnapshot().get(session)
        const latest = sessions.entries.getSnapshot()
        if (facts === undefined || entries !== latest || state?.tasks !== told?.tasks
          || state?.goal !== told?.goal || state?.turn !== told?.turn) {
          told = state
          entries = latest
          const reported = agentPills(session, state, this.actions, (to, line) => this.say(to, line))
          const tasks: PillTask[] = [...reported.tasks]
          const owner = latest.get(session)
          for (const [id, child] of latest) {
            if (!owner || child.parent?.id !== owner.ref.id || child.archived) continue
            const active = child.status === 'running' || child.status === 'needs-input'
            const resting = child.status === 'error' ? 'failed' : 'completed'
            tasks.push({
              id, title: child.title, detail: child.modelId ?? child.agentId, kind: 'subagent',
              status: active ? 'running' : resting, view: () => this.showChild(id),
              ...active ? { stop: async () => {
                const result = await sessions.session.cancel({ sessionId: id })
                if (!result.ok) throw result.error
              } } : { putAway: () => sessions.setArchived(id, true) },
            })
          }
          facts = { ...reported, tasks }
        }
        return facts
      },
      subscribe: (listener) => {
        const stops = [sessions.entries.subscribe(listener), current.subscribe(listener)]
        if (own !== undefined) stops.push(own.subscribe(listener))
        return () => { for (const stop of stops) stop() }
      },
    }
  }

  /**
   * Bring a conversation of either kind to the user.
   * @param session - the conversation.
   * @param show - brings one of the directory's.
   */
  async show(session: SessionId, show: ShowSession): Promise<void> {
    if (this.sessions.owns(session)) await show(session)
    else this.ctx.uiWorkspace.openSession(session)
  }

  /**
   * Give the agent a command now, also while a turn runs: waiting for its end, one that ends a goal would never arrive.
   * Paseo has Claude refuse the approvals that wait when it is given one, so nothing is said while the user is asked something.
   */
  private async say(sessionId: SessionId, line: string): Promise<void> {
    const requestId = brandString<SessionRequestId>(randomUUID())
    const said = await this.sessions.session.prompt({ sessionId, requestId, content: [{ type: 'text', text: line }], mode: 'steer' })
    if (!said.ok) throw said.error
  }
}
