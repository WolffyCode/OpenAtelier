/** Claude Code's requests, where its own tool input says more than the daemon's detail, and its answers. */
import type { Question } from '@openatelier/agent-contracts/public'
import type { LastingApproval, PermissionRequest, QuestionAnswer, SearchScope } from '@openatelier/agent-directory-paseo'
import { choiceOf, type Fields, fieldsOf, listOf, textOf } from '@openatelier/agent-directory-paseo/parsing'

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
 * @returns The call it is about.
 */
export function callIn({ metadata }: PermissionRequest): string | undefined {
  return textOf(metadata?.toolUseId)
}

/** Where each search tool names its scope. The daemon's detail keeps only the text looked for. */
const scopeFields: Readonly<Record<string, Readonly<Record<string, keyof SearchScope>>>> = {
  Grep: { path: 'path', glob: 'glob', type: 'fileType' },
  Glob: { path: 'path' },
}
/** Fields that only change how much of what was found comes back, or leave some of it out. */
const resultFields = new Set([
  'pattern', 'query', 'output_mode', '-A', '-B', '-C', '-i', '-n', '-o', 'context', 'head_limit', 'offset', 'multiline', 'max_results',
  'allowed_domains', 'blocked_domains',
])

/** @param name Tool that searches.
 * @param fields Its input.
 * @returns Whether the user sees all that decides where it looks.
 */
function isSearchShown(name: string, fields: Fields): boolean {
  const scope = scopeFields[name] ?? {}
  return Object.entries(fields).every(([field, value]) => resultFields.has(field) || (field in scope && typeof value === 'string'))
}

/** @param request Daemon request.
 * @returns Where a search looks, or undefined when it names no place or is no search.
 */
export function searchScopeIn({ name, input }: PermissionRequest): SearchScope | undefined {
  const fields = fieldsOf(input)
  const named = Object.entries(scopeFields[name] ?? {}).filter(([field]) => textOf(fields[field]) !== undefined)
  return named.length === 0 ? undefined : Object.fromEntries(named.map(([field, part]) => [part, fields[field]]))
}

/** @param request Daemon request.
 * @returns Why the user does not see all of the call.
 */
export function unshownIn({ name, mcp, input, detail }: PermissionRequest): string | undefined {
  const fields = fieldsOf(input)
  // Only a plain false is taken as off: Claude Code may read another value, such as the text `true`, as on.
  const widening = wideningFields.find(([field]) => field in fields && fields[field] !== false)
  if (widening) {
    return widening[1]
  }
  if (detail?.type === 'search' && !isSearchShown(name, fields)) {
    return 'The search has settings that are not shown'
  }
  if (detail?.type === 'shell' && typeof fields.command === 'string' && fields.command.trim() !== detail.command.trim()) {
    return 'The command shown is not the one that would run'
  }
  // An MCP tool is only known by its server and name together, so one named like it without both is not shown.
  return name.startsWith(mcpPrefix) && !mcp ? 'The tool call names no server' : undefined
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

/** A rule without content, or with one of these, matches every call of its tool. */
const anyContent = new Set<unknown>([undefined, '', '*'])
/** Where Claude Code saves a rule for the user, when it is not forgotten with the Session. */
const savedPlaces = ['localSettings', 'projectSettings', 'userSettings']

/** Claude Code suggests rules together with where to keep them. Its own prompt offers them for good only when it
 * suggests a settings file, and then saves them in the project's local settings.
 * @param request Daemon request.
 * @returns The lasting approvals, each with all the rules suggested, or none when one of them cannot be read.
 */
export function lastingIn(request: PermissionRequest): LastingApproval[] {
  const suggestions = listOf(request.suggestions).map(fieldsOf).filter(({ type, behavior }) => type === 'addRules' && behavior === 'allow')
  const rules = suggestions.flatMap(({ rules: suggested }) => listOf(suggested).map(fieldsOf))
  const texts = rules.map(({ toolName, ruleContent }) => {
    const tool = textOf(toolName)
    return tool !== undefined && typeof ruleContent === 'string' ? `${tool}(${ruleContent})` : tool
  })
  if (rules.length === 0 || texts.includes(undefined)) {
    return []
  }
  const wholeTools = rules.filter(({ ruleContent }) => anyContent.has(ruleContent)).map(({ toolName }) => String(toolName))
  const approval = (scope: LastingApproval['scope'], destination: string): LastingApproval => ({
    scope, rule: texts.join('\n'), ...(wholeTools.length > 0 ? { wholeTools } : {}),
    updatedPermissions: [{ type: 'addRules', rules, behavior: 'allow', destination }],
  })
  const isSaved = suggestions.every(({ destination }) => savedPlaces.includes(String(destination)))
  return [approval('session', 'session'), ...isSaved ? [approval('project', 'localSettings')] : []]
}

/** @param request Daemon request.
 * @returns For a plan, the modes it can be carried out in: with edits allowed, or asking each time. For an edit, the mode
 * that allows the next ones, when Claude Code suggests it.
 */
export function modesAfter(request: PermissionRequest): string[] {
  if (request.kind === 'plan') {
    return ['acceptEdits', 'default']
  }
  const suggestsEdits = listOf(request.suggestions).map(fieldsOf).some(({ type, mode }) => type === 'setMode' && mode === 'acceptEdits')
  return suggestsEdits ? ['acceptEdits'] : []
}
