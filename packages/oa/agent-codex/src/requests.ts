/** Codex's requests, where the daemon's detail shows less than the call does, and its questions and answers. */
import { userInfo } from 'node:os'
import type { Asked, Detail, FileChange, Question, Unshown } from '@openatelier/agent-contracts/public'
import { emptyFilesIn, type PermissionRequest, type QuestionAnswer, type RecordedCall, type RequestedCommand, type Widening } from '@openatelier/agent-directory-paseo'
import { choiceOf, type Fields, fieldsOf, listOf, textOf } from '@openatelier/agent-directory/parsing'

/** Names the daemon gives Codex's approvals (paseo 0.22.4 codex-app-server-agent handleCommandApprovalRequest,
 * handleFileChangeApprovalRequest).
 */
const commandRequest = 'CodexBash'
const fileChangeRequest = 'CodexFileChange'
/** What the daemon puts in place of what it cut from a diff longer than 12000 characters: of one file
 * (tool-call-mapper-utils truncateDiffText), and of a change of several (codex/tool-call-mapper fileChangesToPreview).
 * Every line of a diff's own content starts with a sign or a blank, so none of it reads as one of these.
 */
const cutMarkers: readonly RegExp[] = [/^\.\.\.\[truncated(?: \d+ chars)?\]/mu, /^\.\.\.\[\d+ more files omitted\]/mu]

/** Where Codex 0.177.4 finds the shell it starts a command in (shell_detect): it takes the user's login shell, or looks a
 * zsh, bash or sh up on the PATH. Of a shell the model names it only takes the kind. These are the places the system and
 * the usual package managers install shells to.
 */
const usualShell = /^(?:\/usr\/local|\/opt\/homebrew|\/opt\/local|\/run\/current-system\/sw|\/usr)?\/bin\/(?:zsh|bash|sh)$/u
/** One word of a command line as Codex quotes it (Rust's shlex), and the parts of a word. */
const quotedWord = /(?:[^\s'"\\]|\\[\s\S]|'[^']*'|"(?:[^"\\]|\\[\s\S])*")+/gu
const wordPart = /'([^']*)'|"((?:[^"\\]|\\[\s\S])*)"|\\([\s\S])/gu

/** @param line A command line.
 * @returns Its words without their quotes, or none when a quote is left open.
 */
function wordsOf(line: string): string[] {
  if (line.replace(quotedWord, '').trim() !== '') {
    return []
  }
  const unquoted = (_part: string, plain?: string, quoted?: string, escaped?: string) => (
    plain ?? quoted?.replace(/\\([\\"$`\n])/gu, '$1') ?? escaped ?? ''
  )
  return Array.from(line.matchAll(quotedWord), ([word]) => word.replace(wordPart, unquoted))
}

/** Codex wraps the model's command in a shell and quotes it. The daemon takes the shell and the outer quotes off, whatever
 * program the shell is, and leaves the quotes inside as they are (codex/tool-call-mapper unwrapShellCommand).
 * @param request Daemon request.
 * @returns The command itself, when it is run by an ordinary shell. Otherwise the whole line.
 */
export function commandIn({ input }: PermissionRequest): RequestedCommand | undefined {
  const line = textOf(fieldsOf(input).command)
  if (line === undefined) {
    return undefined
  }
  const [shell = '', flag = '', script, ...others] = wordsOf(line)
  const isOrdinaryShell = (usualShell.test(shell) || shell === userInfo().shell) && ['-lc', '-c'].includes(flag)
  if (!isOrdinaryShell || script === undefined || others.length > 0) {
    return { text: line }
  }
  const quoted = line.trim().replace(/^\S+\s+\S+\s+/u, '')
  return { text: script, rewritten: quoted.replace(/^(["'])([\s\S]*)\1$/u, '$2') }
}

/** Codex asks to reach a host with no command and no directory. The daemon drops the host (handleCommandApprovalRequest).
 * @param request Daemon request.
 * @returns Whether it is a command request that names no command.
 */
function isWithoutCommand({ name, input }: PermissionRequest): boolean {
  return name === commandRequest && textOf(fieldsOf(input).command) === undefined
}

/** What an MCP server sends through Codex. Codex asks to approve a call of an MCP tool as a form of that server too. The
 * daemon names the tool (`mcp`) only for a form marked `codex_approval_kind: mcp_tool_call` (paseo 0.22.4
 * readCodexMcpToolApproval), and Codex 0.177.4 marks each call's (build_mcp_tool_approval_elicitation_request). It also
 * passes on the marks a server gives its own form, so the mark alone is not enough: the form of a call has no fields.
 * A server that marks a form without fields as a call cannot be told apart.
 * @param request Daemon request.
 * @returns The server, and the tool when the request is to approve its call. Undefined for a request of Codex itself.
 */
function mcpRequestIn({ metadata, mcp, input }: PermissionRequest): { readonly server: string; readonly tool?: string } | undefined {
  const server = textOf(metadata?.serverName)
  if (server === undefined) {
    return undefined
  }
  const isWithoutFields = Object.keys(formFieldsIn(input)).length === 0
  return mcp && isWithoutFields ? { server, tool: mcp.tool } : { server }
}

/** @param input Input of a request that came as a form.
 * @returns The fields it asks for, by name.
 */
function formFieldsIn(input: PermissionRequest['input']): Fields {
  return fieldsOf(fieldsOf(fieldsOf(input).requestedSchema).properties)
}

/** @param request Daemon request.
 * @returns The changes of a request to change files that are told without any text: the empty files it makes, or none that
 * can be shown. Undefined for every other request.
 */
function changesWithoutText({ name, detail }: PermissionRequest): readonly FileChange[] | undefined {
  if (name !== fileChangeRequest || detail?.type === 'edit') {
    return undefined
  }
  return (detail?.type === 'unknown' ? emptyFilesIn(name, detail.input) : undefined) ?? []
}

/** @param request Daemon request.
 * @returns What the user cannot be shown of it. The daemon keeps the form of an MCP request (handleMcpElicitationRequest),
 * not the arguments of the call it is about.
 */
export function unshownIn(request: PermissionRequest): Unshown[] {
  const asked = mcpRequestIn(request)
  if (asked) {
    return [asked.tool === undefined ? { kind: 'form', server: asked.server } : { kind: 'input' }]
  }
  if (isWithoutCommand(request)) {
    return [{ kind: 'network' }]
  }
  if (request.name !== fileChangeRequest) {
    return []
  }
  if (request.detail?.type !== 'edit') {
    return changesWithoutText(request)?.length === 0 ? [{ kind: 'changes' }] : []
  }
  const diff = request.detail.unifiedDiff ?? ''
  return cutMarkers.some(marker => marker.test(diff)) ? [{ kind: 'changes-cut' }] : []
}

/** @param request Daemon request.
 * @returns What an MCP request, a change without its content or a request without a command is about. The daemon gives the
 * server's form as the input of the call, and an input of empty fields for the others.
 */
export function detailIn(request: PermissionRequest): Detail | undefined {
  const asked = mcpRequestIn(request)
  if (asked?.tool !== undefined) {
    return { kind: 'call', server: asked.server, tool: asked.tool, input: '' }
  }
  if (asked) {
    const fields = formFieldsIn(request.input)
    return { kind: 'other', description: Object.keys(fields).length === 0 ? '' : JSON.stringify(fields, null, 2) }
  }
  if (isWithoutCommand(request)) {
    return { kind: 'other', description: '' }
  }
  const changes = changesWithoutText(request)
  return changes && { kind: 'files', changes }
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

/** Codex asks about a command only when it is to run outside the sandbox, in every mode that asks: approved, it wrote
 * outside the directory and reached the network from the sandbox that only reads too (measured on 0.177.4). A change of files
 * does nothing but write the files the request lists.
 * @param request Daemon request.
 * @returns That it runs outside the sandbox, for a command.
 */
export function wideningIn(request: PermissionRequest): Widening {
  return request.name === commandRequest && !isWithoutCommand(request) ? { outsideSandbox: true } : {}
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

const questionTool = 'request_user_input'
/** What stands for an answer the user typed hidden. */
const hiddenAnswer = '••••'

/** @param call A call of the history. The daemon keeps the questions and answers beside its text (paseo 0.22.4
 * codex-app-server-agent mapCodexQuestionRequestToToolCall), which has the answers typed hidden as well.
 * @returns What it asked and what was answered.
 */
export function askedIn({ name, mcp, metadata }: RecordedCall): Asked['questions'] | undefined {
  const questions = listOf(metadata?.questions).map(fieldsOf)
  if (name !== questionTool || mcp || questions.length === 0) {
    return undefined
  }
  const answers = fieldsOf(metadata?.answers)
  return questions.map(({ id, header, question, isSecret }) => {
    const given = typeof id === 'string' ? listOf(answers[id]).filter(answer => typeof answer === 'string') : []
    return { text: textOf(question) ?? textOf(header) ?? '', answers: isSecret === true ? given.map(() => hiddenAnswer) : given }
  })
}

/** @param answers The user's answers, one value each.
 * @returns The input the daemon reads them from, keyed by header.
 */
export function answerInput(answers: readonly QuestionAnswer[]): Record<string, unknown> {
  return { answers: Object.fromEntries(answers.map(({ question, values }) => [question.header, values.join(', ')])) }
}
