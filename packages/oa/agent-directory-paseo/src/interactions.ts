/** Claude's open requests as the directory shows them, and the answers and stops this provider sends for them. */
import type { InstanceId, NativeRef } from '@openatelier/agent-contracts/host'
import type { Answer, Choice, Detail, OnceOption, Pending, Question, RequestId } from '@openatelier/agent-contracts/public'
import type { Runtime } from '@openatelier/paseo-runtime'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentPermissionResponse } from '@getpaseo/protocol/agent-types'
import type { AgentSnapshot, PaseoClient as Client, TimelineEntry } from './client.ts'
import { delivered, ProviderFailure } from './failure.ts'
import { type Guard, valueOf, withLease } from './leases.ts'
import { foreignAgent } from './sessions.ts'

type Request = AgentSnapshot['pendingPermissions'][number]
type ToolDetail = Extract<TimelineEntry['item'], { type: 'tool_call' }>['detail']
type QuestionReply = Extract<Answer, { kind: 'question' }>['answers'][number]

/**
 * Decision point, the one place to change: a shell call without a working directory can only be refused. Paseo's
 * Claude tool details leave `cwd` out, and the Session's directory is no proof of where the command runs, because
 * Claude Code keeps shell state across commands; approving it would show the user the wrong directory. Allowing such a
 * call needs the directory from upstream, or the owner's decision to fall back to the Session directory, marked so.
 */
export const SHELL_APPROVAL_WITHOUT_CWD: Detail = { kind: 'incomplete', reason: 'Paseo gives no working directory for this command' }

/** Sent back to Claude when a plan is refused. Approving one would switch the Session to accept edits, which is a
 * permission the user never granted here, so only refusal is offered (design §5.2).
 */
export const planRejection = 'Approving a plan is not supported in this version of OpenAtelier, so the plan was not approved.'

/** Fields of Claude's own tool input that widen what a call does beyond what Paseo's tool detail shows: 0.21.4 keeps
 * none of them (tool-call-detail-primitives ToolEditInputSchema keeps only the old and new text, the shell detail only
 * the command). A call with one of them set can only be refused, since approving would allow more than the user saw.
 * Write has no such field: it always replaces the whole file with the content shown.
 */
const unshownEffects: readonly (readonly [field: string, reason: string])[] = [
  ['replace_all', 'The edit replaces every match, not only the one shown'],
  ['run_in_background', 'The command keeps running in the background'],
  ['dangerouslyDisableSandbox', 'The command runs outside the sandbox'],
]

/** @param reason Missing user-visible material.
 * @returns A detail that only refusal and stopping may act on.
 */
function incomplete(reason: string): Detail {
  return { kind: 'incomplete', reason }
}

/** Approval material from a daemon tool detail. Anything an approval needs and the daemon left out makes it incomplete.
 * @param detail Daemon tool detail.
 * @returns The user-visible detail.
 */
export function toolDetail(detail: ToolDetail): Detail {
  switch (detail.type) {
    case 'shell':
      return detail.cwd === undefined ? SHELL_APPROVAL_WITHOUT_CWD : { kind: 'exec', command: detail.command, cwd: detail.cwd }
    case 'write':
      return detail.content === undefined ? incomplete('The write has no content') : { kind: 'write', path: detail.filePath, before: null, after: detail.content }
    case 'edit':
      if (detail.oldString === undefined || detail.newString === undefined) {
        return incomplete('The edit has no before and after text')
      }
      return { kind: 'write', path: detail.filePath, before: detail.oldString, after: detail.newString }
    case 'plan':
      return { kind: 'plan', markdown: detail.text }
    case 'read':
      return { kind: 'other', description: `Read ${detail.filePath}` }
    case 'search':
      return { kind: 'other', description: `Search ${detail.query}` }
    case 'fetch':
      return { kind: 'other', description: `Fetch ${detail.url}` }
    case 'plain_text':
      return detail.text === undefined ? incomplete('The tool has no description') : { kind: 'other', description: detail.text }
    case 'sub_agent':
      return detail.description === undefined ? incomplete('The task has no description') : { kind: 'other', description: detail.description }
    case 'worktree_setup':
      return { kind: 'other', description: `Set up ${detail.worktreePath}` }
    case 'unknown':
      return incomplete('The tool call is of an unknown kind')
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

/** Claude's AskUserQuestion input. Each question is keyed by its full text, which is how Claude reads the answers
 * (paseo@f2d79300 server/agent/providers/claude/agent.ts resolveClaudeAskUserQuestionAnswers).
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
    questions.push({ id: text, text, choices, multiple: raw.multiSelect === true, allowText: true, required: true })
  }
  return questions
}

/** @param request Daemon request.
 * @returns What the user is asked, with the material an approval needs.
 */
function detailOf(request: Request): Detail {
  if (request.kind === 'plan') {
    const plan = textOf(request.metadata?.planText) ?? (isRecord(request.input) ? textOf(request.input.plan) : undefined)
    return plan === undefined ? incomplete('The plan has no text') : { kind: 'plan', markdown: plan }
  }
  if (request.kind !== 'tool') {
    return incomplete(`Requests of kind ${request.kind} are not shown`)
  }
  const { input } = request
  const unshown = isRecord(input) ? unshownEffects.find(([field]) => input[field] === true) : undefined
  if (unshown) {
    return incomplete(unshown[1])
  }
  return request.detail ? toolDetail(request.detail) : incomplete('The request has no tool detail')
}

/** Option ids are made for one request, so an id from another request never matches.
 * @param request Daemon request.
 * @returns The pending request as the directory shows it.
 */
export function pendingOf(request: Request): Pending {
  const requestId = brandString<RequestId>(request.id)
  const questions = request.kind === 'question' ? questionsOf(request.input) : undefined
  if (questions) {
    return { kind: 'question', requestId, questions }
  }
  const detail = detailOf(request)
  const reject: OnceOption = { optionId: `${request.id}:reject`, name: 'Reject', kind: 'reject_once' }
  const allow: OnceOption = { optionId: `${request.id}:allow`, name: 'Allow once', kind: 'allow_once' }
  // Incomplete material can only be refused, and approving a plan would raise the Session's permissions.
  const canAllow = detail.kind !== 'incomplete' && request.kind !== 'plan'
  const toolUseId = textOf(request.metadata?.toolUseId)
  return {
    kind: 'permission', requestId, toolCallId: toolUseId ?? request.id, detail,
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
   */
  constructor(
    private readonly runtime: Runtime<Client>,
    private readonly instance: InstanceId,
    private readonly answerTimeoutMs: number,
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
