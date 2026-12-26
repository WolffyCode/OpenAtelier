/** How a tool row of the public protocol reads as a DSH tool call, so the installed tool views draw it. */
import type { Asked, Detail, FileChange, PublicUpdate, TaskId, ToolOutput } from '@openatelier/agent-contracts/public'

/** Name of the call that started a subagent; DSH counts tools whose name begins like this as subagents. */
export const TASK_CALL = 'subagent_task'

/** Name of the call that writes the to-do list. */
export const TODO_CALL = 'todo_write'

/** Name of the call that handed in a plan. */
export const PLAN_CALL = 'oa_submitted_plan'

/** DSH's call that asks the user; its view says whether it waits, was answered or left open, and opens to the answers. */
const QUESTION_CALL = 'ask_user_question'

/** A tool row of a conversation. */
export type ToolRow = Extract<PublicUpdate, { toolCallId: string }>

/** One side-by-side change the diff view draws. */
interface DiffHunk {
  readonly path: string
  readonly oldText: string | null
  readonly newText: string
  /** The line of the file each text begins on; absent when nobody said. */
  readonly starts?: { readonly old: number; readonly new: number } | undefined
}

/** A DSH call and, once it settled, its result. */
export interface TranslatedCall {
  /** DSH tool name, which selects the view; any other name draws the generic one with its input. */
  readonly name: string
  readonly args: Readonly<Record<string, unknown>>
  readonly result?: {
    readonly text: string
    readonly isError: boolean
    readonly meta: Readonly<Record<string, unknown>>
    readonly error?: { readonly name: string; readonly code: string }
  }
}

/** What is said in place of output the agent does not give. */
export interface ToolWords {
  /** Above a result the tool gave only a part of. */
  readonly truncated: string
  readonly denied: string
  readonly stopped: string
}

const SETTLED: ReadonlySet<ToolRow['status']> = new Set(['completed', 'failed'])

/** Where a hunk begins, as in `@@ -12,3 +12,4 @@`; some agents write the `@@` alone. */
const HUNK_START = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/u

function startsOf(header: string): DiffHunk['starts'] {
  const [, before, after] = HUNK_START.exec(header) ?? []
  return before === undefined || after === undefined ? undefined : { old: Number(before), new: Number(after) }
}

/** Rebuild the two texts of a unified diff's hunks; the views compute the changed lines from them again. */
function hunksOf(path: string, diff: string): DiffHunk[] {
  const hunks: { before: string[]; after: string[]; starts: DiffHunk['starts'] }[] = []
  for (const line of diff.split('\n')) {
    if (line.startsWith('@@')) {
      hunks.push({ before: [], after: [], starts: startsOf(line) })
      continue
    }
    const hunk = hunks.at(-1)
    // A line that starts with neither a sign nor a blank is a remark, such as where the daemon cut the diff.
    if (hunk === undefined || !/^(?:[-+ ]|$)/u.test(line)) continue
    const text = line.slice(1)
    if (!line.startsWith('+')) hunk.before.push(text)
    if (!line.startsWith('-')) hunk.after.push(text)
  }
  return hunks.map(({ before, after, starts }) => ({
    path, oldText: before.join('\n'), newText: after.join('\n'), ...starts === undefined ? {} : { starts },
  }))
}

/**
 * What a change does to a file, side by side.
 * @param change - the change.
 * @param path - what the file is called there.
 * @returns the parts that change; none for a change without content, such as a move.
 */
export function diffsOf(change: FileChange, path = change.movedTo ?? change.path): DiffHunk[] {
  if ('diff' in change) return hunksOf(path, change.diff)
  return [{ path, oldText: change.before, newText: change.after ?? '' }]
}

/** The input of a tool without a view of its own; one that is not a JSON object is shown as it came. */
function inputOf(raw: string): Readonly<Record<string, unknown>> {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch (_notJson) {
    // The agent gave the input as plain text, which the generic view shows whole.
    return { input: raw }
  }
  const isObject = typeof value === 'object' && value !== null && !Array.isArray(value)
  return isObject ? value as Readonly<Record<string, unknown>> : { input: raw }
}

/** Name, arguments and result metadata of the DSH tool whose view shows this. */
interface CallHead {
  readonly name: string
  readonly args: Readonly<Record<string, unknown>>
  readonly meta: Readonly<Record<string, unknown>>
}

/** DSH tools that search the same places. */
const SEARCH_TOOLS = { files: 'glob', contents: 'grep', web: 'web_search' } as const

function changeHead(changes: readonly FileChange[]): CallHead {
  const meta = { diffs: changes.flatMap(change => diffsOf(change)) }
  const [only] = changes
  const paths = changes.map(change => change.movedTo ?? change.path).join(', ')
  // One diff stands for one change; several, or a patch, are drawn from the result's own list.
  if (only === undefined || changes.length > 1 || 'diff' in only) return { name: 'edit', args: { file_path: paths }, meta }
  if (only.before === null) return { name: 'write', args: { file_path: paths, content: only.after ?? '' }, meta }
  return { name: 'edit', args: { file_path: paths, old_string: only.before, new_string: only.after ?? '' }, meta }
}

function headOf(tool: string, detail: Detail | Asked, taskId?: TaskId): CallHead {
  switch (detail.kind) {
    case 'exec': {
      const { command, cwd } = detail
      const [firstLine = ''] = command.split('\n', 1)
      // The view needs a description to show a finished command as a terminal.
      return {
        name: 'bash', meta: cwd === undefined ? {} : { cwd },
        args: { command, description: firstLine.trim() === '' ? tool : firstLine, ...cwd === undefined ? {} : { workdir: cwd } },
      }
    }
    case 'read':
      return { name: 'read', args: { file_path: detail.path, offset: detail.fromLine, limit: detail.lineCount }, meta: {} }
    case 'search': {
      const { where, query, path, glob, fileType } = detail
      if (where === 'web') return { name: SEARCH_TOOLS.web, args: { queries: [query] }, meta: {} }
      // The row's line is the description; it says where the search looked as well.
      const description = [query, path, glob, fileType].filter(part => part !== undefined).join(' · ')
      return { name: SEARCH_TOOLS[where], args: { pattern: query, path, glob, type: fileType, description }, meta: {} }
    }
    case 'fetch':
      return { name: 'web_fetch', args: { url: detail.url, prompt: detail.prompt }, meta: {} }
    case 'task':
      return { name: TASK_CALL, args: { name: detail.agentName, description: detail.description, taskId }, meta: {} }
    case 'files':
      return changeHead(detail.changes)
    case 'plan':
      return { name: PLAN_CALL, args: { plan: detail.markdown }, meta: {} }
    case 'call':
      return { name: detail.server === undefined ? detail.tool : `${detail.server} · ${detail.tool}`, args: inputOf(detail.input), meta: {} }
    case 'other':
      return { name: tool, args: { description: detail.description }, meta: {} }
    case 'question':
      return {
        name: QUESTION_CALL, meta: {},
        args: { questions: detail.questions.map(({ text }, index) => ({ id: String(index), question: text })) },
      }
  }
}

/** One line of a file as the agent numbered it, such as `  12→text`. */
const NUMBERED_LINE = /^\s*(\d+)[\u2192\t](.*)$/u

interface FileLine { readonly number: number; readonly text: string }

/** The lines of a file a tool read. */
function linesOf({ text }: ToolOutput, firstLine: number): readonly FileLine[] {
  const lines = text.split('\n')
  const numbered = lines.flatMap((line) => {
    const [, number, content] = NUMBERED_LINE.exec(line) ?? []
    return number === undefined || content === undefined ? [] : [{ number: Number(number), text: content }]
  })
  const isNumbered = numbered.length > 0 && numbered.every((line, index) => index === 0 || line.number > (numbered[index - 1]?.number ?? 0))
  return isNumbered ? numbered : lines.map((line, index) => ({ number: firstLine + index, text: line }))
}

type ReadDetail = Extract<Detail, { kind: 'read' }>
type SettledCall = Omit<TranslatedCall, 'result'> & Pick<NonNullable<TranslatedCall['result']>, 'text' | 'meta'>

/** What DSH's file view draws of a file that was read. */
function fileContent({ path, fromLine }: ReadDetail, output: ToolOutput): Pick<SettledCall, 'text' | 'meta'> {
  const lines = linesOf(output, fromLine ?? 1)
  const content = lines.map(line => line.text).join('\n')
  return {
    text: `<path>${path}</path>\n<type>file</type>\n<content>\n${content}\n</content>`,
    meta: { path, offset: lines[0]?.number ?? 1, lines, totalLines: lines.at(-1)?.number ?? 0 },
  }
}

/** The result as DSH's own tools write it: a command's exit code is the last line of its output. */
function resultText({ detail, output, outcome, error }: ToolRow, words: ToolWords): string {
  if (outcome === 'denied') return words.denied
  if (outcome === 'cancelled' && (output === undefined || output.text === '')) return words.stopped
  const text = output === undefined || output.text === '' ? error ?? '' : output.text
  const lines = output?.truncated === true ? [words.truncated, text] : [text]
  const isFailedExit = detail.kind === 'exec' && output?.exitCode !== undefined && output.exitCode !== 0
  if (isFailedExit) lines.push(`[exit code: ${String(output.exitCode)}]`)
  return lines.join('\n')
}

/** What a tool that succeeded gave back, for the view of its kind. */
function settledCall(update: ToolRow, head: CallHead, words: ToolWords): SettledCall {
  const { detail, output } = update
  const text = resultText(update, words)
  if (output === undefined) return { ...head, text }
  if (detail.kind === 'read') return { ...head, ...fileContent(detail, output) }
  const isWebSearch = detail.kind === 'search' && detail.where === 'web' && output.links.length > 0
  if (!isWebSearch) return { ...head, text }
  const sources = output.links.map(link => ({ url: link.uri, title: link.name }))
  return { ...head, text, meta: { sources, truncated: output.truncated, ...output.text === '' ? {} : { answer: output.text } } }
}

/** How a question ended, as DSH's own tool records it. */
function askedResult({ questions }: Asked, { status, outcome, error }: ToolRow, words: ToolWords): NonNullable<TranslatedCall['result']> {
  if (outcome === 'cancelled') return { text: words.stopped, isError: true, meta: {}, error: { name: 'Interrupted', code: 'ASK_ABORTED' } }
  if (outcome === 'denied') return { text: '', isError: true, meta: {}, error: { name: 'UserQuestionError', code: 'ASK_CANCELLED' } }
  if (status === 'failed') return { text: error ?? '', isError: true, meta: {} }
  const answers = questions.map((question, index) => ({ id: String(index), selected: question.answers }))
  return { text: JSON.stringify({ answers }), isError: false, meta: {} }
}

/**
 * Read a tool row as a DSH call.
 * @param update - the row as it stands now.
 * @param words - what is said in place of output there is not.
 * @returns the call, with a result once the row settled.
 */
export function translateTool(update: ToolRow, words: ToolWords): TranslatedCall {
  const { detail } = update
  const isChild = detail.kind === 'call' && detail.server === 'paseo' && detail.tool === 'create_agent'
  const head = headOf(update.name, detail, update.taskId)
  if (isChild) {
    const id = update.opened?.id
    const title = head.args.title
    const args = { ...head.args, description: title, taskId: id, childSessionId: id }
    if (!SETTLED.has(update.status)) return { name: TASK_CALL, args }
    return { name: TASK_CALL, args, result: { text: resultText(update, words), isError: update.status === 'failed', meta: {} } }
  }
  if (!SETTLED.has(update.status)) return { name: head.name, args: head.args }
  if (detail.kind === 'question') return { name: head.name, args: head.args, result: askedResult(detail, update, words) }
  // A command that ran and failed is a result, not a failure to run it; its exit code says so.
  const hasRun = update.detail.kind === 'exec' && update.output?.exitCode !== undefined
  const isError = update.status === 'failed' && !hasRun
  const { name, args, text, meta } = isError ? { ...head, text: resultText(update, words) } : settledCall(update, head, words)
  return {
    name, args,
    result: { text, isError, meta, ...update.outcome === 'cancelled' ? { error: { name: 'Interrupted', code: 'interrupted' } } : {} },
  }
}
