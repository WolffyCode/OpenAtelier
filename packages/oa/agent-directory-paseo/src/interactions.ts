/** An agent's open requests as the directory shows them, and the answers, stops and other changes this provider sends. */
import type { Delivery, InstanceId, ProviderMutation, NativeRef } from '@openatelier/agent-contracts/host'
import type {
  Answer, DecisionOption, Detail, FileChange, MessageId, OperationId, Pending, Question, RefusalOnly, RequestId, Responded,
  Unshown,
} from '@openatelier/agent-contracts/public'
import type { Runtime } from '@openatelier/paseo-runtime'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { brandString } from '@deepseek-ai/dsh-brand'
import { fieldsOf, textOf } from '@openatelier/agent-directory/parsing'
import type { AgentPermissionResponse } from '@getpaseo/protocol/agent-types'
import type { LastingApproval, PaseoAgent, PermissionRequest, QuestionAnswer, SearchScope } from './agent.ts'
import type { AgentSnapshot, PaseoClient as Client, TimelineEntry } from './client.ts'
import { delivered, ProviderFailure } from './failure.ts'
import { changesIn } from './file-changes.ts'
import { withBlanksShown, withHiddenShown } from './hidden-characters.ts'
import { type Guard, valueOf, withLease } from './leases.ts'
import type { CallNotes } from './call-notes.ts'
import { modeEntries } from './modes.ts'
import type { PaseoOptions } from './options.ts'
import { chooseMode, chosenIn, chosenModeId, enterMode } from './planning.ts'
import { foreignAgent, stoppedTurn } from './sessions.ts'

type ToolDetail = Extract<TimelineEntry['item'], { type: 'tool_call' }>['detail']
type QuestionReply = Extract<Answer, { kind: 'question' }>['answers'][number]

/** Sent back to the agent when the user closes a question. */
export const questionDismissal = 'The user chose not to answer this question.'

/** A tool call as a row or a request names it. */
interface NamedCall {
  readonly name: string
  readonly mcp?: { readonly server: string; readonly tool: string } | undefined
}

/** @param call The tool's name and, for an MCP tool, its server.
 * @param input Its whole input.
 * @returns The call as it is, for a tool without a view of its own.
 */
function plainCall(call: NamedCall, input: unknown): Detail {
  const text = input === undefined ? '' : JSON.stringify(input, null, 2)
  return call.mcp
    ? { kind: 'call', tool: call.mcp.tool, server: call.mcp.server, input: text }
    : { kind: 'call', tool: call.name, input: text }
}

/** What a tool detail alone leaves open. */
export interface DetailContext {
  /** Where a command runs, as the agent itself says it. */
  readonly directory?: string | undefined
  readonly scope?: SearchScope | undefined
}

/** What a call does, with everything the daemon reports about it.
 * @param call The tool's name and, for an MCP tool, its server.
 * @param detail Daemon tool detail.
 * @param known What the detail does not settle: where a search looks, and where a command runs.
 * @returns The user-visible detail.
 */
export function toolDetail(call: NamedCall, detail: ToolDetail, known: DetailContext): Detail {
  switch (detail.type) {
    case 'shell':
      return { kind: 'exec', command: detail.command, ...(known.directory === undefined ? {} : { cwd: known.directory }) }
    case 'write':
      return { kind: 'files', changes: [{ path: detail.filePath, before: null, after: detail.content ?? '' }] }
    case 'edit': {
      const { filePath: path, oldString, newString, unifiedDiff } = detail
      const hasTexts = oldString !== undefined && newString !== undefined
      return { kind: 'files', changes: hasTexts ? [{ path, before: oldString, after: newString }] : filesIn(path, unifiedDiff ?? '') }
    }
    case 'plan':
      return { kind: 'plan', markdown: detail.text }
    case 'read':
      return {
        kind: 'read', path: detail.filePath,
        ...(detail.offset === undefined ? {} : { fromLine: detail.offset }),
        ...(detail.limit === undefined ? {} : { lineCount: detail.limit }),
      }
    case 'search':
      return { kind: 'search', where: searchPlaces[detail.toolName ?? 'search'], query: detail.query, ...known.scope }
    case 'fetch':
      return { kind: 'fetch', url: detail.url, ...(detail.prompt === undefined ? {} : { prompt: detail.prompt }) }
    case 'plain_text':
      return { kind: 'other', description: detail.text ?? detail.label ?? '' }
    case 'sub_agent':
      return { kind: 'task', agentName: detail.subAgentType ?? '', description: detail.description ?? '' }
    case 'worktree_setup':
      return { kind: 'other', description: `Set up ${detail.worktreePath}` }
    case 'unknown':
      return plainCall(call, detail.input)
  }
}

/** @param path The file the daemon names.
 * @param diff The diff it gives.
 * @returns A change for each file, or the whole diff under that one name when the files cannot be told apart.
 */
function filesIn(path: string, diff: string): FileChange[] {
  return changesIn(path, diff) ?? [{ path, diff }]
}

const searchPlaces = { search: 'contents', grep: 'contents', glob: 'files', web_search: 'web' } as const

/** @param detail Daemon tool detail.
 * @returns What the daemon left out that the user would decide on, or undefined when the detail has it all.
 */
export function missingIn(detail: ToolDetail): Unshown | undefined {
  switch (detail.type) {
    case 'shell':
      return textOf(detail.command) === undefined ? { kind: 'command' } : undefined
    case 'write':
      return detail.content === undefined ? { kind: 'content' } : undefined
    case 'edit': {
      if (detail.oldString !== undefined && detail.newString !== undefined) {
        return undefined
      }
      if (detail.unifiedDiff === undefined) {
        return { kind: 'changes' }
      }
      return changesIn(detail.filePath, detail.unifiedDiff) ? undefined : { kind: 'files' }
    }
    case 'plain_text':
      return detail.text === undefined ? { kind: 'description' } : undefined
    case 'sub_agent':
      return detail.description === undefined ? { kind: 'description' } : undefined
    case 'unknown':
      return isRecord(detail.input) ? undefined : { kind: 'input' }
    default:
      return undefined
  }
}

/** @param value Untrusted request input.
 * @returns Whether it is a plain object.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** What the user is asked, what of it cannot be shown, and why it can only be refused, if so. */
interface Material {
  readonly detail: Detail
  readonly unshown: readonly Unshown[]
  readonly refusalOnly?: RefusalOnly
  readonly actualCommand?: string
}

/** @param detail What the user is asked.
 * @returns It with the blanks in commands, paths and addresses that only look like spaces written out.
 */
function withDetailBlanksShown(detail: Detail): Detail {
  switch (detail.kind) {
    case 'exec':
      return {
        ...detail, command: withBlanksShown(detail.command), ...(detail.cwd === undefined ? {} : { cwd: withBlanksShown(detail.cwd) }),
      }
    case 'read':
      return { ...detail, path: withBlanksShown(detail.path) }
    case 'search':
      return { ...detail, ...(detail.path === undefined ? {} : { path: withBlanksShown(detail.path) }) }
    case 'fetch':
      return { ...detail, url: withBlanksShown(detail.url) }
    case 'files':
      return { ...detail, changes: detail.changes.map(change => ({
        ...change, path: withBlanksShown(change.path),
        ...(change.movedTo === undefined ? {} : { movedTo: withBlanksShown(change.movedTo) }),
      })) }
    default:
      return detail
  }
}

/** @param agent The agent asking.
 * @param request Daemon request.
 * @param modes The agent's modes now.
 * @returns What the user is asked.
 */
function materialOf(agent: PaseoAgent, request: PermissionRequest, modes: Modes): Material {
  const { kind, input } = request
  if (kind === 'plan') {
    const plan = textOf(request.metadata?.planText) ?? textOf(fieldsOf(input).plan)
    return {
      detail: { kind: 'plan', markdown: plan ?? '' }, unshown: plan === undefined ? [{ kind: 'plan' }] : [],
      // The request is shown again once the modes are known.
      ...(modes.length === 0 ? { refusalOnly: 'modes-unknown' } : {}),
    }
  }
  if (kind === 'question') {
    return { detail: plainCall(request, input), unshown: [], refusalOnly: 'questions-unreadable' }
  }
  const plainDetails: ToolDetail = { type: 'unknown', input, output: null }
  if (kind !== 'tool') {
    const missing = missingIn(plainDetails)
    return { detail: plainCall(request, input), unshown: [{ kind: 'request', name: kind }, ...(missing ? [missing] : [])] }
  }
  const reported = request.detail ?? plainDetails
  const command = reported.type === 'shell' ? agent.commandIn(request) : undefined
  const isOtherCommand = command !== undefined && reported.type === 'shell'
    && ![command.text, command.rewritten].some(text => text?.trim() === reported.command.trim())
  const toolDetails = command === undefined || isOtherCommand ? reported : { ...reported, command: command.text }
  const known = { directory: agent.commandDirectoryIn(request), scope: agent.searchScopeIn(request) }
  const ownDetail = agent.detailIn?.(request)
  const missing = ownDetail ? undefined : missingIn(toolDetails)
  return {
    detail: ownDetail ?? toolDetail(request, toolDetails, known),
    unshown: [...agent.unshownIn(request), ...(missing ? [missing] : [])],
    ...(isOtherCommand ? { refusalOnly: 'command-differs', actualCommand: command.text } : {}),
  }
}

/** Option ids are made for one request, so an id from another request never matches.
 * @param agent The agent asking.
 * @param request Daemon request.
 * @param modes The agent's modes now.
 * @returns The pending request as the directory shows it.
 */
export function pendingOf(agent: PaseoAgent, request: PermissionRequest, modes: Modes): Pending {
  const requestId = brandString<RequestId>(request.id)
  const toolUseId = agent.callIn(request)
  const questions = request.kind === 'question' ? agent.questionsIn(request) : undefined
  if (questions) {
    return { kind: 'question', requestId, ...(toolUseId === undefined ? {} : { toolCallId: toolUseId }), questions }
  }
  const { refusalOnly, ...material } = materialOf(agent, request, modes)
  // The daemon words what it says with a plan itself, whichever agent made it.
  const asked = { ...material, reason: request.kind === 'plan' ? undefined : textOf(request.description) }
  const { detail, unshown: named, reason, actualCommand } = withHiddenShown({
    ...asked, detail: withDetailBlanksShown(asked.detail),
    ...(asked.actualCommand === undefined ? {} : { actualCommand: withBlanksShown(asked.actualCommand) }),
  })
  const asWritten = [asked.detail, asked.unshown, asked.reason, asked.actualCommand]
  const hasHidden = !isDeepStrictEqual([detail, named, reason, actualCommand], asWritten)
  const unshown: readonly Unshown[] = hasHidden ? [{ kind: 'characters' }, ...named] : named
  const widening = agent.wideningIn(request)
  const needsWarning = unshown.length > 0 || Object.keys(widening).length > 0
  const approvals = refusalOnly === undefined ? approvalsOf(agent, request, modes) : []
  const isOnlyInputUnshown = Object.keys(widening).length === 0 && unshown.every(part => part.kind === 'input')
  // A rule or a mode would let through later calls that are not looked at, on the word of one that is not ordinary. The ways to
  // approve a plan all approve that one, and leaving any out would take the Session out of the mode the user works in.
  const isOffered = ({ option, holdsForAnyInput }: Approval, index: number) => (
    !needsWarning || index === 0 || (option.kind === 'allow_once' && request.kind === 'plan') || (isOnlyInputUnshown && holdsForAnyInput === true)
  )
  const offered = approvals.filter(isOffered)
  // An agent may keep its shell's directory across commands, so the Session's own directory does not answer it.
  const isPlaceUnknown = detail.kind === 'exec' && detail.cwd === undefined
  return {
    kind: 'permission', requestId, toolCallId: toolUseId ?? request.id, detail,
    ...(unshown.length === 0 ? {} : { unshown }),
    ...(refusalOnly === undefined ? {} : { refusalOnly }),
    ...(actualCommand === undefined ? {} : { actualCommand }),
    ...(isPlaceUnknown ? { directoryUnknown: true } : {}),
    ...(reason === undefined ? {} : { reason }),
    ...widening,
    options: [
      ...offered.map(({ option }) => option),
      { optionId: `${request.id}:reject`, name: 'Reject', kind: 'reject_once' },
    ],
  }
}

/** The modes of an agent, some of which act without asking. */
type Modes = AgentSnapshot['availableModes']

/** A way to approve a request, and what the daemon is answered with for it. */
interface Approval {
  readonly option: Exclude<DecisionOption, { kind: 'reject_once' }>
  readonly answer?: LastingApproval['answer']
  readonly holdsForAnyInput?: LastingApproval['holdsForAnyInput']
}

/** @param agent The agent asking.
 * @param request Daemon request.
 * @param modes The agent's modes now.
 * @returns The ways to approve it, the narrowest first. A plan is only approved together with the mode it is carried out in.
 */
function approvalsOf(agent: PaseoAgent, request: PermissionRequest, modes: Modes): Approval[] {
  const { id } = request
  const offered = modeEntries(agent, modes).map(mode => mode.id)
  const wanted = request.kind === 'plan' ? agent.modes.map(mode => mode.id) : agent.modesAfter(request)
  const inMode = wanted.filter(modeId => offered.includes(modeId)).map((modeId): Approval => (
    { option: { optionId: `${id}:mode:${modeId}`, name: `Allow and continue in ${modeId}`, kind: 'allow_once', modeId } }
  ))
  if (request.kind === 'plan') {
    return inMode
  }
  const lasting = agent.lastingIn(request).map(({ answer, holdsForAnyInput, ...approval }): Approval => ({
    option: { optionId: `${id}:always:${approval.scope}`, name: 'Allow from now on', kind: 'allow_always', ...approval }, answer,
    ...(holdsForAnyInput === undefined ? {} : { holdsForAnyInput }),
  }))
  return [{ option: { optionId: `${id}:allow`, name: 'Allow once', kind: 'allow_once' } }, ...inMode, ...lasting]
}

/** @param question Question asked.
 * @param reply The user's answer to it, if any.
 * @returns The labels chosen, then the user's own text.
 */
function answerValues(question: Question, reply: QuestionReply | undefined): string[] {
  const choiceIds = reply?.choiceIds ?? []
  const labels = choiceIds.map(id => question.choices.find(choice => choice.id === id)?.label)
  const text = reply?.text?.trim() ?? ''
  const hasText = text !== ''
  const isForeignChoice = labels.some(label => label === undefined) || new Set(choiceIds).size !== choiceIds.length
  const isTooMany = !question.multiple && labels.length + (hasText ? 1 : 0) > 1
  if (isForeignChoice || isTooMany || (hasText && !question.allowText)) {
    throw new ProviderFailure('invalid', 'The answer does not fit the question')
  }
  const values = [...labels.filter(label => label !== undefined), ...(hasText ? [text] : [])]
  if (question.required && values.length === 0) {
    throw new ProviderFailure('invalid', 'A question has no answer')
  }
  return values
}

/** @param questions Questions asked.
 * @param replies Answers keyed by question id.
 * @returns Every question with its answer, in the order asked.
 */
function questionAnswers(questions: readonly Question[], replies: readonly QuestionReply[]): QuestionAnswer[] {
  const byQuestion = new Map<string, QuestionReply>()
  for (const reply of replies) {
    if (!questions.some(question => question.id === reply.questionId) || byQuestion.has(reply.questionId)) {
      throw new ProviderFailure('invalid', 'An answer belongs to no question, or to one already answered')
    }
    byQuestion.set(reply.questionId, reply)
  }
  return questions.map(question => ({ question, values: answerValues(question, byQuestion.get(question.id)) }))
}

/**
 * What the agent is told of a refusal the user wrote words to, before them. The daemon hands the agent the message as the
 * result of the call it refused, so the bare words read as the tool's own output (an agent took them for an injection);
 * the terminal of Claude Code says the user refused and then quotes them.
 */
export const refusalNoteIntro = 'The user rejected this. To tell you how to proceed, the user said:'

/** What one answer sends. */
interface Response {
  readonly response: AgentPermissionResponse
  /** The mode the user approved going on in. */
  readonly modeId?: string
}

/** Nothing is sent that the option chosen does not show: a rule is the one shown, and no other input or permission changes.
 * @param agent The agent asking.
 * @param request Daemon request.
 * @param modes The agent's modes now.
 * @param answer The user's answer.
 * @returns The daemon response.
 */
export function nativeResponse(agent: PaseoAgent, request: PermissionRequest, modes: Modes, answer: Answer): Response {
  const pending = pendingOf(agent, request, modes)
  if (pending.kind === 'question') {
    if (answer.kind === 'dismiss') {
      return { response: { behavior: 'deny', message: questionDismissal } }
    }
    if (answer.kind !== 'question') {
      throw new ProviderFailure('invalid', 'The request is a question')
    }
    return { response: { behavior: 'allow', updatedInput: agent.answerInput(questionAnswers(pending.questions, answer.answers)) } }
  }
  const option = answer.kind === 'permission' ? pending.options.find(candidate => candidate.optionId === answer.optionId) : undefined
  if (!option || answer.kind !== 'permission') {
    throw new ProviderFailure('invalid', 'The answer is not one of the request options')
  }
  if (option.kind === 'reject_once') {
    const note = textOf(answer.note)
    return { response: { behavior: 'deny', ...(note === undefined ? {} : { message: `${refusalNoteIntro}\n${note.trim()}` }) } }
  }
  const approval = approvalsOf(agent, request, modes).find(candidate => candidate.option.optionId === option.optionId)
  return {
    response: { behavior: 'allow', ...approval?.answer },
    ...(option.kind === 'allow_once' && option.modeId !== undefined ? { modeId: option.modeId } : {}),
  }
}

/** @param client Connected daemon.
 * @param agentId Agent to change.
 * @param change What to change.
 * @returns The daemon's call for it, already sent.
 */
function applied(client: Client, agentId: string, change: ProviderMutation): Promise<unknown> {
  switch (change.kind) {
    case 'rename':
      return client.updateAgent(agentId, { name: change.title })
    case 'archive':
      return client.archiveAgent(agentId)
    case 'unarchive':
      return client.unarchiveAgent(agentId)
    case 'mark-read':
      return client.clearAgentAttention(agentId)
  }
}

/** What came of an answer: a note that still has to go out, and a mode that was not set. */
type Answered = { readonly note?: string } & Pick<Responded, 'modeNotSet'>

/** What an answer touches besides the request. */
export interface InteractionParts {
  /** Milliseconds to wait for the daemon to confirm an answer. */
  readonly answerTimeoutMs: number
  /** What is remembered of answered calls. */
  readonly notes: CallNotes
  /** Told when an approval changed the mode, which waits for changes made before. */
  readonly options: Pick<PaseoOptions, 'announce' | 'line' | 'handed'>
  /** Host warning for a stop or a note that could not be kept. */
  readonly report: (error: unknown) => void
  /** Sends a message as the user does, for a note the agent is not told otherwise (`dropsPlanNote`). */
  readonly send: (native: NativeRef, input: Delivery, messageId: MessageId, signal: AbortSignal) => Promise<unknown>
}

/** What the agent is sent of a plan the user refused, before the user's own words. */
export const planNoteIntro = 'I did not approve the plan. What to change:'

/** Answers, stops and other changes for one installation's agents. */
export class PaseoInteractions {
  /** @param runtime Shared private daemon.
   * @param instance Installation that owns the agents.
   * @param agent The agent served.
   * @param parts What an answer touches besides the request.
   */
  constructor(
    private readonly runtime: Runtime<Client>,
    private readonly instance: InstanceId,
    private readonly agent: PaseoAgent,
    private readonly parts: InteractionParts,
  ) {}

  /** Answers are handled one after another, and after a change of the mode made before (`AgentLine`). The first of two to
   * one request waits for the daemon's confirmation, and the later one then finds the request answered and is refused as
   * stale.
   * @param native Agent asking.
   * @param requestId Its request.
   * @param answer The user's answer.
   * @param signal Caller cancellation before the answer is sent.
   */
  async respond(native: NativeRef, requestId: RequestId, answer: Answer, signal: AbortSignal): Promise<Responded> {
    const foreign = foreignAgent(native, this.agent, this.instance)
    if (foreign) {
      throw foreign
    }
    const { note, ...answered } = await this.parts.options.line.run(native.id, () => (
      withLease(this.runtime, signal, guard => this.answer(guard, native, requestId, answer), ({ outcome }) => valueOf(outcome))
    ))
    return note === undefined ? answered : this.forward(native, note, signal)
  }

  /** Sent once, after the refusal is confirmed. A later answer to the same request is stale and sends nothing.
   * It joins the turn that is running, as the user's words reach the agent with the refusal in its own terminal, so it
   * comes before every waiting message.
   * @param native Agent that proposed the plan.
   * @param note What the user wants changed.
   * @param signal Caller cancellation before the message is sent.
   * @returns Why the note did not go out, for the user to send it themselves.
   */
  private async forward(native: NativeRef, note: string, signal: AbortSignal): Promise<Responded> {
    const id = randomUUID()
    const input: Delivery = {
      operationId: brandString<OperationId>(id), prompt: [{ type: 'text', text: `${planNoteIntro}\n\n${note}` }], whenBusy: 'steer',
    }
    try {
      await this.parts.send(native, input, brandString<MessageId>(id), signal)
      return {}
    } catch (error) {
      // The refusal stands. The message shows in the conversation when it arrived; it is never sent twice.
      this.parts.report(error)
      return { noteFailed: error instanceof ProviderFailure ? error.code : 'unknown-result' }
    }
  }

  /** Success only means the daemon took the request. The turn ends when the timeline or the Session view says so.
   * @param native Agent to stop.
   * @param signal Caller cancellation before the request is sent.
   */
  cancel(native: NativeRef, signal: AbortSignal): Promise<void> {
    const foreign = foreignAgent(native, this.agent, this.instance)
    if (foreign) {
      return Promise.reject(foreign)
    }
    return withLease(this.runtime, signal, async (guard) => {
      const found = (await guard.run(client => client.fetchAgent(native.id))).take()
      if (!found) {
        throw new ProviderFailure('not-found', 'The daemon has no such agent')
      }
      // Refused before it goes out, or sent; once sent, whatever happened meanwhile, the daemon may have taken it.
      const stopping = guard.write(client => client.cancelAgent(native.id))
      try {
        await stopping
      } catch (error) {
        throw delivered(error)
      }
      const turnId = found.agent.activeTurn?.turnId
      if (turnId === undefined) {
        return
      }
      try {
        const marking = guard.write(client => client.setAgentMetadata(native.id, stoppedTurn(found.agent.metadata, turnId)))
        await marking
      } catch (error) {
        // The turn is stopped all the same. Only a later reader would take it for a finished one.
        this.parts.report(error)
      }
    }, ({ outcome }) => { valueOf(outcome) })
  }

  /** Renames, archives, restores or marks a Session as read. The Session view shows the change once the daemon has it.
   * @param native Agent to change.
   * @param change What to change.
   * @param signal Caller cancellation before the request is sent.
   */
  async mutate(native: NativeRef, change: ProviderMutation, signal: AbortSignal): Promise<void> {
    const foreign = foreignAgent(native, this.agent, this.instance)
    if (foreign) {
      throw foreign
    }
    await withLease(this.runtime, signal, async (guard) => {
      const changing = guard.write(client => applied(client, native.id, change))
      try {
        await changing
      } catch (error) {
        throw delivered(error)
      }
    }, ({ outcome }) => { valueOf(outcome) })
  }

  /** Stops an agent that would go on with more than the user allowed.
   * @param guard The answering request.
   * @param agentId Agent to stop.
   * @returns Whether the daemon took it.
   */
  private async halt(guard: Guard<Client>, agentId: string): Promise<boolean> {
    try {
      const stopping = guard.write(client => client.cancelAgent(agentId))
      await stopping
      return true
    } catch (error) {
      this.parts.report(error)
      return false
    }
  }

  /** @param guard The answering request.
   * @param native Agent asking.
   * @param requestId Its request.
   * @param answer The user's answer.
   */
  /** @returns The note of a refused plan, when the agent is not told it with the refusal, and a mode that was not set. */
  private async answer(guard: Guard<Client>, native: NativeRef, requestId: RequestId, answer: Answer): Promise<Answered> {
    const found = (await guard.run(client => client.fetchAgent(native.id))).take()
    if (!found) {
      throw new ProviderFailure('not-found', 'The daemon has no such agent')
    }
    const request = found.agent.pendingPermissions.find(candidate => candidate.id === requestId)
    if (!request) {
      throw new ProviderFailure('stale', 'The request is no longer waiting for an answer')
    }
    const { response, modeId } = nativeResponse(this.agent, request, found.agent.availableModes, answer)
    const isPlan = request.kind === 'plan'
    const isModeFirst = isPlan && this.agent.plansKeepMode === true
    if (isPlan && modeId !== undefined) {
      await this.beforePlan(guard, native.id, modeId, isModeFirst)
    }
    const notedCall = this.parts.notes.add(native.id, request, response.behavior === 'deny')
    // Refused before it goes out, or sent; once sent, only the daemon knows whether it landed.
    const answering = guard.write(client => client.respondToPermissionAndWait(native.id, requestId, response, this.parts.answerTimeoutMs))
    try {
      await answering
    } catch (error) {
      // The answer may have landed. It is never sent again on its own; the user decides after checking the request.
      throw new ProviderFailure('unknown-result', 'The daemon did not confirm the answer', { cause: error })
    }
    const isModeDue = isPlan && !isModeFirst && modeId !== undefined
    const modeNotSet = isModeDue ? await this.carryOutIn(guard, native.id, modeId) : undefined
    if (notedCall !== undefined) {
      await this.keepNote(guard, found.agent, notedCall)
    }
    if (modeNotSet !== undefined) {
      return { modeNotSet }
    }
    if (!isPlan && modeId !== undefined) {
      await this.continueIn(guard, found.agent, modeId)
    }
    const note = answer.kind === 'permission' ? textOf(answer.note)?.trim() : undefined
    const isDropped = this.agent.dropsPlanNote === true && isPlan && response.behavior === 'deny'
    return isDropped && note !== undefined ? { note } : {}
  }

  /** @param guard The answering request.
   * @param agent Agent answered.
   * @param callId Call with a note.
   */
  private async keepNote(guard: Guard<Client>, agent: AgentSnapshot, callId: string): Promise<void> {
    try {
      const { metadata } = agent
      const keeping = guard.write(client => this.parts.notes.keep(client, agent.id, metadata, callId))
      await keeping
    } catch (error) {
      // The answer stands all the same. Only after a restart would the call read as one that failed, or say no place.
      this.parts.report(error)
    }
  }

  /** What has to hold before a plan is approved, while nothing runs yet.
   * @param guard The answering request.
   * @param agentId Agent with a plan to approve.
   * @param modeId Mode the plan is carried out in.
   * @param isModeFirst Whether the daemon goes on in the mode the agent is in then. Otherwise it picks one itself, and the
   * mode is only kept here: whatever fails later, a plan after this one goes back to it.
   * @throws When it did not succeed. The plan still waits then.
   */
  private async beforePlan(guard: Guard<Client>, agentId: string, modeId: string, isModeFirst: boolean): Promise<void> {
    this.parts.options.handed.forget(agentId)
    try {
      const preparing = guard.write(client => (
        isModeFirst ? enterMode(client, this.agent, agentId, modeId) : client.setAgentMetadata(agentId, chosenIn(this.agent, modeId))
      ))
      await preparing
    } catch (error) {
      throw new ProviderFailure('offline', 'The mode of the plan was not set, so it was not approved', { cause: error })
    }
    this.parts.options.announce(agentId)
  }

  /** The daemon picks the mode itself as it approves the plan, one that allows edits, so the one the user chose is set at
   * once, before anything else is asked of the daemon.
   * @param guard The answering request.
   * @param agentId Agent whose plan was approved.
   * @param modeId Mode the user chose, kept already (`beforePlan`).
   * @returns What became of the agent when the mode was not set, not the second time either.
   */
  private async carryOutIn(guard: Guard<Client>, agentId: string, modeId: string): Promise<Responded['modeNotSet']> {
    const set = async () => {
      const setting = guard.write(client => client.setAgentMode(agentId, modeId))
      await setting
    }
    try {
      await set().catch(set)
      return undefined
    } catch (error) {
      this.parts.report(error)
      const isStopped = await this.halt(guard, agentId)
      const current = await this.modeOf(guard, agentId)
      return { ...(current === undefined ? {} : { modeId: current }), isStopped }
    } finally {
      this.parts.options.announce(agentId)
    }
  }

  /** @param guard The answering request.
   * @param agentId Agent asked about.
   * @returns Its mode now, or undefined when the daemon does not say.
   */
  private async modeOf(guard: Guard<Client>, agentId: string): Promise<string | undefined> {
    try {
      const found = (await guard.run(client => client.fetchAgent(agentId))).take()
      return found ? chosenModeId(this.agent, found.agent) ?? undefined : undefined
    } catch (error) {
      this.parts.report(error)
      return undefined
    }
  }

  /** @param guard The answering request.
   * @param agent Agent whose request was approved, as read before. One that plans goes on planning.
   * @param modeId Mode the user chose for afterwards.
   */
  private async continueIn(guard: Guard<Client>, agent: AgentSnapshot, modeId: string): Promise<void> {
    try {
      const setting = guard.write(client => chooseMode(client, this.agent, agent, modeId))
      await setting
      this.parts.options.announce(agent.id)
    } catch (error) {
      throw new ProviderFailure('unknown-result', 'The request was approved, but its mode was not set', { cause: error })
    }
  }
}
