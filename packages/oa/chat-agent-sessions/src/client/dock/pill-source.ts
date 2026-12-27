/** What the pills of a conversation follow: the directory for one of its Sessions, DSH's own services for any other. */
import type { Context } from '@deepseek-ai/cordis'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import { errorMessage } from '@deepseek-ai/dsh-error'
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentEntry, ModeEntry, SessionState, SessionEntry } from '@openatelier/agent-contracts/public'
import type { ShowSession } from '../service.ts'
import type { AgentSessions } from '../source.ts'
import { agentPills, type TaskActions } from './agent-pills.ts'
import type { NotPutAway, PillFacts, PillTask } from './pills.ts'

type Entries = ReadonlyMap<SessionId, SessionEntry>

function childrenOf(entries: Entries, { ref }: SessionEntry): readonly (readonly [SessionId, SessionEntry])[] {
  return [...entries].filter(([, { parent, archived }]) => parent?.id === ref.id && !archived)
}

function isInTurn({ status }: SessionEntry): boolean {
  return status === 'running' || status === 'needs-input'
}

/** Between turns an agent may still wait for a command it left running, or for another agent. */
function isAtWork(entry: SessionEntry): boolean {
  return isInTurn(entry) || entry.isAwaiting === true
}

/** Putting a conversation away puts away what is under it, so all of that has to have ended as well. */
function hasEnded(entries: Entries, entry: SessionEntry): boolean {
  return !isAtWork(entry) && childrenOf(entries, entry).every(([, child]) => hasEnded(entries, child))
}

const tokens = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })

function childDetail(child: SessionEntry, agents: readonly AgentEntry[], modeLabel: (mode: ModeEntry) => string): string {
  const { agentId, supplierId, modelId, modeId, strengthId, context } = child
  const agent = agents.find(item => item.id === agentId)
  const supplier = agent?.suppliers.find(item => item.id === supplierId)
  const models = supplier?.models ?? agent?.suppliers.flatMap(item => item.models)
  const model = models?.find(item => item.id === modelId)
  const strength = model?.strengths.find(item => item.id === strengthId)
  const mode = agent?.modes.find(item => item.id === modeId)
  const size = context?.size ?? model?.contextWindow
  const used = context && [tokens.format(context.used), size && tokens.format(size)].filter(Boolean).join(' / ')
  return [model?.label, strength?.label, mode && modeLabel(mode), used].filter(Boolean).join(' · ')
}

/** The facts behind the pills of every conversation. */
export class PillSources {
  /**
   * @param ctx - scope with DSH's own services.
   * @param sessions - the directory's Sessions.
   * @param actions - what can be done with a task of the directory.
   */
  constructor(private readonly ctx: Context, private readonly sessions: AgentSessions, private readonly showChild: ShowSession,
    private readonly actions: TaskActions, private readonly catalog: HostObservable<readonly AgentEntry[]>,
    private readonly modeLabel: (mode: ModeEntry) => string) {}

  /**
   * Follow the pills of one conversation.
   * @param session - the conversation.
   * @returns what its pills show, the same object until something in it changed.
   */
  of(session: SessionId): HostObservable<PillFacts> {
    const { sessions } = this
    const { current } = sessions.states
    let entries: ReadonlyMap<SessionId, SessionEntry> | undefined
    let agents: readonly AgentEntry[] | undefined
    let told: SessionState | undefined
    let facts: PillFacts | undefined
    let workspace: PillFacts['workspace']
    const files = async (signal: AbortSignal) => {
      const result = await this.ctx.remote.oaConversation.workspaceFiles(sessions.refOf(session), signal)
      if (!result.ok) throw result.error
      return result.value
    }
    return {
      getSnapshot: () => {
        const state = current.getSnapshot().get(session)
        const latest = sessions.entries.getSnapshot()
        const known = this.catalog.getSnapshot()
        if (agents !== known || facts === undefined || entries !== latest || state?.tasks !== told?.tasks
          || state?.workspaceDiff !== told?.workspaceDiff
          || state?.goal !== told?.goal || state?.turn !== told?.turn) {
          const diff = state?.workspaceDiff
          const ended = told?.turn != null && told.turn.id !== state?.turn?.id
          if (!diff || (diff.additions === 0 && diff.deletions === 0)) workspace = undefined
          else if (ended || workspace?.additions !== diff.additions || workspace.deletions !== diff.deletions) {
            workspace = { ...diff, files }
          }
          agents = known
          told = state
          entries = latest
          const reported = agentPills(session, state, this.actions, (to, line) => this.say(to, line))
          const tasks: PillTask[] = [...reported.tasks]
          const owner = latest.get(session)
          for (const [id, child] of owner === undefined ? [] : childrenOf(latest, owner)) {
            const resting = child.status === 'error' ? 'failed' : 'completed'
            tasks.push({
              id, session: id, title: child.title, detail: childDetail(child, known, this.modeLabel), kind: 'subagent',
              detach: () => sessions.list.detach(id),
              status: isAtWork(child) ? 'running' : resting, view: () => this.showChild(id),
              ...isInTurn(child) ? { stop: async () => {
                const result = await sessions.session.cancel({ sessionId: id })
                if (!result.ok) throw result.error
              } } : {},
              ...hasEnded(latest, child) ? { putAway: () => sessions.list.setArchived(id, true, 'put-away') } : {},
            })
          }
          facts = {
            ...reported, tasks, putAwayEnded: () => this.putAwayEnded(session),
            ...workspace && { workspace },
          }
        }
        return facts
      },
      subscribe: (listener) => {
        const stops = [this.catalog.subscribe(listener), sessions.entries.subscribe(listener), current.subscribe(listener)]
        return () => { for (const stop of stops) stop() }
      },
    }
  }

  /** Conversations go one by one and what the CLI started itself all at once, so one that fails keeps none of the others. */
  private async putAwayEnded(session: SessionId): Promise<readonly NotPutAway[]> {
    const { sessions, actions } = this
    const entries = sessions.entries.getSnapshot()
    const owner = entries.get(session)
    if (owner === undefined) return []
    const conversations = childrenOf(entries, owner).filter(([, child]) => hasEnded(entries, child))
    const tasks = (sessions.states.current.getSnapshot().get(session)?.tasks ?? []).filter(task => task.actions.includes('archive-task'))
    const attempts = [
      ...conversations.map(([id, { title }]) => ({ titles: [title], attempt: sessions.list.setArchived(id, true, 'put-away') })),
      ...tasks.length === 0 ? [] : [{
        titles: tasks.map(({ title }) => title), attempt: actions.putAway(session, tasks.map(({ id }) => id)),
      }],
    ]
    const outcomes = await Promise.allSettled(attempts.map(({ attempt }) => attempt))
    return outcomes.flatMap((outcome, index) => {
      if (outcome.status === 'fulfilled') return []
      return (attempts[index]?.titles ?? []).map(title => ({ title, reason: errorMessage(outcome.reason) }))
    })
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
