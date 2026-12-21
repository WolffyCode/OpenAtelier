/** Claude Code's requests, where its own tool input says more than the daemon's detail, and its answers. */
import type { Choice, Question } from '@openatelier/agent-contracts/public'
import type { PermissionRequest, QuestionAnswer } from '@openatelier/agent-directory-paseo'
import { fieldsOf, listOf } from './fields.ts'

/** Fields of the tool input that widen what a call does beyond what Paseo's tool detail shows: 0.22.2 keeps none of
 * them (tool-call-detail-primitives ToolEditInputSchema keeps only the old and new text, the shell detail only the
 * command). A call with one of them set can only be refused, since approving would allow more than the user saw.
 * Write has no such field: it always replaces the whole file with the content shown.
 */
const wideningFields: readonly (readonly [field: string, reason: string])[] = [
  ['replace_all', 'The edit replaces every match, not only the one shown'],
  ['run_in_background', 'The command keeps running in the background'],
  ['dangerouslyDisableSandbox', 'The command runs outside the sandbox'],
]
const mcpPrefix = 'mcp__'

/** @param request Daemon request.
 * @returns Why the user does not see all of the call.
 */
export function unshownIn({ name, mcp, input, detail }: PermissionRequest): string | undefined {
  const fields = fieldsOf(input)
  const widening = wideningFields.find(([field]) => fields[field] === true)
  if (widening) {
    return widening[1]
  }
  if (detail?.type === 'shell' && typeof fields.command === 'string' && fields.command.trim() !== detail.command.trim()) {
    return 'The command shown is not the one that would run'
  }
  // An MCP tool is only known by its server and name together, so one named like it without both is not shown.
  return name.startsWith(mcpPrefix) && !mcp ? 'The tool call names no server' : undefined
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

/** @param option Raw option of a question.
 * @param index Its place, which identifies it.
 * @returns The choice, or undefined when it has no label.
 */
function choiceOf(option: unknown, index: number): Choice | undefined {
  const { label, description } = fieldsOf(option)
  const text = textOf(label)
  if (text === undefined) {
    return undefined
  }
  return { id: String(index), label: text, description: typeof description === 'string' ? description : '' }
}

/** AskUserQuestion's input. Each question is keyed by its full text, which is how Claude Code reads the answers
 * (paseo 0.22.2 claude/agent resolveClaudeAskUserQuestionAnswers). It takes a free-text answer to any question, and
 * reads an answer to every one.
 * @param request Daemon request.
 * @returns The questions, or undefined when any of them cannot be shown faithfully.
 */
export function questionsIn(request: PermissionRequest): Question[] | undefined {
  const questions: Question[] = []
  for (const { question, header, options, multiSelect } of listOf(fieldsOf(request.input).questions).map(fieldsOf)) {
    const text = textOf(question)
    const choices = listOf(options).map(choiceOf).filter(choice => choice !== undefined)
    const isComplete = Array.isArray(options) && choices.length === options.length
    if (text === undefined || !isComplete || questions.some(({ id }) => id === text)) {
      return undefined
    }
    const title = textOf(header)
    questions.push({
      id: text, ...(title === undefined ? {} : { header: title }), text, choices,
      multiple: multiSelect === true, allowText: true, secret: false, required: true,
    })
  }
  return questions.length === 0 ? undefined : questions
}

/** Like Claude Code's own form, one text per question: the options chosen, then the free text.
 * @param answers The user's answers.
 * @returns The input AskUserQuestion reads them from.
 */
export function answerInput(answers: readonly QuestionAnswer[]): Record<string, unknown> {
  return { answers: Object.fromEntries(answers.map(({ question, values }) => [question.text, values.join(', ')])) }
}
