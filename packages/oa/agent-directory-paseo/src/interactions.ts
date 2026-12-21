/** An agent's open requests as the directory shows them, and the answers, stops and other changes this provider sends. */
import type { InstanceId, Mutation, NativeRef } from '@openatelier/agent-contracts/host'
import type { Answer, DecisionOption, Detail, Pending, Question, RequestId } from '@openatelier/agent-contracts/public'
import type { Runtime } from '@openatelier/paseo-runtime'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentPermissionResponse } from '@getpaseo/protocol/agent-types'
import type { PaseoAgent, PermissionRequest, QuestionAnswer, SearchScope } from './agent.ts'
import type { PaseoClient as Client, TimelineEntry } from './client.ts'
import { delivered, ProviderFailure } from './failure.ts'
import { type Guard, valueOf, withLease } from './leases.ts'
import { callOf, type CallNotes } from './call-notes.ts'
import { foreignAgent, stoppedTurn } from './sessions.ts'

type ToolDetail = Extract<TimelineEntry['item'], { type: 'tool_call' }>['detail']
type QuestionReply = Extract<Answer, { kind: 'question' }>['answers'][number]

/** Sent back to the agent when a plan is refused. Approving one would switch the Session to accept edits, which is a
 * permission the user never granted here, so only refusal is offered (design §5.2).
 */
export const planRejection = 'Approving a plan is not supported in this version of OpenAtelier, so the plan was not approved.'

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
export interface DetailContext extends Pick<PaseoAgent, 'namesCommandDirectory'> {
  readonly scope?: SearchScope | undefined
}

/** What a call does, with everything the daemon reports about it.
 * @param call The tool's name and, for an MCP tool, its server.
 * @param detail Daemon tool detail.
 * @param known What the detail does not settle: where a search looks, and whether a command's directory can be believed.
 * @returns The user-visible detail.
 */
export function toolDetail(call: NamedCall, detail: ToolDetail, known: DetailContext): Detail {
  switch (detail.type) {
    case 'shell':
      return {
        kind: 'exec', command: detail.command,
        ...(detail.cwd === undefined || !known.namesCommandDirectory ? {} : { cwd: detail.cwd }),
      }
    case 'write':
      return { kind: 'files', changes: [{ path: detail.filePath, before: null, after: detail.content ?? '' }] }
    case 'edit': {
      const { filePath: path, oldString, newString, unifiedDiff } = detail
      const hasTexts = oldString !== undefined && newString !== undefined
      return { kind: 'files', changes: [hasTexts ? { path, before: oldString, after: newString } : { path, diff: unifiedDiff ?? '' }] }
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

const searchPlaces = { search: 'contents', grep: 'contents', glob: 'files', web_search: 'web' } as const

/** What an approval needs and the daemon left out. Refusing never needs it.
 * @param detail Daemon tool detail.
 * @returns Why the call can only be refused, or undefined when the user sees all of it.
 */
export function missingIn(detail: ToolDetail): string | undefined {
  switch (detail.type) {
    case 'shell':
      return textOf(detail.command) === undefined ? 'The command has no text' : undefined
    case 'write':
      return detail.content === undefined ? 'The write has no content' : undefined
    case 'edit': {
      const hasChange = (detail.oldString !== undefined && detail.newString !== undefined) || detail.unifiedDiff !== undefined
      return hasChange ? undefined : 'The edit has no before and after text'
    }
    case 'plain_text':
      return detail.text === undefined ? 'The tool has no description' : undefined
    case 'sub_agent':
      return detail.description === undefined ? 'The task has no description' : undefined
    case 'unknown':
      return isRecord(detail.input) ? undefined : 'The tool call has no input to show'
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

/** @param value Untrusted text.
 * @returns The text when it has content.
 */
function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

/** What the user is asked, and why it can only be refused if part of it is not shown. */
interface Material { readonly detail: Detail; readonly unclear?: string | undefined }

/** @param agent The agent asking.
 * @param request Daemon request.
 * @returns What the user is asked, with the material an approval needs.
 */
function materialOf(agent: PaseoAgent, request: PermissionRequest): Material {
  if (request.kind === 'plan') {
    const plan = textOf(request.metadata?.planText) ?? (isRecord(request.input) ? textOf(request.input.plan) : undefined)
    return { detail: { kind: 'plan', markdown: plan ?? '' }, unclear: plan === undefined ? 'The plan has no text' : undefined }
  }
  if (request.kind !== 'tool') {
    return { detail: plainCall(request, request.input), unclear: `Requests of kind ${request.kind} are not shown` }
  }
  const { input } = request
  const toolDetails: ToolDetail = request.detail ?? { type: 'unknown', input, output: null }
  const { namesCommandDirectory } = agent
  const scope = agent.searchScopeIn(request)
  const detail = toolDetail(request, toolDetails, { namesCommandDirectory, scope })
  return { detail, unclear: agent.unshownIn(request) ?? missingIn(toolDetails) }
}

/** Option ids are made for one request, so an id from another request never matches.
 * @param agent The agent asking.
 * @param request Daemon request.
 * @returns The pending request as the directory shows it.
 */
export function pendingOf(agent: PaseoAgent, request: PermissionRequest): Pending {
  const requestId = brandString<RequestId>(request.id)
  const toolUseId = callOf(request)
  const questions = request.kind === 'question' ? agent.questionsIn(request) : undefined
  if (questions) {
    return { kind: 'question', requestId, ...(toolUseId === undefined ? {} : { toolCallId: toolUseId }), questions }
  }
  const { detail, unclear } = materialOf(agent, request)
  const reject: DecisionOption = { optionId: `${request.id}:reject`, name: 'Reject', kind: 'reject_once' }
  const allow: DecisionOption = { optionId: `${request.id}:allow`, name: 'Allow once', kind: 'allow_once' }
  // Approving a plan would raise the Session's permissions.
  const canAllow = unclear === undefined && request.kind !== 'plan'
  // An agent may keep its shell's directory across commands, so the Session's own directory does not answer it.
  const isPlaceUnknown = detail.kind === 'exec' && detail.cwd === undefined
  return {
    kind: 'permission', requestId, toolCallId: toolUseId ?? request.id, detail,
    ...(unclear === undefined ? {} : { unclear }),
    ...(isPlaceUnknown ? { directoryUnknown: true } : {}),
    options: canAllow ? [allow, reject] : [reject],
  }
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

/** Only a single allow or refusal is ever sent: no updated permissions, no remembered decision.
 * @param agent The agent asking.
 * @param request Daemon request.
 * @param answer The user's answer.
 * @returns The daemon response.
 */
export function nativeResponse(agent: PaseoAgent, request: PermissionRequest, answer: Answer): AgentPermissionResponse {
  const pending = pendingOf(agent, request)
  if (pending.kind === 'question') {
    if (answer.kind === 'dismiss') {
      return { behavior: 'deny', message: questionDismissal }
    }
    if (answer.kind !== 'question') {
      throw new ProviderFailure('invalid', 'The request is a question')
    }
    return { behavior: 'allow', updatedInput: agent.answerInput(questionAnswers(pending.questions, answer.answers)) }
  }
  const option = answer.kind === 'permission' ? pending.options.find(candidate => candidate.optionId === answer.optionId) : undefined
  if (!option) {
    throw new ProviderFailure('invalid', 'The answer is not one of the request options')
  }
  if (option.kind === 'allow_once') {
    return { behavior: 'allow' }
  }
  return request.kind === 'plan' ? { behavior: 'deny', message: planRejection } : { behavior: 'deny' }
}

/** @param client Connected daemon.
 * @param agentId Agent to change.
 * @param change What to change.
 * @returns The daemon's call for it, already sent.
 */
function applied(client: Client, agentId: string, change: Mutation): Promise<unknown> {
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

/** Answers, stops and other changes for one installation's agents. */
export class PaseoInteractions {
  /** The latest answer per request; the next one for the same request waits for it. */
  private readonly answering = new Map<string, Promise<void>>()

  /** @param runtime Shared private daemon.
   * @param instance Installation that owns the agents.
   * @param agent The agent served.
   * @param answerTimeoutMs How long to wait for the daemon to confirm an answer.
   * @param notes What is remembered of answered calls.
   * @param report Host warning for a stop or a note that could not be kept.
   */
  constructor(
    private readonly runtime: Runtime<Client>,
    private readonly instance: InstanceId,
    private readonly agent: PaseoAgent,
    private readonly answerTimeoutMs: number,
    private readonly notes: CallNotes,
    private readonly report: (error: unknown) => void,
  ) {}

  /** Two answers to one request are handled in turn: the first waits for the daemon's confirmation, and the later one
   * then finds the request answered and is refused as stale.
   * @param native Agent asking.
   * @param requestId Its request.
   * @param answer The user's answer.
   * @param signal Caller cancellation before the answer is sent.
   */
  respond(native: NativeRef, requestId: RequestId, answer: Answer, signal: AbortSignal): Promise<void> {
    const foreign = foreignAgent(native, this.agent, this.instance)
    if (foreign) {
      return Promise.reject(foreign)
    }
    const key = JSON.stringify([native.id, requestId])
    const earlier = this.answering.get(key)
    const turn: { settled?: Promise<void> } = {}
    const answered = withLease(this.runtime, signal, async (guard) => {
      await earlier
      await this.answer(guard, native, requestId, answer)
    }, ({ outcome }) => {
      if (this.answering.get(key) === turn.settled) {
        this.answering.delete(key)
      }
      valueOf(outcome)
    })
    turn.settled = answered.then(() => undefined, () => undefined)
    this.answering.set(key, turn.settled)
    return answered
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
        const marking = guard.write(client => client.setAgentMetadata(native.id, stoppedTurn(turnId)))
        await marking
      } catch (error) {
        // The turn is stopped all the same. Only a later reader would take it for a finished one.
        this.report(error)
      }
    }, ({ outcome }) => { valueOf(outcome) })
  }

  /** Renames, archives, restores or marks a Session as read. The Session view shows the change once the daemon has it.
   * @param native Agent to change.
   * @param change What to change.
   * @param signal Caller cancellation before the request is sent.
   */
  async mutate(native: NativeRef, change: Mutation, signal: AbortSignal): Promise<void> {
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

  /** @param guard The answering request.
   * @param native Agent asking.
   * @param requestId Its request.
   * @param answer The user's answer.
   */
  private async answer(guard: Guard<Client>, native: NativeRef, requestId: RequestId, answer: Answer): Promise<void> {
    const found = (await guard.run(client => client.fetchAgent(native.id))).take()
    if (!found) {
      throw new ProviderFailure('not-found', 'The daemon has no such agent')
    }
    const request = found.agent.pendingPermissions.find(candidate => candidate.id === requestId)
    if (!request) {
      throw new ProviderFailure('stale', 'The request is no longer waiting for an answer')
    }
    const response = nativeResponse(this.agent, request, answer)
    const notedCall = this.notes.add(native.id, request, response.behavior === 'deny')
    // Refused before it goes out, or sent; once sent, only the daemon knows whether it landed.
    const answering = guard.write(client => client.respondToPermissionAndWait(native.id, requestId, response, this.answerTimeoutMs))
    try {
      await answering
    } catch (error) {
      // The answer may have landed. It is never sent again on its own; the user decides after checking the request.
      throw new ProviderFailure('unknown-result', 'The daemon did not confirm the answer', { cause: error })
    }
    if (notedCall === undefined) {
      return
    }
    try {
      const keeping = guard.write(client => this.notes.keep(client, native.id, notedCall))
      await keeping
    } catch (error) {
      // The answer stands all the same. Only after a restart would the call read as one that failed, or say no place.
      this.report(error)
    }
  }
}
