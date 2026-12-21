/** How a tool row of the public protocol reads as a DSH tool call, so the installed tool views draw it. */
import type { Detail, FileChange, PublicUpdate } from '@openatelier/agent-contracts/public'

/** A tool row of a conversation. */
export type ToolRow = Extract<PublicUpdate, { toolCallId: string }>

/** One side-by-side change the diff view draws. */
interface DiffHunk { readonly path: string; readonly oldText: string | null; readonly newText: string }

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

const SETTLED: ReadonlySet<ToolRow['status']> = new Set(['completed', 'failed'])

/** Rebuild the two texts of a unified diff's hunks; the views compute the changed lines from them again. */
function hunksOf(path: string, diff: string): DiffHunk[] {
  const hunks: { before: string[]; after: string[] }[] = []
  for (const line of diff.split('\n')) {
    if (line.startsWith('@@')) {
      hunks.push({ before: [], after: [] })
      continue
    }
    const hunk = hunks.at(-1)
    if (hunk === undefined || line.startsWith('\\')) continue
    const text = line.slice(1)
    if (!line.startsWith('+')) hunk.before.push(text)
    if (!line.startsWith('-')) hunk.after.push(text)
  }
  return hunks.map(({ before, after }) => ({ path, oldText: before.join('\n'), newText: after.join('\n') }))
}

function diffsOf(change: FileChange): DiffHunk[] {
  const path = change.movedTo ?? change.path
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
  const meta = { diffs: changes.flatMap(diffsOf) }
  const [only] = changes
  const paths = changes.map(change => change.movedTo ?? change.path).join(', ')
  // One diff stands for one change; several, or a patch, are drawn from the result's own list.
  if (only === undefined || changes.length > 1 || 'diff' in only) return { name: 'edit', args: { file_path: paths }, meta }
  if (only.before === null) return { name: 'write', args: { file_path: paths, content: only.after ?? '' }, meta }
  return { name: 'edit', args: { file_path: paths, old_string: only.before, new_string: only.after ?? '' }, meta }
}

function headOf(tool: string, detail: Detail): CallHead {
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
    case 'search':
      return {
        name: SEARCH_TOOLS[detail.where], meta: {},
        args: detail.where === 'web' ? { queries: [detail.query] } : { pattern: detail.query },
      }
    case 'fetch':
      return { name: 'web_fetch', args: { url: detail.url, prompt: detail.prompt }, meta: {} }
    case 'task':
      return { name: 'subagent', args: { name: detail.agentName, description: detail.description }, meta: {} }
    case 'files':
      return changeHead(detail.changes)
    case 'plan':
      return { name: tool, args: { plan: detail.markdown }, meta: {} }
    case 'call':
      return { name: detail.server === undefined ? detail.tool : `${detail.server} · ${detail.tool}`, args: inputOf(detail.input), meta: {} }
    case 'other':
      return { name: tool, args: { description: detail.description }, meta: {} }
  }
}

/** The result as DSH's own tools write it: a command's exit code is the last line of its output. */
function resultText({ detail, output, error }: ToolRow): string {
  const text = output?.text ?? ''
  const hasExitCode = detail.kind === 'exec' && output?.exitCode !== undefined && output.exitCode !== 0
  if (hasExitCode) return `${text}\n[exit code: ${String(output.exitCode)}]`
  return text === '' ? error ?? '' : text
}

/**
 * Read a tool row as a DSH call.
 * @param update - the row as it stands now.
 * @returns the call, with a result once the row settled.
 */
export function translateTool(update: ToolRow): TranslatedCall {
  const { name, args, meta } = headOf(update.name, update.detail)
  if (!SETTLED.has(update.status)) return { name, args }
  // A command that ran and failed is a result, not a failure to run it; its exit code says so.
  const hasRun = update.detail.kind === 'exec' && update.output?.exitCode !== undefined
  return {
    name, args,
    result: {
      text: resultText(update), isError: update.status === 'failed' && !hasRun, meta,
      ...update.outcome === undefined ? {} : { error: { name: 'Interrupted', code: 'interrupted' } },
    },
  }
}
