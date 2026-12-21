/** Codex's requests, where the daemon's detail shows less than the call does, and its questions and answers. */
import type { Question } from '@openatelier/agent-contracts/public'
import type { LastingApproval, PermissionRequest, QuestionAnswer } from '@openatelier/agent-directory-paseo'
import { choiceOf, fieldsOf, listOf, textOf } from '@openatelier/agent-directory-paseo/parsing'

/** Names the daemon gives Codex's approvals (paseo 0.22.2 codex-app-server-agent handleCommandApprovalRequest,
 * handleFileChangeApprovalRequest).
 */
const commandRequest = 'CodexBash'
const fileChangeRequest = 'CodexFileChange'
/** The mode a plan is carried out in. Approving a plan turns Codex's plan switch off and goes on in it (paseo 0.22.2
 * preparePlanImplementation). Full access is not offered here: the user turns it on in the modes, which ask first.
 */
const planModes = ['auto']
/** What the daemon appends to a diff it cut at 12000 characters (tool-call-mapper-utils truncateDiffText, and
 * codex/tool-call-mapper fileChangesToPreview for a change of several files).
 */
const cutMarkers: readonly RegExp[] = [/\n\.\.\.\[truncated \d+ chars\]/, /\.\.\.\[\d+ more files omitted\]/]

/** @param request Daemon request.
 * @returns Why the user does not see all of the call.
 */
export function unshownIn(request: PermissionRequest): string | undefined {
  // An MCP request comes as an elicitation of its server. The daemon keeps its form, not the tool's input
  // (handleMcpElicitationRequest), so approving would run a call the user never saw.
  if (typeof request.metadata?.serverName === 'string') {
    return 'The MCP request does not show the input of the call'
  }
  if (request.name !== fileChangeRequest) {
    return undefined
  }
  // Without the change item the daemon describes the request by its reason only.
  if (request.detail?.type !== 'edit') {
    return 'The change has no content to show'
  }
  const diff = request.detail.unifiedDiff ?? ''
  return cutMarkers.some(marker => marker.test(diff)) ? 'The change is too long to show in full' : undefined
}

/** Every approval of Codex names the item it is about, and the history keeps the call under that item's id.
 * @param request Daemon request.
 * @returns The call it is about, or undefined when the daemon does not say.
 */
export function callIn(request: PermissionRequest): string | undefined {
  return textOf(request.metadata?.itemId)
}

/** The daemon shows the Session's directory when Codex names none, so only Codex's own word is taken.
 * @param request Daemon request.
 * @returns Where the command runs, as Codex asked, or undefined when it did not say.
 */
export function commandDirectoryIn(request: PermissionRequest): string | undefined {
  return textOf(fieldsOf(request.input).cwd)
}

/** In the modes that ask, Codex runs commands and writes files in its sandbox without asking. It asks when a command
 * or a change needs to go beyond it: approving lets that one call run outside the sandbox, where it may reach the network.
 * @param request Daemon request.
 * @returns Whether approving it runs it outside the sandbox.
 */
export function leavesSandbox({ name }: PermissionRequest): boolean {
  return name === commandRequest || name === fileChangeRequest
}

/** The daemon answers Codex with a single accept or decline: it offers no approval for the rest of the Session.
 * @returns None.
 */
export function lastingIn(): LastingApproval[] {
  return []
}

/** @param request Daemon request.
 * @returns For a plan, the modes it can be carried out in.
 */
export function modesAfter(request: PermissionRequest): readonly string[] {
  return request.kind === 'plan' ? planModes : []
}

/** request_user_input's questions, as the daemon passes them on (normalizeCodexQuestionPrompts). The daemon reads the
 * answers by each question's header, not its id (mapCodexQuestionResponseByHeader), so two questions with one header
 * could not be told apart. Codex 0.177.4 never asks for several choices; one that did would be split at commas.
 * @param request Daemon request.
 * @returns The questions, or undefined when any of them cannot be asked faithfully.
 */
export function questionsIn(request: PermissionRequest): Question[] | undefined {
  const questions: Question[] = []
  for (const asked of listOf(fieldsOf(request.input).questions).map(fieldsOf)) {
    const id = textOf(asked.id)
    const header = textOf(asked.header)
    const text = textOf(asked.question)
    const choices = listOf(asked.options).map(choiceOf).filter(choice => choice !== undefined)
    const isComplete = choices.length === listOf(asked.options).length
    const isNewHeader = !questions.some(question => question.header === header)
    if (id === undefined || header === undefined || text === undefined || !isComplete || !isNewHeader || asked.multiSelect === true) {
      return undefined
    }
    // A question without options takes only the user's own words; `isOther` adds them to the options.
    const allowText = asked.isOther === true || choices.length === 0
    // Every question needs an answer: when none is given, the daemon answers with each question's first option.
    questions.push({ id, header, text, choices, multiple: false, allowText, secret: asked.isSecret === true, required: true })
  }
  return questions.length === 0 ? undefined : questions
}

/** @param answers The user's answers, one value each.
 * @returns The input the daemon reads them from, keyed by header.
 */
export function answerInput(answers: readonly QuestionAnswer[]): Record<string, unknown> {
  return { answers: Object.fromEntries(answers.map(({ question, values }) => [question.header, values.join(', ')])) }
}
