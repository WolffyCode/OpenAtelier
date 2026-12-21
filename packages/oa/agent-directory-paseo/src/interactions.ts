/** Claude's open requests as the directory shows them, and the answers and stops this provider sends for them. */
import type { InstanceId, NativeRef } from '@openatelier/agent-contracts/host'
import type { Answer, Choice, DecisionOption, Detail, Pending, Question, RequestId } from '@openatelier/agent-contracts/public'
import type { Runtime } from '@openatelier/paseo-runtime'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentPermissionResponse } from '@getpaseo/protocol/agent-types'
import type { AgentSnapshot, PaseoClient as Client, TimelineEntry } from './client.ts'
import { delivered, ProviderFailure } from './failure.ts'
import { type Guard, valueOf, withLease } from './leases.ts'
import { foreignAgent, stoppedTurn } from './sessions.ts'

type Request = AgentSnapshot['pendingPermissions'][number]
type ToolDetail = Extract<TimelineEntry['item'], { type: 'tool_call' }>['detail']
type QuestionReply = Extract<Answer, { kind: 'question' }>['answers'][number]

/** Sent back to Claude when a plan is refused. Approving one would switch the Session to accept edits, which is a
 * permission the user never granted here, so only refusal is offered (design §5.2).
 */
export const planRejection = 'Approving a plan is not supported in this version of OpenAtelier, so the plan was not approved.'

/** Sent back to Claude when the user closes a question. */
export const questionDismissal = 'The user chose not to answer this question.'

/** Fields of Claude's own tool input that widen what a call does beyond what Paseo's tool detail shows: 0.22.2 keeps
 * none of them (tool-call-detail-primitives ToolEditInputSchema keeps only the old and new text, the shell detail only
 * the command). A call with one of them set can only be refused, since approving would allow more than the user saw.
 * Write has no such field: it always replaces the whole file with the content shown.
 */
const unshownEffects: readonly (readonly [field: string, reason: string])[] = [
  ['replace_all', 'The edit replaces every match, not only the one shown'],
  ['run_in_background', 'The command keeps running in the background'],
  ['dangerouslyDisableSandbox', 'The command runs outside the sandbox'],
]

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

/** What a call does, with everything the daemon reports about it.
 * @param call The tool's name and, for an MCP tool, its server.
 * @param detail Daemon tool detail.
 * @returns The user-visible detail.
 */
export function toolDetail(call: NamedCall, detail: ToolDetail): Detail {
  switch (detail.type) {
    case 'shell':
      return { kind: 'exec', command: detail.command, ...(detail.cwd === undefined ? {} : { cwd: detail.cwd }) }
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
      return { kind: 'search', where: searchPlaces[detail.toolName ?? 'search'], query: detail.query }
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
 * @param call The tool's name and, for an MCP tool, its server.
 * @param detail Daemon tool detail.
 * @returns Why the call can only be refused, or undefined when the user sees all of it.
 */
export function missingIn(call: NamedCall, detail: ToolDetail): string | undefined {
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
    case 'unknown': {
      // An MCP tool is only known by its server and name together, so one named like it without both is not shown.
      const isUnplaced = call.name.startsWith(mcpPrefix) && !call.mcp
      return isUnplaced || !isRecord(detail.input) ? 'The tool call has no server, name or input to show' : undefined
    }
    default:
      return undefined
  }
}

const mcpPrefix = 'mcp__'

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

/** Claude's AskUserQuestion input. Each question is keyed by its full text, which is how Claude reads the answers
 * (paseo 0.22.2 server/agent/providers/claude/agent resolveClaudeAskUserQuestionAnswers).
 * Claude lets the client add a free-text answer to any question.
 * @param input Request input.
 * @returns The questions, or undefined when any of them cannot be shown faithfully.
 */
function questionsOf(input: unknown): Question[] | undefined {
  if (!isRecord(input) || !Array.isArray(input.questions) || input.questions.length === 0) {
    return undefined
  }
  const questions: Question[] = []
  for (const raw of input.questions) {
    const text = isRecord(raw) ? textOf(raw.question) : undefined
    if (!isRecord(raw) || text === undefined || !Array.isArray(raw.options) || questions.some(question => question.id === text)) {
      return undefined
    }
    const choices: Choice[] = []
    for (const [index, option] of raw.options.entries()) {
      const label = isRecord(option) ? textOf(option.label) : undefined
      if (!isRecord(option) || label === undefined) {
        return undefined
      }
      const description = typeof option.description === 'string' ? option.description : ''
      choices.push({ id: String(index), label, description })
    }
    const header = textOf(raw.header)
    questions.push({
      id: text, ...(header === undefined ? {} : { header }), text, choices,
      multiple: raw.multiSelect === true, allowText: true, secret: false, required: true,
    })
  }
  return questions
}

/** What the user is asked, and why it can only be refused if part of it is not shown. */
interface Material { readonly detail: Detail; readonly unclear?: string | undefined }

/** @param input Untrusted request input.
 * @param detail What the user would be shown.
 * @returns Whether a command is shown other than the tool was asked to run.
 */
function isAltered(input: unknown, detail: ToolDetail): boolean {
  if (detail.type !== 'shell' || !isRecord(input) || typeof input.command !== 'string') {
    return false
  }
  return input.command.trim() !== detail.command.trim()
}

/** @param request Daemon request.
 * @returns What the user is asked, with the material an approval needs.
 */
function materialOf(request: Request): Material {
  if (request.kind === 'plan') {
    const plan = textOf(request.metadata?.planText) ?? (isRecord(request.input) ? textOf(request.input.plan) : undefined)
    return { detail: { kind: 'plan', markdown: plan ?? '' }, unclear: plan === undefined ? 'The plan has no text' : undefined }
  }
  if (request.kind !== 'tool') {
    return { detail: plainCall(request, request.input), unclear: `Requests of kind ${request.kind} are not shown` }
  }
  const { input } = request
  const toolDetails: ToolDetail = request.detail ?? { type: 'unknown', input, output: null }
  const unshown = isRecord(input) ? unshownEffects.find(([field]) => input[field] === true) : undefined
  const altered = isAltered(input, toolDetails) ? 'The command shown is not the one that would run' : undefined
  return { detail: toolDetail(request, toolDetails), unclear: unshown?.[1] ?? altered ?? missingIn(request, toolDetails) }
}

/** Option ids are made for one request, so an id from another request never matches.
 * @param request Daemon request.
 * @returns The pending request as the directory shows it.
 */
export function pendingOf(request: Request): Pending {
  const requestId = brandString<RequestId>(request.id)
  const toolUseId = textOf(request.metadata?.toolUseId)
  const questions = request.kind === 'question' ? questionsOf(request.input) : undefined
  if (questions) {
    return { kind: 'question', requestId, ...(toolUseId === undefined ? {} : { toolCallId: toolUseId }), questions }
  }
  const { detail, unclear } = materialOf(request)
  const reject: DecisionOption = { optionId: `${request.id}:reject`, name: 'Reject', kind: 'reject_once' }
  const allow: DecisionOption = { optionId: `${request.id}:allow`, name: 'Allow once', kind: 'allow_once' }
  // Approving a plan would raise the Session's permissions.
  const canAllow = unclear === undefined && request.kind !== 'plan'
  // The daemon's Claude details leave out where a command runs, and Claude Code keeps its shell's directory across
  // commands, so the agent's own directory does not answer it.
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
 * @returns Claude's answer text.
 */
function answerText(question: Question, reply: QuestionReply | undefined): string {
  const choiceIds = reply?.choiceIds ?? []
  const labels = choiceIds.map(id => question.choices.find(choice => choice.id === id)?.label)
  const text = reply?.text?.trim() ?? ''
  const hasText = text !== ''
  const isForeignChoice = labels.some(label => label === undefined) || new Set(choiceIds).size !== choiceIds.length
  const isTooMany = !question.multiple && labels.length + (hasText ? 1 : 0) > 1
  if (isForeignChoice || isTooMany || (hasText && !question.allowText)) {
    throw new ProviderFailure('invalid', 'The answer does not fit the question')
  }
  // Like Claude Code's own form: a multiple choice keeps the checked options and appends the free text.
  const values = [...labels.filter(label => label !== undefined), ...(hasText ? [text] : [])]
  // Claude reads every question's answer, so each one is required.
  if (values.length === 0) {
    throw new ProviderFailure('invalid', 'A question has no answer')
  }
  return values.join(', ')
}

/** @param questions Questions asked.
 * @param replies Answers keyed by question id.
 * @returns Claude's answers, keyed by each question's full text.
 */
function questionAnswers(questions: readonly Question[], replies: readonly QuestionReply[]): Record<string, string> {
  const byQuestion = new Map<string, QuestionReply>()
  for (const reply of replies) {
    if (!questions.some(question => question.id === reply.questionId) || byQuestion.has(reply.questionId)) {
      throw new ProviderFailure('invalid', 'An answer belongs to no question, or to one already answered')
    }
    byQuestion.set(reply.questionId, reply)
  }
  const answers: Record<string, string> = {}
  for (const question of questions) {
    answers[question.text] = answerText(question, byQuestion.get(question.id))
  }
  return answers
}

/** Only a single allow or refusal is ever sent: no updated permissions, no remembered decision.
 * @param request Daemon request.
 * @param answer The user's answer.
 * @returns The daemon response.
 */
export function nativeResponse(request: Request, answer: Answer): AgentPermissionResponse {
  const pending = pendingOf(request)
  if (pending.kind === 'question') {
    if (answer.kind === 'dismiss') {
      return { behavior: 'deny', message: questionDismissal }
    }
    if (answer.kind !== 'question') {
      throw new ProviderFailure('invalid', 'The request is a question')
    }
    return { behavior: 'allow', updatedInput: { answers: questionAnswers(pending.questions, answer.answers) } }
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

/** Answers and stops for one installation's agents. */
export class ClaudeInteractions {
  /** The latest answer per request; the next one for the same request waits for it. */
  private readonly answering = new Map<string, Promise<void>>()

  /** @param runtime Shared private daemon.
   * @param instance Installation that owns the agents.
   * @param answerTimeoutMs How long to wait for the daemon to confirm an answer.
   * @param report Host warning for a stop that could not be remembered.
   */
  constructor(
    private readonly runtime: Runtime<Client>,
    private readonly instance: InstanceId,
    private readonly answerTimeoutMs: number,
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
    const foreign = foreignAgent(native, this.instance)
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
    const foreign = foreignAgent(native, this.instance)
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
    const response = nativeResponse(request, answer)
    // Refused before it goes out, or sent; once sent, only the daemon knows whether it landed.
    const answering = guard.write(client => client.respondToPermissionAndWait(native.id, requestId, response, this.answerTimeoutMs))
    try {
      await answering
    } catch (error) {
      // The answer may have landed. It is never sent again on its own; the user decides after checking the request.
      throw new ProviderFailure('unknown-result', 'The daemon did not confirm the answer', { cause: error })
    }
  }
}
