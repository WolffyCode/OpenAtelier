/** The pills of a conversation DSH runs itself, from its own subagents, background jobs and goal. */
import type { Context } from '@deepseek-ai/cordis'
import type { JobView } from '@deepseek-ai/dsh-api-job-controller/client'
import type { SessionProjectionMap, SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { GoalActionResult, GoalControls } from '@deepseek-ai/dsh-client-ui-goal/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-status/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-subagent/client'
import type {} from '@deepseek-ai/dsh-token-meter/client'
import type { PillFacts, PillGoal, PillTask } from './pills.ts'

type CatalogEntry = SessionProjectionMap['subagentCatalog'][number]
type Told = readonly [
  jobs: readonly JobView[] | undefined, observed: unknown, catalog: readonly CatalogEntry[] | undefined, summaries: unknown,
  statuses: unknown, goal: unknown, activation: unknown,
]

const JOB_STATUS: Readonly<Record<JobView['status'], PillTask['status']>> = {
  running: 'running', stopping: 'running', completed: 'completed', killed: 'stopped', failed: 'failed',
}
/** How a turn that did not complete left its subagent, by the kind of its reason; any other kind stopped it. */
const ENDINGS: ReadonlyMap<string | undefined, PillTask['status']> = new Map([
  ['error', 'failed'], ['max-tokens', 'output-limit'], ['blocked', 'blocked'],
])
const NO_JOBS: readonly JobView[] = []
const TOKENS = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })

async function carriedOut(change: Promise<GoalActionResult>): Promise<void> {
  const result = await change
  if (!result.ok) throw /* plain-error: Shown to the user as it is. */ new Error(result.error.message)
}

function nameOf(entry: CatalogEntry): string | undefined {
  return 'name' in entry ? entry.name : undefined
}

/** The model, strength and use of a subagent, as far as its Session tells. */
function detailOf(entry: CatalogEntry, summary: SessionSummary | undefined): string {
  const { modelSelection, tokenUsage } = summary?.projectionValues ?? {}
  const selection = modelSelection?.lastUsed ?? modelSelection?.next
  const tokens = tokenUsage === undefined
    ? 0
    : tokenUsage.uncachedInputTokens + tokenUsage.outputTokens + tokenUsage.cacheReadTokens + tokenUsage.cacheWriteTokens
  // Without a label the name is the title already.
  const name = entry.label ? nameOf(entry) : undefined
  return [name, selection?.model, selection?.reasoningEffort, tokens === 0 ? undefined : TOKENS.format(tokens)]
    .filter(part => part !== undefined).join(' · ')
}

/** How a subagent stands and since when, by its own turns: it may have been given more to do after the first. */
function progressOf(entry: CatalogEntry, summary: SessionSummary | undefined, isRunning: boolean): Pick<PillTask, 'status' | 'startedAt' | 'endedAt'> {
  const timing = summary?.projectionValues?.subagentTiming
  if (isRunning) return { status: 'running', startedAt: timing?.active?.since ?? entry.createdAt }
  // The Host went down in the middle of a turn, and nothing has taken the subagent up since.
  if (timing?.active !== undefined) return { status: 'stopped', startedAt: timing.active.since, endedAt: timing.active.through }
  const { lastTurnCompleted: isCompleted, lastTurnReason: reason, lastTurnEndedAt: endedAt, settledMs = 0 } = timing ?? {}
  const time = endedAt === undefined ? { startedAt: entry.createdAt } : { startedAt: endedAt - settledMs, endedAt }
  return { status: isCompleted === false ? ENDINGS.get(reason) ?? 'stopped' : 'completed', ...time }
}

function goalOf({ goal, activation, pause, resume, clear }: GoalControls): PillGoal | undefined {
  const current = goal.getSnapshot()
  if (current === undefined || current === null || current.goal.phase === 'complete') return undefined
  const { id, revision, objective, phase, blockedReason } = current.goal
  const live = activation.getSnapshot()
  const isResting = phase === 'active' && live.id === id && live.revision === revision && live.activation === 'disarmed'
  return {
    text: objective, phase: isResting ? 'resting' : phase, draft: `/goal edit ${objective}`,
    ...blockedReason === undefined ? {} : { reason: blockedReason.message },
    pause: () => carriedOut(pause()), resume: () => carriedOut(resume()), clear: () => carriedOut(clear()),
  }
}

/**
 * Follow the pills of one conversation of DSH's own.
 * @param ctx - scope with DSH's Session, job and goal services.
 * @param session - the conversation.
 * @returns what its pills show, the same object until something in it changed.
 */
export function dshPills(ctx: Context, session: SessionId): HostObservable<PillFacts> {
  const { jobs, sessions, uiSession, uiWorkspace } = ctx
  const controls = ctx.uiGoal.controlsOf(session)
  let told: Told | undefined
  let facts: PillFacts | undefined
  /** Subagents seen running on this connection whose turn has not been told to have ended. */
  const unsettled = new Set<SessionId>()

  /** That a subagent no longer runs and that its turn ended arrive apart, in either order: until both have, it still runs. */
  const isUnsettled = (id: SessionId, summary: SessionSummary | undefined, isRunning: boolean): boolean => {
    if (isRunning) unsettled.add(id)
    else if (summary?.projectionValues?.subagentTiming?.active === undefined) unsettled.delete(id)
    return unsettled.has(id)
  }
  const read = (): Told => {
    const { rows, observed } = jobs.state.getSnapshot()
    const { projectionsBySession, byId } = sessions.list.getSnapshot()
    return [
      rows[session], observed, projectionsBySession[session]?.values.subagentCatalog, byId, uiSession.sessionStatus.getSnapshot(),
      controls.goal.getSnapshot(), controls.activation.getSnapshot(),
    ]
  }
  const subagentOf = (entry: CatalogEntry): PillTask => {
    const summary = sessions.list.getSnapshot().byId[entry.id]
    const isRunning = (uiSession.sessionStatus.getSnapshot().get(entry.id)?.running ?? summary?.running) === true
    const { mode } = entry
    const name = nameOf(entry)
    const title = entry.label || summary?.title || name || entry.id
    return {
      id: entry.id, ...name === undefined ? {} : { name }, kind: 'subagent', title, detail: detailOf(entry, summary), ...progressOf(entry, summary, isUnsettled(entry.id, summary, isRunning)),
      ...mode === 'external' ? {} : {
        view: () => {
          uiWorkspace.openSession({ parentSessionId: session, childSessionId: entry.id, mode })
          return Promise.resolve()
        },
      },
    }
  }
  const commandOf = (job: JobView): PillTask => {
    const output = jobs.state.getSnapshot().observed[job.id]?.text
    return {
      id: job.id, kind: 'command', title: job.label, detail: job.detail ?? job.progress ?? '', status: JOB_STATUS[job.status],
      startedAt: job.startedAt, ...output === undefined ? {} : { output },
      watchOutput: () => jobs.observe(job.owner, job.id),
      ...job.status !== 'running' ? {} : {
        stop: async () => {
          const stopped = await jobs.kill(session, job.id)
          if (!stopped.ok) throw stopped.error
        },
      },
    }
  }

  return {
    getSnapshot: () => {
      const now = read()
      if (facts === undefined || told === undefined || now.some((part, index) => part !== told?.[index])) {
        const [rows = NO_JOBS, , catalog = []] = now
        told = now
        facts = { tasks: [...catalog.map(subagentOf), ...rows.map(commandOf)], goal: goalOf(controls) }
      }
      return facts
    },
    subscribe: (listener) => {
      const stops = [
        jobs.watchRows(session), jobs.state.subscribe(listener), sessions.list.subscribe(listener),
        uiSession.sessionStatus.subscribe(listener), controls.goal.subscribe(listener), controls.activation.subscribe(listener),
        // The end of a turn is not told on a later connection when the Host went down with it.
        ctx.on('connection/reset', () => {
          unsettled.clear()
          facts = undefined
          listener()
        }),
      ]
      return () => { for (const stop of stops) stop() }
    },
  }
}
