/**
 * The rows of one conversation as DSH Session events. DSH appends to a log, while a row can grow or settle in place, so
 * every change is either told as further events or, when that is not possible, asks for the whole window again.
 */
import { brandString } from '@deepseek-ai/dsh-brand'
import type {
  SessionAssistantStreamBaseline, SessionAssistantStreamFrame, SessionFollowFrame, SessionRequestId,
  SessionWireEvent,
} from '@deepseek-ai/dsh-api-session-controller/types'
import type { TurnLocation } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { CommandId } from '@deepseek-ai/dsh-commands/types'
import type { LlmAttemptId, MessageId as DshMessageId, ToolCallId } from '@deepseek-ai/dsh-llm/types'
import { SessionSeq, type SessionId, type SessionEventMap, type SessionEventType, type TurnEndReason } from '@deepseek-ai/dsh-session/types'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import type {
  AgentId, ConversationItem, FileChange, ItemId, MessageId, Page, PromptBlock, PublicUpdate, Row, Seat, SessionState,
  TurnFailureCode, TurnId, SessionRef, TurnUsage,
} from '@openatelier/agent-contracts/public'
import { toDshSessionId } from '@openatelier/chat-content-embedded/session-ids'
import { NOTICE_CHANGE_EVENT, NOTICE_EVENT, type AgentNotice } from '../notice/notice.ts'
import { isImageLink, jsonOf, messageContent, pathOf } from './message.ts'
import { CLOCK_EVENT } from './turn-clock.ts'
import { TODO_CALL, translateTool, type ToolRow, type ToolWords, type TranslatedCall } from './tool-call.ts'

/** What a live change adds to the window; undefined asks for the whole window again. */
export type TranscriptChange = readonly Exclude<SessionFollowFrame, { type: 'snapshot' }>[] | undefined

/** The whole window as a follow opening carries it. */
export interface TranscriptWindow {
  readonly events: readonly SessionWireEvent[]
  /** Seq of the last event; the seq before the first one while there is none. */
  readonly cursor: number
  readonly assistantStream: SessionAssistantStreamBaseline
}

type Compaction = Extract<PublicUpdate, { sessionUpdate: 'compaction_update' }>
type AgentChange = Extract<PublicUpdate, { sessionUpdate: 'agent_change' }>
/** What another agent wrote, or the daemon tells of one. */
type AgentWords = Extract<PublicUpdate, { sessionUpdate: 'agent_notice' }>

/** What is said of the agent replacing the conversation so far by a summary. */
export interface CompactionWords {
  readonly running: string
  readonly done: string
  readonly stopped: string
  readonly failed: string
  /** How much smaller the context became, or empty when the agent does not say. */
  sizes(before: number | undefined, after: number | undefined): string
}

/** Facts of the conversation the rows do not carry. */
export interface TranscriptContext {
  /** Model shown with a reply. */
  readonly model: { readonly provider: string; readonly model: string }
  /** The prompt request a message was sent with, so the composer's own echo of it goes when the row arrives. */
  /** Attachments returned by the uploader while this page is open. */
  filesOf?(message: MessageId): readonly import('@openatelier/agent-contracts').NativeAttachment[] | undefined
  requestOf(message: MessageId): SessionRequestId | undefined
  now(): number
  /** Whether the conversation is a subagent's: what it is asked comes from the one it works for. */
  readonly isTask?: boolean
  /** Localized link to a child that supplied a result. */
  childUpdate(event: Exclude<AgentWords['event'], 'message'>, title: string, child: SessionRef | undefined): Pick<AgentNotice, 'title' | 'opens'>
  /** Since when a subagent works. All it does is one turn, and a window may begin in the middle of it. */
  readonly taskStartedAt?: number | undefined
  readonly words: ToolWords
  readonly compaction: CompactionWords
  /** Said for a failed turn, by what it came from. */
  readonly failures: Readonly<Record<TurnFailureCode, string>>
  /** For a failure that came without a reason: where to look, with something said just before it and without. */
  readonly unexplained: { readonly afterWords: string; readonly alone: string }
  /** Said where a model request failed and was made again. */
  readonly rejectedPlan: string
  readonly retried: string
  /** What changed after the turn of a message, such as the model, each said as a line across the conversation. */
  changesAfter(message: MessageId): readonly Pick<AgentNotice, 'title' | 'divider'>[]
  /** Hears what a finished turn changed in files, with the event that announces it. */
  changed?(seq: number, turn: number, changes: readonly FileChange[]): void
  /** The icon of an agent in the catalog. */
  iconOf?(agent: AgentId): string | undefined
  /** Who the conversation was with where the window begins. */
  readonly seat?: Seat | undefined
  /** Says that somebody else went on with the conversation. */
  moved(change: Pick<AgentChange, 'from' | 'to' | 'itemCount' | 'isShortened'>): Pick<AgentNotice, 'title' | 'move'>
  /** Said while a message takes it to somebody else. */
  moving(): Pick<AgentNotice, 'title'>
  /** What the conversation goes on from, said below its first message. */
  readonly origin?: { readonly title: string; readonly session?: SessionId } | undefined
}

/** First seq and first turn number of a window. */
export interface TranscriptStart { readonly seq: number; readonly turn: number }

/** Where a conversation's first window with rows begins, with room below it for the history loaded later. */
export const FIRST_WINDOW: TranscriptStart = { seq: 1_000_000_000, turn: 1_000_000 }

/** The sender named on an incoming message, even when its conversation is no longer available. */
type Sender = Pick<AgentNotice, 'title' | 'opens'>

const TASK_SOURCE = { kind: 'user', isTask: true } as const

/**
 * Recognize messages from agents and instructions given to a subagent.
 * @param source - the source of a user message.
 * @returns whether it is one.
 */
export function isTaskSource(source: unknown): source is typeof TASK_SOURCE & { readonly sender?: Sender } {
  if (typeof source !== 'object' || source === null || !('kind' in source) || source.kind !== 'user'
    || !('isTask' in source) || source.isTask !== true) return false
  if (!('sender' in source)) return true
  const { sender } = source
  return typeof sender === 'object' && sender !== null && 'title' in sender && typeof sender.title === 'string'
    && (!('opens' in sender) || (typeof sender.opens === 'string' && sender.opens.length > 0))
}

type TextUpdate = Extract<PublicUpdate, { sessionUpdate: 'agent_message_chunk' | 'agent_thought_chunk' }>
type CommandRun = Extract<PublicUpdate, { sessionUpdate: 'command_run' }>
type SurfacePlacement = { readonly surfaceOp: 'append' }

interface ReplyAttempt {
  readonly row: ItemId
  readonly step: number
  readonly attemptId: LlmAttemptId
  readonly startedAfterSeq: number
  readonly kind: 'text' | 'reasoning'
  text: string
  chunks: number
  /** What was told while it is written. */
  readonly notices: Map<ItemId, AgentNotice>
}

interface OpenTurn {
  id: TurnId
  /** Reported start, or the opening content's own timestamp while waiting for it. */
  startedAt: number | undefined
  /** Most recent content time, independent of journal placement. */
  lastContentAt: number | undefined
  readonly number: number
  steps: number
  /** Opened for a user message and not used by a reply yet. */
  unusedStep: number | undefined
  /** Steps left open because a tool in them still runs. */
  readonly toolSteps: Map<number, Set<string>>
  hasReply: boolean
  failure?: TurnEndReason
  /** What its tools changed in files, by their row. */
  readonly changes: Map<ItemId, readonly FileChange[]>
}

/** Stands for a command whose answer has not come yet. */
const RUNNING = 'running'
const COMPLETED: TurnEndReason = { kind: 'completed' }
const STOPPED: TurnEndReason = { kind: 'aborted', reason: { kind: 'user' } }

/** Words that send the user to a command to type into the agent's own terminal, which is of no use here. */
const LOGIN_COMMAND = /(?:^|\s)\/login\b/u

/**
 * @param item - the failure.
 * @param context - our words for it.
 * @param isAfterWords - the last thing before it is something the agent said.
 * @returns the agent's reason first, what to do about it in the user's words, and the rest the agent said for the failure
 * row to keep folded (ui-chat DisplayFailure).
 */
function failureOf(
  { code, message }: Extract<ConversationItem, { kind: 'error' }>, { failures, unexplained }: TranscriptContext, isAfterWords: boolean,
) {
  // Its code would say no more to the user than that it failed.
  if (message === '') return { message: isAfterWords ? unexplained.afterWords : unexplained.alone, code: '' }
  // The daemon's words send the user to the shell, where ours name the place in the settings, and the code says no more.
  if (code === 'not-installed') return { message: failures[code], code: '' }
  if (failures[code] !== '' && LOGIN_COMMAND.test(message)) return { message: failures[code], code }
  const [reason = '', ...others] = message.trim().split('\n')
  const original = others.join('\n').trim()
  return { reason, message: failures[code], code, ...original === '' ? {} : { original } }
}

/** The text a reply row shows; a file the agent made reads as a link to it, and an image is shown. */
function replyText({ content }: TextUpdate): string {
  if (content.type === 'text') return content.text
  return isImageLink(content) ? `![${content.name}](<${encodeURI(pathOf(content.uri))}>)` : `[${content.name}](${content.uri})`
}

/** Incremental translation of one followed conversation. */
export class RowTranscript {
  private frames: Exclude<SessionFollowFrame, { type: 'snapshot' }>[] = []
  private readonly settled = new Map<ItemId, string>()
  private readonly callSteps = new Map<string, number>()
  private turn: OpenTurn | undefined
  private closedTurn: TurnId | undefined
  /** The newest reply of each turn, which closes it. */
  private readonly replies = new Map<TurnId, ItemId>()
  /** What turns used, by the reply that closed each. */
  readonly usages = new Map<string, TurnUsage>()
  /** The turn the agent is in, as the Session's state says. */
  private running: SessionState['turn']
  private attempt: ReplyAttempt | undefined
  private turns: number
  private revision = 0
  private nextSeq: number
  private time = 0
  private lastMessage: MessageId | undefined
  /** Titles of the changes told, by their notice. */
  private readonly toldChanges = new Map<string, string>()
  /** Who answers from here on. */
  private seat: Seat | undefined
  /** Who answered each turn, by its number. */
  readonly authors = new Map<number, Seat>()
  /** Number of each turn told. */
  private readonly numbers = new Map<TurnId, number>()
  private moves = 0
  private isMoving = false

  /**
   * @param context - facts the rows do not carry.
   * @param start - where the window begins. A reopened one starts after the one it replaces, as a log never goes back.
   * @param isUntold - the conversation begins in this window, so its first message says what it goes on from.
   */
  constructor(private readonly context: TranscriptContext, start: TranscriptStart, private isUntold = false) {
    this.nextSeq = start.seq
    this.turns = start.turn - 1
    this.seat = context.seat
  }

  /** Number the next turn gets. */
  get nextTurn(): number {
    return this.turns + 1
  }

  /**
   * Translate the window a conversation opens with.
   * @param page - its rows and the turn in progress.
   * @param replacing - whether this opening replaces an existing journal with entries.
   * @returns every event of the window, and the reply still being written.
   */
  open(page: Pick<Page, 'rows' | 'state'>, replacing = false): TranscriptWindow {
    this.running = page.state.turn
    for (const row of page.rows.toSorted((left, right) => left.order - right.order)) this.apply(row)
    if (this.running != null) this.reportStart()
    if (this.running == null) {
      this.endTurn(COMPLETED)
      this.tellChanges()
    }
    // A resumed journal must advance even when the rewind removed every visible entry.
    if (replacing && this.frames.length === 0) {
      this.push('oa/history-cleared', {}, { ignorable: true })
    }
    const events = this.take().flatMap(frame => frame.type === 'event' ? [frame.event] : [])
    const { attempt } = this
    const active = attempt === undefined || this.turn === undefined ? {} : {
      activeAttempt: {
        attemptId: attempt.attemptId, startedAfterSeq: SessionSeq(attempt.startedAfterSeq), turn: this.turn.number, step: attempt.step,
        nextIndex: 1, stream: [{ type: 'chunk', time: this.time, chunk: this.wholeText(attempt) }],
      },
    }
    if (attempt !== undefined) attempt.chunks = 1
    return { events, cursor: this.nextSeq - 1, assistantStream: { revision: this.revision, ...active } }
  }

  /**
   * Take in a new or changed row.
   * @param row - the row as it stands now.
   * @returns the events that say what changed.
   */
  upsert(row: Row): TranscriptChange {
    return this.apply(row) ? this.take() : undefined
  }

  /**
   * Take in what now holds for the Session; a turn that is over takes no more rows.
   * @param state - the changed fields.
   * @returns newly reported starts or closing events for the current turn.
   */
  state(state: SessionState): TranscriptChange {
    if (state.turn === undefined) return []
    if (this.running != null && state.turn?.id !== this.running.id) this.endTurn(COMPLETED)
    this.running = state.turn
    this.reportStart()
    if (this.running === null && this.turn === undefined) this.tellChanges()
    return this.take()
  }

  /**
   * Say at once what the user changed between two turns.
   * @returns the events.
   */
  changed(): TranscriptChange {
    if (this.turn === undefined) this.tellChanges()
    return this.take()
  }

  /**
   * Say that a message takes the conversation to somebody else, until that is so or came to nothing.
   * @param isUnderWay - whether it does.
   * @returns the events.
   */
  moving(isUnderWay: boolean): TranscriptChange {
    if (isUnderWay !== this.isMoving) this.tellMoving(isUnderWay)
    return this.take()
  }

  private tellMoving(isUnderWay: boolean): void {
    this.isMoving = isUnderWay
    if (isUnderWay) this.moves += 1
    const told: AgentNotice = {
      id: `moving/${String(this.moves)}`, severity: 'info', description: '', divider: 'moving', ...this.context.moving(),
      ...isUnderWay ? { isOngoing: true } : { isGone: true },
    }
    this.push(isUnderWay ? NOTICE_EVENT : NOTICE_CHANGE_EVENT, told, { ignorable: true })
  }

  private take(): Exclude<SessionFollowFrame, { type: 'snapshot' }>[] {
    const { frames } = this
    this.frames = []
    return frames
  }

  /** @returns whether the row could be told as further events. */
  private apply(row: Row): boolean {
    const { item } = row
    // A following prompt may be the first indication that a turn without a usage row ended.
    if (item.kind === 'update' && item.update.sessionUpdate === 'user_message_chunk'
      && !this.settled.has(row.id) && this.turn?.id !== row.turn) this.endTurn(COMPLETED)
    // Dates assigned solely for journal placement never enter the turn clock.
    this.time = item.kind === 'turn-end' || item.kind === 'error'
      ? row.endedAt ?? this.time : row.startedAt ?? row.endedAt ?? this.context.now()
    switch (item.kind) {
      case 'update': {
        const applied = this.applyUpdate(row, item.update)
        const turn = this.turn
        if (applied && turn?.id === row.turn) {
          const last = row.endedAt ?? row.startedAt
          if (last !== undefined && (turn.lastContentAt === undefined || last > turn.lastContentAt)) turn.lastContentAt = last
        }
        return applied
      }
      case 'turn-end': {
        const reply = this.replies.get(row.turn)
        if (item.usage !== undefined && reply !== undefined) this.usages.set(reply, item.usage)
        this.noteAuthor(row.turn, item.modelId)
        const stoppedByUser = item.reason === 'cancelled'
        if (this.turn?.id === row.turn) {
          this.endTurn(stoppedByUser ? STOPPED : COMPLETED, row)
        } else {
          const turn = this.numbers.get(row.turn)
          if (turn !== undefined && (row.startedAt !== undefined || row.endedAt !== undefined || stoppedByUser)) {
            this.push(CLOCK_EVENT, {
              turn, ...row.startedAt === undefined ? {} : { startedAt: row.startedAt },
              ...row.endedAt === undefined ? {} : { endedAt: row.endedAt }, ...stoppedByUser ? { stoppedByUser } : {},
            }, { ignorable: true })
          }
        }
        return true
      }
      case 'error':
        if (this.settled.has(row.id)) return true
        this.settled.set(row.id, item.message)
        // Said after its turn was closed, it opens one more: a failure is never left out.
        if (this.closedTurn === row.turn) this.closedTurn = undefined
        this.enterTurn(row)
        if (this.turn !== undefined) {
          this.turn.failure = { kind: 'error', error: failureOf(item, this.context, this.attempt?.kind === 'text') }
          if (this.running?.id !== row.turn || row.endedAt !== undefined) this.endTurn(this.turn.failure, row)
        }
        return true
      case 'permission':
      case 'question':
        // Requests are answered in the composer's place, not in the flow.
        return true
      default:
        return assertNever(item, 'conversation item')
    }
  }

  private applyUpdate(row: Row, update: PublicUpdate): boolean {
    switch (update.sessionUpdate) {
      case 'user_message_chunk':
        return this.applyMessage(row, [update.content, ...update.attachments ?? []], update.messageId)
      case 'agent_notice':
        return this.applyAgentWords(row, update)
      case 'agent_message_chunk':
      case 'agent_thought_chunk':
        return this.applyReply(row, update)
      case 'tool_call':
      case 'tool_call_update':
        return this.applyTool(row, update)
      case 'command_run':
        return this.applyCommand(row, update)
      case 'notice':
        return this.applyNotice(row, { severity: update.severity, title: update.title, description: update.description ?? '' })
      case 'model_retry':
        return this.applyNotice(row, { severity: 'info', title: this.context.retried, description: '' })
      case 'plan':
        return this.applyCall(row, `${row.id}/plan`, {
          name: TODO_CALL, args: { todos: update.entries.map(({ content, status }) => ({ content, status })) },
          result: { text: '', isError: false, meta: {} },
        })
      case 'compaction_update':
        return this.applyCompaction(row, update)
      case 'agent_change':
        return this.applyMove(row, update)
    }
  }

  private applyMessage(row: Row, prompt: readonly PromptBlock[], messageId: MessageId, sender?: Sender): boolean {
    const files = this.context.filesOf?.(messageId)
    const attached = prompt.some(block => block.type === 'uploaded_file' || block.type === 'forge_issue' || block.type === 'forge_change_request')
    const blocks = !files || attached ? prompt : [...prompt, ...files]
    const forge = blocks.flatMap((block) => {
      if (block.type !== 'forge_issue' && block.type !== 'forge_change_request') return []
      const { type, url, title, number, projectPath } = block
      return [{ type, url, title, number, ...projectPath && { projectPath } }]
    })
    const content = messageContent(blocks.filter(block => block.type !== 'forge_issue' && block.type !== 'forge_change_request'))
    const rpcId = this.context.requestOf(messageId)
    const own = rpcId === undefined ? { kind: 'user' as const } : { kind: 'user' as const, rpcId }
    const ordinary = this.context.isTask === true ? TASK_SOURCE : { ...own, ...forge.length > 0 && { forge } }
    const source = sender === undefined ? ordinary : { ...TASK_SOURCE, sender }
    return this.applyWords(row, JSON.stringify([content, sender, forge]), messageId, () => {
      this.append('user/message', { id: brandString<DshMessageId>(messageId), role: 'user', content, source }, { surfaceOp: 'append' })
    })
  }

  /** What another agent wrote stands where a message of the user's would; of one that is done or waits a line is said. */
  private applyAgentWords(row: Row, { event, from, title, text, messageId }: AgentWords): boolean {
    if (event === 'message') {
      const sender = from === undefined ? { title } : { title, opens: toDshSessionId(from.id) }
      return this.applyMessage(row, [{ type: 'text', text }], messageId, sender)
    }
    const told: AgentNotice = {
      id: row.id, ...this.context.childUpdate(event, title, from), severity: event === 'errored' ? 'error' : 'info', description: '',
    }
    return this.applyWords(row, JSON.stringify(told), messageId, () => { this.push(NOTICE_EVENT, told, { ignorable: true }) })
  }

  /** Words from outside begin a turn, or join the one that runs. */
  private applyWords(row: Row, material: string, messageId: MessageId, append: () => void): boolean {
    const known = this.settled.get(row.id)
    if (known !== undefined) return known === material
    this.settled.set(row.id, material)
    const isSteer = this.turn?.id === row.turn
    if (!isSteer) this.tellChanges()
    this.lastMessage = messageId
    this.enterTurn(row)
    this.settleReply()
    const step = this.openStep()
    append()
    if (this.turn !== undefined) this.turn.unusedStep = step
    if (this.isUntold) this.tellOrigin()
    return true
  }

  /** Say what changed since the last turn, once each. */
  private tellChanges(): void {
    const { lastMessage } = this
    if (lastMessage === undefined) return
    for (const [index, { title, divider }] of this.context.changesAfter(lastMessage).entries()) {
      const id = `${lastMessage}/change-${String(index)}`
      const said = this.toldChanges.get(id)
      if (said === title) continue
      this.toldChanges.set(id, title)
      const icon = divider === 'model' && this.seat !== undefined ? this.context.iconOf?.(this.seat.agentId) : undefined
      const told: AgentNotice = {
        id, severity: 'info', title, description: '', ...divider === undefined ? {} : { divider }, ...icon === undefined ? {} : { icon },
      }
      this.push(said === undefined ? NOTICE_EVENT : NOTICE_CHANGE_EVENT, told, { ignorable: true })
    }
  }

  private tellOrigin(): void {
    this.isUntold = false
    const { origin } = this.context
    if (origin === undefined) return
    const { title, session } = origin
    const told: AgentNotice = { id: 'origin', severity: 'info', divider: 'origin', title, description: '', ...session === undefined ? {} : { opens: session } }
    this.push(NOTICE_EVENT, told, { ignorable: true })
  }

  private applyReply(row: Row, update: TextUpdate): boolean {
    const text = replyText(update)
    const known = this.settled.get(row.id)
    if (known !== undefined) return known === text
    const kind = update.sessionUpdate === 'agent_thought_chunk' ? 'reasoning' : 'text'
    let { attempt } = this
    if (attempt?.row !== row.id) {
      if (!this.enterTurn(row)) return false
      this.settleReply()
      this.closeToolSteps()
      attempt = this.startReply(row.id, kind)
      if (kind === 'text') this.replies.set(row.turn, row.id)
    }
    this.growReply(attempt, text)
    return true
  }

  /** A command that starts no turn is told as DSH tells its own: what was run, then what came of it. */
  private applyCommand(row: Row, { name, input, status, output }: CommandRun): boolean {
    const known = this.settled.get(row.id)
    if (known !== undefined && known !== RUNNING) return known === `${status} ${output ?? ''}`
    // The command starts no turn, so its answer is not folded away with the work of the one its line seemed to open.
    if (this.turn?.hasReply === false) this.endTurn(COMPLETED)
    const commandId = brandString<CommandId>(row.id)
    if (known === undefined) this.append('command/run', { commandId, name, source: { kind: 'user' }, ...input === '' ? {} : { args: input } })
    if (status === 'in_progress') {
      this.settled.set(row.id, RUNNING)
      return true
    }
    this.settled.set(row.id, `${status} ${output ?? ''}`)
    this.append('command/done', {
      commandId, kind: status === 'completed' ? 'success' : 'error', ...output === undefined ? {} : { text: output },
    })
    return true
  }

  private applyNotice(row: Row, notice: Omit<AgentNotice, 'id'>): boolean {
    const material = JSON.stringify(notice)
    const known = this.settled.get(row.id)
    if (known === material) return true
    this.settled.set(row.id, material)
    const told: AgentNotice = { id: row.id, ...notice }
    const isWithinReply = known === undefined || this.attempt?.notices.has(row.id) === true
    if (isWithinReply) this.attempt?.notices.set(row.id, told)
    this.push(known === undefined ? NOTICE_EVENT : NOTICE_CHANGE_EVENT, told, { ignorable: true })
    return true
  }

  /** The line stands between the turns of the one and those of the other. */
  private applyMove(row: Row, change: AgentChange): boolean {
    if (!this.settled.has(row.id)) this.endTurn(COMPLETED)
    if (this.isMoving) this.tellMoving(false)
    // What was changed before it left comes first.
    this.tellChanges()
    this.seat = change.to ?? this.seat
    return this.applyNotice(row, { severity: 'info', description: '', divider: 'move', ...this.context.moved(change) })
  }

  /** The model is only known once the turn is over, which may have been told before. */
  private noteAuthor(turn: TurnId, modelId: string | undefined): void {
    const number = this.turn?.id === turn ? this.turn.number : this.numbers.get(turn)
    const seat = number === undefined ? undefined : this.authors.get(number) ?? this.seat
    if (number !== undefined && seat !== undefined) this.authors.set(number, { ...seat, ...modelId === undefined ? {} : { modelId } })
  }

  private applyCompaction(row: Row, { status, tokensBefore, tokensAfter, summary, error }: Compaction): boolean {
    const { compaction } = this.context
    const say = (severity: AgentNotice['severity'], title: string, description = ''): boolean =>
      this.applyNotice(row, { severity, title, description, ...summary === undefined ? {} : { detail: summary } })
    switch (status) {
      case 'in_progress': return this.applyNotice(row, { severity: 'info', title: compaction.running, description: '', isOngoing: true })
      case 'completed': return say('info', compaction.done, compaction.sizes(tokensBefore, tokensAfter))
      case 'cancelled': return say('info', compaction.stopped)
      case 'failed': return say('error', compaction.failed, error)
    }
  }

  private applyTool(row: Row, update: ToolRow): boolean {
    if (update.detail.kind === 'plan' && update.outcome === 'denied') {
      // A proposal can be refused after the turn closed. Keep the decision outside the folded work.
      if (this.callSteps.has(update.toolCallId)) return false
      return this.applyNotice(row, { severity: 'warning', title: this.context.rejectedPlan, description: '', isPlan: true, detail: update.detail.markdown })
    }
    const changes = update.detail.kind === 'files' ? update.detail.changes : []
    return this.applyCall(row, update.toolCallId, translateTool(update, this.context.words), changes)
  }

  private applyCall(row: Row, id: string, call: TranslatedCall, changes: readonly FileChange[] = []): boolean {
    const material = JSON.stringify(call)
    const known = this.settled.get(row.id)
    if (known === material) return true
    if (known === undefined && !this.enterTurn(row)) return false
    const callId = brandString<ToolCallId>(id)
    let step = this.callSteps.get(id)
    const turn = this.turn
    // A result already told cannot be told again, and a turn already closed takes no more of its rows.
    if (turn === undefined || (step !== undefined && turn.toolSteps.get(step)?.has(id) !== true)) return false
    if (step === undefined) {
      this.settleReply()
      step = this.toolStep(turn)
      this.callSteps.set(id, step)
      turn.toolSteps.get(step)?.add(id)
    }
    this.settled.set(row.id, material)
    const position = { turn: turn.number, step }
    this.append('tool/call', { ...position, callId, name: call.name, arguments: JSON.stringify(call.args) })
    const { result } = call
    if (result === undefined) return true
    if (!result.isError && changes.length > 0) turn.changes.set(row.id, changes)
    this.time = row.endedAt ?? this.time
    this.append('tool/result', {
      ...position,
      message: {
        id: brandString<DshMessageId>(`${row.id}/result`), role: 'tool', toolCallId: callId, source: { kind: 'tool', callId },
        content: result.text === '' ? [] : [{ type: 'text', text: result.text }], ...result.isError ? { isError: true } : {},
      },
      meta: jsonOf(result.meta),
      ...result.error === undefined ? {} : { error: result.error },
    }, { surfaceOp: 'append' })
    turn.toolSteps.get(step)?.delete(id)
    return true
  }

  /**
   * Continue or open the turn a row belongs to.
   * @returns false when the row's turn was already closed.
   */
  private enterTurn(row: Row): boolean {
    const { turn } = this
    if (turn !== undefined && (turn.id === row.turn || !turn.hasReply)) {
      // A message can arrive under a turn id of its own before the agent opens the turn that answers it.
      turn.id = row.turn
      if (this.running?.id === row.turn) this.reportStart()
      return true
    }
    if (turn === undefined && this.closedTurn === row.turn) return false
    if (turn !== undefined) this.endTurn(COMPLETED)
    this.turns += 1
    const contentTime = row.item.kind === 'update' ? row.startedAt ?? row.endedAt : undefined
    const startedAt = this.startTime(row.turn) ?? contentTime
    this.turn = {
      id: row.turn, number: this.turns, startedAt, lastContentAt: undefined,
      steps: 0, unusedStep: undefined, toolSteps: new Map(), hasReply: false, changes: new Map(),
    }
    const { time } = this
    this.time = startedAt ?? time
    const data: NonNullable<TurnLocation['start']>['data'] = {
      turn: this.turns, timing: startedAt === undefined ? {} : { startedAt },
    }
    this.append('turn/start', data)
    this.time = time
    return true
  }

  /** A prompt may precede the daemon's turn id. Once a reply exists only its own id can supply the start. */
  private reportStart(): void {
    const { turn, running } = this
    if (turn === undefined || running == null || (turn.id !== running.id && turn.hasReply)) return
    turn.id = running.id
    if (running.startedAt === undefined || turn.startedAt === running.startedAt) return
    turn.startedAt = running.startedAt
    this.push(CLOCK_EVENT, { turn: turn.number, startedAt: running.startedAt }, { ignorable: true })
  }

  private startTime(id: TurnId): number | undefined {
    if (this.running?.id === id && this.running.startedAt !== undefined) return this.running.startedAt
    return this.context.taskStartedAt
  }

  private endTurn(reason: TurnEndReason, boundary?: Row): void {
    const { turn } = this
    if (turn === undefined) return
    this.settleReply()
    if (turn.unusedStep !== undefined) this.append('step/end', { turn: turn.number, step: turn.unusedStep })
    for (const step of turn.toolSteps.keys()) this.append('step/end', { turn: turn.number, step })
    this.tellFileChanges(turn)
    const startedAt = boundary?.startedAt ?? turn.startedAt
    const endedAt = boundary?.endedAt ?? turn.lastContentAt
    const timing = {
      ...startedAt === undefined ? {} : { startedAt },
      ...endedAt === undefined ? {} : { endedAt },
    }
    const data: NonNullable<TurnLocation['end']>['data'] = { turn: turn.number, reason: turn.failure ?? reason, timing }
    this.append('turn/end', data)
    this.numbers.set(turn.id, turn.number)
    this.noteAuthor(turn.id, undefined)
    this.closedTurn = turn.id
    this.turn = undefined
  }

  private tellFileChanges({ number, changes }: OpenTurn): void {
    const made = [...changes.values()].flat()
    if (made.length === 0) return
    const { seq } = this.push('workspace/changes', { turn: number })
    this.context.changed?.(seq, number, made)
  }

  private openStep(): number {
    const { turn } = this
    if (turn === undefined) throw /* plain-error: Every caller opens the turn first. */ new Error('A step needs an open turn')
    const { unusedStep } = turn
    if (unusedStep !== undefined) {
      turn.unusedStep = undefined
      return unusedStep
    }
    turn.steps += 1
    this.append('step/start', { turn: turn.number, step: turn.steps })
    return turn.steps
  }

  /** The step the tools running now share, which stays open while the reply goes on in later steps. */
  private toolStep(turn: OpenTurn): number {
    turn.hasReply = true
    const last = [...turn.toolSteps.keys()].at(-1)
    if (last !== undefined && last === turn.steps) return last
    const step = this.openStep()
    turn.toolSteps.set(step, new Set())
    return step
  }

  private closeToolSteps(): void {
    const { turn } = this
    if (turn === undefined) return
    for (const [step, running] of turn.toolSteps) {
      if (running.size > 0) continue
      this.append('step/end', { turn: turn.number, step })
      turn.toolSteps.delete(step)
    }
  }

  private startReply(row: ItemId, kind: ReplyAttempt['kind']): ReplyAttempt {
    const step = this.openStep()
    const { turn } = this
    if (turn === undefined) throw /* plain-error: Every caller opens the turn first. */ new Error('A reply needs an open turn')
    turn.hasReply = true
    const attempt: ReplyAttempt = {
      row, step, kind, attemptId: brandString<LlmAttemptId>(`${row}/reply`), startedAfterSeq: this.nextSeq - 1, text: '', chunks: 0,
      notices: new Map(),
    }
    this.attempt = attempt
    this.revise(revision => ({
      type: 'start', attemptId: attempt.attemptId, revision, startedAfterSeq: SessionSeq(attempt.startedAfterSeq), turn: turn.number, step,
    }))
    return attempt
  }

  private growReply(attempt: ReplyAttempt, text: string): void {
    if (text === attempt.text) return
    const isContinuation = text.startsWith(attempt.text)
    const added = text.slice(attempt.text.length)
    attempt.text = text
    const delta = attempt.kind === 'text' ? { type: 'text-delta', index: 0, text: added } : { type: 'reasoning-delta', index: 0, text: added }
    this.revise(revision => ({
      type: 'chunk', attemptId: attempt.attemptId, revision, index: attempt.chunks, time: this.time,
      chunk: isContinuation ? delta : this.wholeText(attempt),
    }))
    attempt.chunks += 1
  }

  /** The chunk that sets a reply's whole text at once. */
  private wholeText({ kind, text }: ReplyAttempt) {
    return { type: 'block-end', index: 0, block: { type: kind, text } }
  }

  /** Tell the reply being written as a finished message and close its step. */
  private settleReply(): void {
    const { attempt, turn } = this
    if (attempt === undefined || turn === undefined) return
    const { step, attemptId, kind, text } = attempt
    const position = { turn: turn.number, step }
    const { seq } = this.append('assistant/message', {
      ...position, stream: [],
      message: {
        id: brandString<DshMessageId>(attempt.row), role: 'assistant', content: [{ type: kind, text }],
        source: { kind: 'model', ...this.context.model },
      },
    }, { surfaceOp: 'append' })
    this.revise(revision => ({
      type: 'end', attemptId, revision, index: attempt.chunks, outcome: { kind: 'committed', eventType: 'assistant/message', seq },
    }))
    this.append('step/end', position)
    // A reply takes its place once it is finished, which would put it below what was told while it was written.
    for (const notice of attempt.notices.values()) this.push(NOTICE_CHANGE_EVENT, { ...notice, isPlacedHere: true }, { ignorable: true })
    this.settled.set(attempt.row, text)
    this.attempt = undefined
  }

  private revise(frame: (revision: number) => SessionAssistantStreamFrame): void {
    this.revision += 1
    this.frames.push({ type: 'assistant-stream', frame: frame(this.revision) })
  }

  private append<T extends SessionEventType>(type: T, data: SessionEventMap[T], placement?: SurfacePlacement): { readonly seq: number } {
    return this.push(type, data, placement)
  }

  private push(type: string, data: object, marks?: SurfacePlacement | { readonly ignorable: true }): { readonly seq: number } {
    const seq = SessionSeq(this.nextSeq)
    this.nextSeq += 1
    this.frames.push({ type: 'event', event: { type, seq, time: this.time, data: jsonOf(data), ...marks } })
    return { seq }
  }
}

/**
 * Tell who a conversation was with before some of its rows.
 * @param rows - the rows, in any order.
 * @param after - who it was with after them.
 * @returns who it was with before the first of them.
 */
export function seatBefore(rows: readonly Row[], after: Seat | undefined): Seat | undefined {
  const changes = rows.toSorted((left, right) => left.order - right.order).flatMap(({ item }) => (
    item.kind === 'update' && item.update.sessionUpdate === 'agent_change' ? [item.update] : []
  ))
  return changes.length === 0 ? after : changes[0]?.from
}

/**
 * Translate whole turns that come before a window.
 * @param context - facts the rows do not carry.
 * @param rows - the turns, none of them still running.
 * @param window - where the window after them begins.
 * @returns their events, which end right before the window, and where they begin themselves.
 */
export function earlierTurns(
  context: TranscriptContext, rows: readonly Row[], window: TranscriptStart, isStart: boolean,
): { readonly events: readonly SessionWireEvent[]; readonly start: TranscriptStart } & Pick<RowTranscript, 'usages' | 'authors'> {
  const page = { rows, state: { turn: null } }
  // A log is numbered forwards, so how far back these turns reach is known only once they were translated.
  const measured = new RowTranscript({ ...context, changed: () => { /* The numbers are not theirs yet. */ } }, { seq: 0, turn: 0 }, isStart)
  const { length } = measured.open(page).events
  const start = { seq: window.seq - length, turn: window.turn - measured.nextTurn }
  const transcript = new RowTranscript(context, start, isStart)
  return { events: transcript.open(page).events, start, usages: transcript.usages, authors: transcript.authors }
}
