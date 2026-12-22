/** Claude Code's requests, where its own tool input says more than the daemon's detail, and its answers. */
import type { Detail, Question, Unshown } from '@openatelier/agent-contracts/public'
import type { LastingApproval, PermissionRequest, QuestionAnswer, RequestedCommand, SearchScope, Widening } from '@openatelier/agent-directory-paseo'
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
const listFields = new Set(['allowed_domains', 'blocked_domains'])
/** Known fields that say what a call is about, which only a text does. */
const textFields = new Set(['command', 'file_path', 'old_string', 'new_string', 'content', 'pattern', 'query', 'url', 'prompt'])
/** The tools shown in a view of their own, with the input that view shows or that changes nothing worth deciding on: how
 * long a command may take, or how much of what is read or found comes back. From the input types of 2.1.354
 * (sdk-tools.d.ts). Every other field is named with its value, and every other tool is shown with its whole input.
 */
const knownFields: ReadonlyMap<string, readonly string[]> = new Map(Object.entries({
  Bash: ['command', 'timeout', 'description'],
  Edit: ['file_path', 'old_string', 'new_string'],
  Write: ['file_path', 'content'],
  Read: ['file_path', 'offset', 'limit', 'pages', 'allow_large'],
  Grep: ['pattern', 'path', 'glob', 'type', 'output_mode', '-A', '-B', '-C', '-i', '-n', '-o', 'context', 'head_limit', 'offset', 'multiline'],
  Glob: ['pattern', 'path'],
  WebSearch: ['query', 'max_results', ...listFields],
  WebFetch: ['url', 'prompt', 'offset'],
}))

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

/** @param tool Name of the tool.
 * @param field A field its view knows.
 * @param value Its value.
 * @returns Whether it is of a kind that view can show.
 */
function isPlain(tool: string, field: string, value: unknown): boolean {
  if (field in (scopeFields[tool] ?? {})) {
    // An empty text names no place, as if the field was left out.
    return value === '' || textOf(value) !== undefined
  }
  if (textFields.has(field)) {
    return typeof value === 'string'
  }
  const items = listFields.has(field) && Array.isArray(value) ? value as unknown[] : [value]
  return items.every(item => ['string', 'number', 'boolean'].includes(typeof item))
}

/** @param request Daemon request.
 * @returns The settings the view of the tool has no words for: ones not known here, and known ones with a value whose
 * meaning is not.
 */
function unreadSettings({ name, input }: PermissionRequest): Unshown[] {
  const known = knownFields.get(name)
  if (known === undefined) {
    return []
  }
  const isRead = (field: string, value: unknown) => (
    flagTools[field] === name ? typeof value === 'boolean' : known.includes(field) && isPlain(name, field, value)
  )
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
 * @returns The command of the call. One that is no text is given as JSON, which no detail matches.
 */
export function commandIn({ input }: PermissionRequest): RequestedCommand | undefined {
  const { command } = fieldsOf(input)
  if (command === undefined) {
    return undefined
  }
  return { text: typeof command === 'string' ? command : JSON.stringify(command) }
}

/** @param request Daemon request.
 * @returns The change of an Edit or a Write from its own input, since Paseo 0.22.2 takes an empty text for none
 * (nonEmptyString), such as the new text of an edit that only deletes. The whole input of a tool without a known view.
 */
export function detailIn({ name, input }: PermissionRequest): Detail | undefined {
  const fields = fieldsOf(input)
  const { file_path: path, old_string: before, new_string: after, content } = fields
  if (name === 'Edit' && typeof path === 'string' && typeof before === 'string' && typeof after === 'string') {
    return { kind: 'files', changes: [{ path, before, after }] }
  }
  if (name === 'Write' && typeof path === 'string' && typeof content === 'string') {
    return { kind: 'files', changes: [{ path, before: null, after: content }] }
  }
  const hasOwnView = knownFields.has(name) || name.startsWith(mcpPrefix)
  return hasOwnView || Object.keys(fields).length === 0 ? undefined : { kind: 'call', tool: name, input: JSON.stringify(input, null, 2) }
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
