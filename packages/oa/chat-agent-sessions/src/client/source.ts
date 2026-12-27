/**
 * Conversations of the agent directory as a source of DSH Sessions. This file puts the parts together; what each does is
 * in the folder of its subject. Nothing here depends on which agent a Session belongs to.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionSource, SessionSourceCalls } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { AgentEntry, AgentId, CommandsQuery, HostId, SessionEntry, SessionRef } from '@openatelier/agent-contracts/public'
import type {} from '@openatelier/backend-client/client'
import { toOaSessionId } from '@openatelier/chat-content-embedded/session-ids'
import { AgentCommands, type Speaker } from './directory/commands.ts'
import { AgentDeliveries } from './directory/deliveries.ts'
import { AgentHistory } from './directory/history.ts'
import { ConversationMarks } from './directory/marks.ts'
import { PlannedMoves } from './directory/moves.ts'
import { SeatNames } from './directory/names.ts'
import { AgentQueue } from './directory/queue.ts'
import { AgentReading } from './directory/reading.ts'
import { SessionList } from './directory/session-list.ts'
import { AgentStates } from './directory/states.ts'
import { explainedFailure, type Translate } from './errors.ts'
import type { BusyEnter } from './queue/busy-enter.ts'
import { WaitingMessages } from './queue/waiting.ts'
import { Prompts } from './send/prompts.ts'
import { Uploads } from './send/uploads.ts'
import type { AgentChoice } from './service.ts'
import { SessionSettings } from './settings/session-settings.ts'
import { AgentTasks } from './tasks/tasks.ts'
import { type PendingSink, SessionLog } from './transcript/session-log.ts'
import { AgentChanges } from './transcript/turn-changes.ts'

/** Answers for the commands of a blank conversation an agent of the directory will start. */
export type DraftSpeaker = Pick<Speaker, 'queryOf' | 'say'> & {
  /** What was chosen for a blank conversation; undefined for one DSH starts. */
  choiceOf(draft: SessionId): AgentChoice | undefined
}

/** The directory's Sessions that DSH does not hold, addressed by their OpenAtelier id. */
export class AgentSessions implements SessionSource {
  readonly names: SeatNames
  readonly list: SessionList
  readonly uploads: Uploads
  /** Messages sent from here. */
  readonly prompts: Prompts
  /** Messages that wait for a turn to end. */
  readonly waiting: WaitingMessages
  readonly settings: SessionSettings
  /** The open conversations. */
  readonly log: SessionLog
  /** Messages whose arrival is not certain. */
  readonly deliveries: AgentDeliveries
  /** What holds now for each followed conversation. */
  readonly states: AgentStates
  /** Where the next message of each conversation takes it. */
  readonly moves: PlannedMoves
  readonly reading: AgentReading
  /** The user's messages, and going back to one. */
  readonly history: AgentHistory
  /** What finished turns changed in files. */
  readonly changes = new AgentChanges(id => this.list.owns(id))
  /** Subagents and background commands, and the subagents looked at. */
  readonly tasks: AgentTasks
  readonly commands: AgentCommands
  /** The blank conversations an agent of the directory will start, which take its commands already. */
  private drafts: DraftSpeaker | undefined

  /**
   * @param ctx - scope with the directory's Remote namespaces mounted.
   * @param hostId - Host the directory belongs to.
   * @param publishPending - receives the open requests of each followed conversation.
   * @param translate - copy of this package.
   * @param agentOf - an agent of the catalog, undefined for one it does not list.
   * @param busyEnter - what Enter does while a turn runs.
   */
  constructor(
    private readonly ctx: Context, private readonly hostId: HostId, publishPending: PendingSink, private readonly translate: Translate,
    agentOf: (agent: AgentId) => AgentEntry | undefined, busyEnter: BusyEnter,
  ) {
    const refOf = (id: SessionId): SessionRef => this.refOf(id)
    const entryOf = (id: SessionId): SessionEntry | undefined => this.entryOf(id)
    const queryOf = (id: SessionId): CommandsQuery | undefined => this.queryOf(id)
    const marks = new ConversationMarks()
    this.deliveries = new AgentDeliveries(ctx, refOf, translate)
    this.states = new AgentStates(ctx, refOf, translate)
    this.moves = new PlannedMoves({ entryOf })
    this.reading = new AgentReading(ctx, refOf)
    this.history = new AgentHistory(ctx, refOf, translate, marks)
    this.tasks = new AgentTasks(ctx, refOf, translate)
    this.commands = new AgentCommands(ctx, {
      queryOf, reportedOf: id => this.states.current.getSnapshot().get(id)?.commands, say: (id, line) => this.say(id, line),
    }, translate)
    const { deliveries, states, moves, reading, history, tasks, commands, changes } = this
    const names = new SeatNames({ translate, agentOf, entryOf, moves })
    const uploads = new Uploads({ ctx, translate, queryOf })
    const prompts = new Prompts({ translate, entryOf, names, uploads, deliveries, moves, history, busyEnter })
    const list = new SessionList({
      ctx, hostId, translate, refOf, names, deliveries, states, moves, reading, tasks, requestOf: message => prompts.requests.get(message),
    })
    const log = new SessionLog({
      ctx, translate, refOf, names, list, prompts, deliveries, states, moves, history, marks, changes, tasks, commands, publishPending,
    })
    const queue = new AgentQueue(ctx, refOf, translate)
    this.names = names
    this.uploads = uploads
    this.prompts = prompts
    this.list = list
    this.log = log
    this.waiting = new WaitingMessages({ ctx, translate, entryOf, names, uploads, queue, states, moves, busyEnter })
    this.settings = new SessionSettings({
      agentOf, entryOf, names, states, history, marks, prompts,
      choiceOf: draft => this.drafts?.choiceOf(draft), changed: (session) => { log.changed(session) },
    })
    moves.current.subscribe(() => { log.tellMoves() })
  }

  get rows(): SessionList['rows'] { return this.list.rows }

  /** The directory's own description of each Session. */
  get entries(): SessionList['entries'] { return this.list.entries }

  get grants(): SessionList['grants'] { return this.list.grants }

  get files(): Uploads['files'] { return this.uploads.files }

  get archive(): SessionList['archive'] { return this.list.archive }

  owns(sessionId: SessionId): boolean {
    return this.list.owns(sessionId)
  }

  /** Have the commands of blank conversations answered for by what starts them. */
  speakForDrafts(drafts: DraftSpeaker): void {
    this.drafts = drafts
  }

  offersCommands(sessionId: SessionId): boolean {
    return this.drafts?.queryOf(sessionId) !== undefined
  }

  private queryOf(sessionId: SessionId): CommandsQuery | undefined {
    const entry = this.entryOf(sessionId)
    if (entry === undefined) return this.drafts?.queryOf(sessionId)
    const { agentId, cwd, supplierId } = entry
    return { hostId: this.hostId, agentId, cwd, ...supplierId === undefined ? {} : { supplierId } }
  }

  /** Send a line as the user's message, starting the conversation with it when it has not started. */
  say(sessionId: SessionId, line: string): Promise<RemoteResult<unknown>> {
    if (!this.list.owns(sessionId) && this.drafts !== undefined) return this.drafts.say(sessionId, line)
    const requestId = brandString<SessionRequestId>(randomUUID())
    return this.session.prompt({ sessionId, requestId, content: [{ type: 'text', text: line }], mode: 'queue' })
  }

  readonly session: SessionSourceCalls = {
    follow: ({ address }, signal) => this.log.follow(address.kind === 'session' ? address.sessionId : address.childSessionId, signal),
    page: ({ address }, signal) => this.log.earlier(address.kind === 'session' ? address.sessionId : address.childSessionId, signal),
    projections: () => Promise.resolve({ ok: true, value: null }),
    prompt: (request, signal) => this.prompts.prompt(request, signal),
    cancel: async ({ sessionId }) => {
      const { hostId, id } = this.refOf(sessionId)
      try {
        await this.ctx.oaBackend.host(hostId).chat.cancel(id)
      } catch (error) {
        return { ok: false, error: explainedFailure(error, 'stop-turn', this.translate) }
      }
      return { ok: true, value: { accepted: true } }
    },
    rename: async ({ sessionId, title }) => {
      const { hostId, id } = this.refOf(sessionId)
      try {
        await this.ctx.oaBackend.host(hostId).agents.update(id, { name: title })
      } catch (error) {
        return { ok: false, error: explainedFailure(error, 'rename', this.translate) }
      }
      return { ok: true, value: { title, seq: this.list.nextMark() } }
    },
    updateQueue: request => this.waiting.update(request),
    attachment: request => this.log.attachment(request),
  }

  /** Have the last message once more in the composer, for the one the conversation was with before. Nothing is sent. */
  async goBack(session: SessionId): Promise<void> {
    const seat = this.names.formerOf(this.entryOf(session))?.seat
    if (seat?.supplierId === undefined || seat.modelId === undefined) return
    const { agentId, supplierId, modelId } = seat
    await this.history.copyLast(session)
    this.moves.plan(session, { agentId, supplierId, modelId })
  }

  /** The directory's reference of a conversation; a subagent's belongs to the conversation it works for. */
  refOf(sessionId: SessionId): SessionRef {
    return { hostId: this.hostId, id: toOaSessionId(this.tasks.opened.getSnapshot().get(sessionId)?.owner ?? sessionId) }
  }

  private entryOf(sessionId: SessionId): SessionEntry | undefined {
    return this.list.entries.getSnapshot().get(sessionId)
  }
}
