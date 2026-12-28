/** Project native tool details directly into the arguments and results read by the installed DSH views. */
import { assertNever } from '@deepseek-ai/dsh-util-values'
import type { ToolCallTimelineItem as Call } from '@openatelier/backend-contract'
import type { TimelineWords } from './locales.ts'
import { diffsOf, fileDiffs, type FileChange } from './timeline-changes.ts'

/** Name of the subagent tool view. */
export const TASK_CALL = 'subagent_task'
/** Name of the to-do list tool view. */
export const TODO_CALL = 'todo_write'
/** Name of the submitted plan view. */
export const PLAN_CALL = 'oa_submitted_plan'

/** Lookups are scoped to the current host and conversation. */
export interface ToolContext {
  readonly words: TimelineWords
  readonly conversations?: ReadonlySet<string>
  readonly taskByCall?: ReadonlyMap<string, string>
}

/** One tool step. Only completed file changes can contribute to the turn review. */
export interface TranslatedCall {
  name: string
  args: Record<string, unknown>
  changes?: readonly FileChange[]
  result?: {
    text: string
    meta: Record<string, unknown>
    isError: boolean
    error?: { name: string; code: string }
  }
}

function printed(value: unknown): string {
  if (typeof value === 'string') return value
  if (value === undefined) return ''
  return JSON.stringify(value, null, 2)
}

function fields(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  return value as Record<string, unknown>
}

function errorText(error: unknown): string {
  const { message, content } = fields(error)
  const value = message ?? content
  if (typeof value === 'string') return value
  if (!Array.isArray(value)) return printed(error)
  return value.map((part: unknown) => fields(part).text).filter(text => typeof text === 'string').join('\n')
}

function childId(output: unknown): string | undefined {
  if (typeof output === 'string') {
    try {
      output = JSON.parse(output)
    } catch (_plainText) {
      // A textual result does not identify an openable conversation.
      return undefined
    }
  }
  const result = fields(output)
  const id = result.agentId ?? fields(result.structuredContent).agentId
  if (typeof id === 'string') return id
  if (!Array.isArray(result.content)) return undefined
  for (const block of result.content) {
    const { type, text } = fields(block)
    if (type !== 'text' || typeof text !== 'string') continue
    const child = childId(text)
    if (child) return child
  }
  return undefined
}

function readLines(text: string, offset: number) {
  const lines = text.split('\n')
  const numbered = lines.map(line => /^\s*(\d+)→(.*)$/u.exec(line))
  if (numbered.every((match, index) => match && Number(match[1]) > Number(numbered[index - 1]?.[1] ?? 0))) {
    return numbered.map(match => ({ number: Number(match?.[1]), text: match?.[2] ?? '' }))
  }
  return lines.map((line, index) => ({ number: offset + index, text: line }))
}

/**
 * @param call - The current state of one provider tool call.
 * @param context - Labels and already known child targets; no discovery or parsing by tool name alone.
 * @returns The DSH tool view and, once settled, the content it can expand.
 */
export function translateTool(call: Call, context: ToolContext): TranslatedCall {
  const { detail, mcp, status } = call
  const { words } = context
  let name = call.name
  let args: Record<string, unknown>
  let changes: FileChange[] = []
  const meta: Record<string, unknown> = { status, mcp }
  const output: string[] = []
  let hideAnswers = false
  const question = !mcp && ['AskUserQuestion', 'request_user_input', 'request_user_input_async', 'ask_user_question'].includes(name)
  if (question) {
    const input = detail.type === 'unknown' ? fields(detail.input) : {}
    const questions = call.metadata?.questions ?? input.questions
    // Codex repeats answers in plain text. One secret field makes the entire result unsuitable for display.
    hideAnswers = [call.metadata?.questions, input.questions].some(list =>
      Array.isArray(list) && list.some(value => fields(value).isSecret === true),
    )
    name = 'ask_user_question'
    args = { questions: Array.isArray(questions) ? questions.map((value: unknown, index) => {
      const item = fields(value)
      return { id: String(index), question: item.question ?? item.header }
    }) : [] }
    if (!Array.isArray(questions) || !questions.length) {
      const label = detail.type === 'plain_text' ? detail.label : undefined
      args.questions = [{ id: '0', question: label ?? words.question }]
    }
    if (!hideAnswers && detail.type === 'unknown' && detail.output != null) output.push(printed(detail.output))
    if (!hideAnswers && detail.type === 'plain_text' && detail.text) output.push(detail.text)
  } else switch (detail.type) {
    case 'shell': {
      name = 'bash'
      const { command, cwd, exitCode } = detail
      args = { command, description: command.split('\n', 1)[0] || call.name, workdir: cwd }
      Object.assign(meta, { cwd, exitCode })
      if (detail.output !== undefined) output.push(detail.output)
      break
    }
    case 'read': {
      name = 'read'
      const { filePath, offset, limit, content } = detail
      args = { file_path: filePath, offset, limit }
      if (content !== undefined) {
        const lines = readLines(content, offset ?? 1)
        Object.assign(meta, { path: filePath, offset: lines[0]?.number, lines, totalLines: lines.at(-1)?.number })
        if (status === 'completed') {
          output.push(`<path>${filePath}</path>\n<type>file</type>\n<content>\n${lines.map(line => line.text).join('\n')}\n</content>`)
        } else output.push(content)
      }
      break
    }
    case 'edit': {
      name = 'edit'
      const { filePath: path, oldString, newString, unifiedDiff } = detail
      args = { file_path: path, old_string: oldString, new_string: newString }
      if (unifiedDiff !== undefined) {
        meta.unifiedDiff = unifiedDiff
        changes = fileDiffs(path, unifiedDiff)
      } else if (oldString !== undefined || newString !== undefined) {
        // Claude omits the empty side for insertions and deletions.
        const before = oldString ?? ''
        const after = newString ?? ''
        args = { file_path: path, old_string: before, new_string: after }
        changes = [{ path, before, after }]
      }
      break
    }
    case 'write': {
      name = 'write'
      args = { file_path: detail.filePath }
      changes = [{ path: detail.filePath, before: null, ...detail.content === undefined ? {} : { after: detail.content } }]
      if (detail.content !== undefined) args.content = detail.content
      break
    }
    case 'search': {
      const { query, toolName, numFiles, numMatches, durationMs, durationSeconds, truncated } = detail
      name = toolName === 'glob' || toolName === 'web_search' ? toolName : 'grep'
      args = name === 'web_search' ? { queries: [query] } : { pattern: query, description: query, mode: detail.mode }
      if (truncated) output.push(words.truncated)
      if (detail.content !== undefined) output.push(detail.content)
      output.push(...detail.filePaths ?? [], ...detail.annotations ?? [])
      if (numFiles !== undefined) output.push(`${words.files}: ${numFiles}`)
      if (numMatches !== undefined) output.push(`${words.matches}: ${numMatches}`)
      if (durationMs !== undefined) output.push(`${words.elapsed}: ${durationMs} ms`)
      else if (durationSeconds !== undefined) output.push(`${words.elapsed}: ${durationSeconds} s`)
      Object.assign(meta, { numFiles, numMatches, durationMs, durationSeconds, truncated: truncated === true })
      if (name === 'web_search') {
        meta.sources = detail.webResults ?? []
        meta.answer = output.join('\n')
      } else {
        for (const hit of detail.webResults ?? []) output.push(`${hit.title} ${hit.url}`)
      }
      break
    }
    case 'fetch': {
      name = 'web_fetch'
      const { url, prompt, code, codeText, bytes, durationMs, result } = detail
      args = { url, prompt }
      Object.assign(meta, { url, statusCode: code, codeText, bytes, durationMs })
      const statusLine = [code, codeText].filter(value => value !== undefined).join(' ')
      if (statusLine) output.push(statusLine)
      if (bytes !== undefined) output.push(`${words.bytes}: ${bytes}`)
      if (durationMs !== undefined) output.push(`${words.elapsed}: ${durationMs} ms`)
      if (result !== undefined) output.push(result)
      break
    }
    case 'worktree_setup':
      name = 'bash'
      args = { command: detail.commands.map(command => command.command).join('\n') || words.preparing, description: words.preparing, workdir: detail.worktreePath }
      Object.assign(meta, { cwd: detail.worktreePath, commands: detail.commands, branchName: detail.branchName })
      if (detail.truncated) output.push(words.truncated)
      output.push(detail.log)
      break
    case 'sub_agent':
      name = TASK_CALL
      args = { name: detail.subAgentType, description: detail.description, taskId: context.taskByCall?.get(call.callId) }
      if (detail.log !== undefined) output.push(detail.log)
      for (const action of detail.actions ?? []) output.push([action.toolName, action.summary].join(' '))
      break
    case 'plain_text':
      args = { description: detail.label ?? detail.text, icon: detail.icon }
      if (detail.text !== undefined) output.push(detail.text)
      break
    case 'plan':
      name = PLAN_CALL
      args = { plan: detail.text }
      if (status === 'canceled') meta.outcome = 'canceled'
      else if (call.metadata?.approved === false) meta.outcome = 'rejected'
      else if (call.metadata?.approved === true) meta.outcome = 'approved'
      else if (status === 'completed') meta.outcome = 'submitted'
      if (meta.outcome === 'submitted') output.push(words.submitted)
      break
    case 'unknown': {
      const input = fields(detail.input)
      args = input === detail.input ? input : { input: detail.input }
      if (detail.output != null) output.push(printed(detail.output))
      if (!mcp) break
      const owned = mcp.server === 'paseo'
      name = `${owned ? 'OpenAtelier' : mcp.server} · ${mcp.tool}`
      if (owned && mcp.tool === 'create_agent') {
        name = TASK_CALL
        const id = status === 'completed' ? childId(detail.output) : undefined
        args = { ...args, description: input.title }
        if (id && context.conversations?.has(id)) Object.assign(args, { taskId: id, childSessionId: id })
      }
      break
    }
    default: return assertNever(detail, 'tool detail')
  }
  if (status === 'running') return { name, args }
  const exited = detail.type === 'shell' && typeof detail.exitCode === 'number'
  if (!hideAnswers && status === 'failed' && !exited && call.error != null) {
    const error = errorText(call.error)
    if (error && !output.includes(error)) output.push(error)
  }
  if (detail.type === 'shell' && detail.exitCode !== undefined && detail.exitCode !== 0) {
    // The terminal view recognizes the marker only after a newline, even for empty output.
    if (!output.length) output.push('')
    output.push(`[exit code: ${String(detail.exitCode)}]`)
  }
  const canceled = status === 'canceled'
  if (canceled && !output.join('')) output.push(words.stopped)
  if (status === 'completed' && changes.length) meta.diffs = changes.flatMap(diffsOf)
  const result = {
    text: output.join('\n'), meta, isError: canceled || (status === 'failed' && !exited) || meta.outcome === 'rejected',
    ...canceled ? { error: { name: 'Interrupted', code: 'interrupted' } } : {},
  }
  return { name, args, result, ...status === 'completed' && changes.length ? { changes } : {} }
}
