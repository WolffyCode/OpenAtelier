/** What works beside a conversation: the pills, the calls that started it, and the conversation of a subagent. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { PILLS_NS } from '../dock/locales.ts'
import { PillDock, type PillDockInjected } from '../dock/PillDock.tsx'
import { CUT_SHORT, type PillKey } from '../dock/pills.ts'
import { PillSources } from '../dock/pill-source.ts'
import { agentMark } from '../mark.tsx'
import { modeWords } from '../modes/words.ts'
import type { WindowParts } from '../window-parts.ts'
import { selectTask, TaskBar, type TaskBarInjected } from './TaskBar.tsx'
import { selectTaskBrief, TaskBrief, type TaskBriefInjected } from './TaskBrief.tsx'
import { SUBAGENT_CALLS, TaskCall, type TaskCallInjected } from './TaskCall.tsx'
import { mainConversationOf, TaskTrigger, type TaskTriggerInjected } from './TaskTrigger.tsx'

/** Before DSH's own bar of a subagent nobody can write to (ui-subagent's -10). */
const TASK_BAR_PRIORITY = -11
/** Before DSH's own line of a call that starts a subagent. */
const TASK_CALL_PRIORITY = -1
/** Before DSH's own row of what began a turn. */
const TASK_TRIGGER_PRIORITY = -1

/**
 * Register everything that shows subagents and background commands.
 * @param parts - what it shows and does.
 */
export function registerTasks({ scope, sessions, known, continuations, markFacts, translate, translateMode, show }: WindowParts): void {
  const pills = new PillSources(scope, sessions, show, {
    view: (session, task) => show(sessions.list.openTask(session, task)),
    stop: (session, id) => sessions.tasks.stop(session, id), putAway: (session, ids) => sessions.tasks.putAway(session, ids),
  }, known, mode => modeWords(mode, translateMode).label)
  const openPills = createSnapshotStore<ReadonlyMap<SessionId, PillKey>>(new Map())
  const openPill = (session: SessionId, key: PillKey | undefined): void => {
    const next = new Map(openPills.getSnapshot())
    if (key === undefined) next.delete(session)
    else next.set(session, key)
    openPills.set(next)
  }
  const PillMark = agentMark(markFacts, false)
  scope.slots.inject('conversation.input.dock', () => scope.slots.register({
    name: 'conversation.input.dock', id: 'agent-pills', order: 15, locale: PILLS_NS,
    inject: (sessionId: SessionId): PillDockInjected => ({
      hooks: {
        entries: sessions.entries, states: sessions.states.current,
        pills: pills.of(sessionId), open: openPills, status: scope.uiSession.sessionStatus,
      }, sessionId, fork: (session, workspace, boundary) => continuations.fork(session, workspace, boundary),
      forkWords: translate, Mark: PillMark, setOpen: openPill,
      fileWords: scope.locale.bind('deliverables'),
      openResource: (url) => { scope.sidebarRight.openResource(url, { origin: sessionId }) },
      editGoal: (draft) => {
        const binding = scope.sessions.binding(sessionId)
        if (binding === undefined) return
        const input = scope.conversation.input.for(binding.ctx)
        input.setDraft(draft)
        input.focus()
      },
    }),
  }, PillDock))
  scope.slots.inject('tool.call.toolview', function* () {
    for (const key of SUBAGENT_CALLS) {
      yield scope.slots.register({
        name: 'tool.call.toolview', key, priority: TASK_CALL_PRIORITY, locale: 'conversation',
        inject: (sessionId: SessionId): TaskCallInjected => ({
          hooks: { pills: pills.of(sessionId) },
          showChild: async (id) => {
            const child = [...sessions.entries.getSnapshot()].find(([, entry]) => entry.ref.id === id)
            if (child) await show(child[0])
          },
          failed: (title, reason) => {
            const words = scope.locale.bind(PILLS_NS)
            return reason === '' ? `${title} ${words('task.failed')}` : words('task.failedFor', { title, reason })
          },
          cutShort: status => scope.locale.bind(PILLS_NS)(CUT_SHORT[status]),
        }),
      }, TaskCall)
    }
  })
  scope.slots.inject('conversation.chat.user.before', () => scope.slots.register({
    name: 'conversation.chat.user.before', locale: PILLS_NS, select: selectTaskBrief,
    inject: (): TaskBriefInjected => ({ hooks: { entries: sessions.entries }, show }),
  }, TaskBrief))
  scope.slots.inject('conversation.chat.node', () => scope.slots.register({
    name: 'conversation.chat.node', key: 'turn-trigger', priority: TASK_TRIGGER_PRIORITY, locale: 'chat',
    inject: (sessionId: SessionId): TaskTriggerInjected => {
      const { list } = scope.sessions
      return {
        hooks: {
          parent: {
            getSnapshot: () => mainConversationOf(list.getSnapshot().byId[sessionId]),
            subscribe: listener => list.subscribe(listener),
          },
        },
        brief: () => scope.locale.bind(PILLS_NS)('task.brief'),
      }
    },
  }, TaskTrigger))
  scope.slots.inject('conversation.composer', () => scope.slots.register({
    name: 'conversation.composer', priority: TASK_BAR_PRIORITY, locale: PILLS_NS,
    select: selectTask,
    inject: (): TaskBarInjected => ({ pillsOf: session => pills.of(session), back: owner => pills.show(owner, show) }),
  }, TaskBar))
}
