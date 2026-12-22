/** Claude Code's requests, where its own tool input says more than the daemon's detail, and its answers. */
import type { Detail, Question, Unshown } from '@openatelier/agent-contracts/public'
import type { LastingApproval, PermissionRequest, QuestionAnswer, SearchScope, Widening } from '@openatelier/agent-directory-paseo'
import { choiceOf, fieldsOf, listOf, textOf } from '@openatelier/agent-directory/parsing'

/** Settings that make a call go further than Paseo's tool detail shows, each with the tool whose documentation says what
 * `true` means there. 0.22.2 keeps none of them in the detail (tool-call-detail-primitives ToolEditInputSchema keeps only
 * the old and new text, the shell detail only the command). Write has none: it always replaces the whole file.
 *
 * A rule Claude Code saves names the tool and the command, such as `Bash(npm test:*)`, or the tool alone, and none of
 * these settings (PermissionRuleValue has `toolName` and `ruleContent` only). Measured on 2.1.354: once `touch a.txt` was
 * allowed for the Session, it ran unasked with `run_in_background` and with `dangerouslyDisableSandbox` too. A rule saved
 * on the word of such a call would reach as far, so the directory offers a single approval for it.
 *
 * How many matches an edit replaces is not said: Claude Code counts them when it runs. Measured on 2.1.354, a match added
 * to the file while the request waited was replaced as well.
 */
const flagTools: Readonly<Record<string, string>> = {
  run_in_background: 'Bash', dangerouslyDisableSandbox: 'Bash', replace_all: 'Edit',
}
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
/** Fields of a search that only change how much of what was found comes back, or leave some of it out. */
const resultFields = [
  'pattern', 'query', 'output_mode', '-A', '-B', '-C', '-i', '-n', '-o', 'context', 'head_limit', 'offset', 'multiline', 'max_results',
  'allowed_domains', 'blocked_domains',
]
/** Input the card shows, or that changes nothing worth deciding on, for the tools whose detail drops the rest. */
const plainFields: Readonly<Record<string, ReadonlySet<string>>> = {
  Bash: new Set(['command', 'timeout', 'description']),
  Edit: new Set(['file_path', 'old_string', 'new_string']),
  Grep: new Set(resultFields),
  Glob: new Set(resultFields),
  WebSearch: new Set(resultFields),
}

/** @param request Daemon request.
 * @param flag One of `flagTools`.
 * @returns Whether the call has it on. An MCP tool may have a field of the same name, which means something else.
 */
function hasFlag({ name, input }: PermissionRequest, flag: string): boolean {
  return flagTools[flag] === name && fieldsOf(input)[flag] === true
}

/** @param request Daemon request, also one of a subagent.
 * @returns In what the call goes further than the detail shows.
 */
export function wideningIn(request: PermissionRequest): Widening {
  return {
    ...(hasFlag(request, 'dangerouslyDisableSandbox') ? { outsideSandbox: true } : {}),
    ...(hasFlag(request, 'run_in_background') ? { runsInBackground: true } : {}),
    ...(hasFlag(request, 'replace_all') ? { replacesAll: true } : {}),
  }
}

/** @param request Daemon request of a tool of Claude Code's own.
 * @returns The settings the card has no words for: ones not known here, and known ones with a value whose meaning is not.
 */
function unreadSettings(request: PermissionRequest): Unshown[] {
  const { name, input, detail } = request
  const plain = plainFields[name]
  // The whole input is shown for a tool without a view of its own.
  if (plain === undefined && (detail === undefined || detail.type === 'unknown')) {
    return []
  }
  const isRead = (field: string, value: unknown): boolean => {
    if (field in flagTools) {
      return value === false || hasFlag(request, field)
    }
    const isScope = field in (scopeFields[name] ?? {}) && typeof value === 'string'
    return plain === undefined || plain.has(field) || isScope
  }
  return Object.entries(fieldsOf(input)).filter(([field, value]) => !isRead(field, value))
    .map(([field, value]) => ({ kind: 'setting', name: field, value: JSON.stringify(value) }))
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
 * @returns What the user cannot be shown of the call.
 */
export function unshownIn(request: PermissionRequest): Unshown[] {
  if (!request.name.startsWith(mcpPrefix)) {
    return unreadSettings(request)
  }
  // An MCP tool is shown with its whole input. It is only known by its server and name together.
  return request.mcp ? [] : [{ kind: 'server' }]
}

/** @param request Daemon request.
 * @returns Whether the detail shows another command than the input has, which is the one that runs.
 */
export function showsOtherCommand({ input, detail }: PermissionRequest): boolean {
  const { command } = fieldsOf(input)
  return detail?.type === 'shell' && typeof command === 'string' && command.trim() !== detail.command.trim()
}

/** Paseo 0.22.2 takes an empty text for none (nonEmptyString), such as the new text of an edit that only deletes.
 * @param request Daemon request.
 * @returns The change of an Edit or a Write from its own input.
 */
export function detailIn({ name, input }: PermissionRequest): Detail | undefined {
  const { file_path: path, old_string: before, new_string: after, content } = fieldsOf(input)
  if (typeof path !== 'string') {
    return undefined
  }
  if (name === 'Edit' && typeof before === 'string' && typeof after === 'string') {
    return { kind: 'files', changes: [{ path, before, after }] }
  }
  return name === 'Write' && typeof content === 'string' ? { kind: 'files', changes: [{ path, before: null, after: content }] } : undefined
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
 * @returns For a plan, the modes it can be carried out in: asking each time, or with edits allowed. For an edit, the mode
 * that allows the next ones, when Claude Code suggests it.
 */
export function modesAfter(request: PermissionRequest): string[] {
  if (request.kind === 'plan') {
    return ['default', 'acceptEdits']
  }
  const suggestsEdits = listOf(request.suggestions).map(fieldsOf).some(({ type, mode }) => type === 'setMode' && mode === 'acceptEdits')
  return suggestsEdits ? ['acceptEdits'] : []
}
