/** Tool rows read as calls of the DSH tools whose views draw them. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { Detail, HostId } from '@openatelier/agent-contracts/public'
import { expect, it } from 'vitest'
import { TASK_CALL, translateTool, type ToolRow } from '../src/client/transcript/tool-call.ts'

function call(detail: Detail, more: Partial<ToolRow> = {}) {
  return translateTool({
    sessionUpdate: 'tool_call', toolCallId: 'call', name: 'Tool', kind: 'other', status: 'completed', detail, ...more,
  }, { truncated: 'cut', denied: 'refused', stopped: 'stopped' })
}

it('writes the exit code of a command that ran and failed where the terminal view reads it', () => {
  const output = { text: 'boom', truncated: false, exitCode: 2, links: [] }
  expect(call({ kind: 'exec', command: 'make\nmake test', cwd: '/work' }, { status: 'failed', output })).toEqual({
    name: 'bash', args: { command: 'make\nmake test', description: 'make', workdir: '/work' },
    result: { text: 'boom\n[exit code: 2]', isError: false, meta: { cwd: '/work' } },
  })
})

it('gives no result before the call settled, and the reason once it failed without output', () => {
  const detail: Detail = { kind: 'read', path: '/work/a.ts', fromLine: 3, lineCount: 2 }
  expect(call(detail, { status: 'in_progress' })).toEqual({ name: 'read', args: { file_path: '/work/a.ts', offset: 3, limit: 2 } })
  expect(call(detail, { status: 'failed', error: 'No such file' }).result).toMatchObject({ text: 'No such file', isError: true })
})

it('draws a new file as written, an edit as a diff and a patch from its hunks', () => {
  expect(call({ kind: 'files', changes: [{ path: '/a', before: null, after: 'new' }] })).toMatchObject({ name: 'write', args: { file_path: '/a', content: 'new' } })
  expect(call({ kind: 'files', changes: [{ path: '/a', before: 'old', after: 'new' }] })).toMatchObject({
    name: 'edit', args: { file_path: '/a', old_string: 'old', new_string: 'new' }, result: { meta: { diffs: [{ path: '/a', oldText: 'old', newText: 'new' }] } },
  })
  const diff = '--- a\n+++ a\n@@ -1,2 +1,2 @@\n same\n-old\n+new\n\\ No newline at end of file\n@@ -9 +9 @@\n-x\n+y\n...[truncated]'
  expect(call({ kind: 'files', changes: [{ path: '/a', diff }] }).result?.meta).toEqual({
    diffs: [
      { path: '/a', oldText: 'same\nold', newText: 'same\nnew', starts: { old: 1, new: 1 } },
      { path: '/a', oldText: 'x', newText: 'y', starts: { old: 9, new: 9 } },
    ],
  })
  // Without the numbers nobody knows where in the file it is.
  expect(call({ kind: 'files', changes: [{ path: '/a', diff: '@@\n-x\n+y' }] }).result?.meta)
    .toEqual({ diffs: [{ path: '/a', oldText: 'x', newText: 'y' }] })
})

it('keeps the server, the tool and the whole input of a tool without a view', () => {
  expect(call({ kind: 'call', server: 'linear', tool: 'search', input: '{"q":"a"}' })).toMatchObject({ name: 'linear · search', args: { q: 'a' } })
  expect(call({ kind: 'call', tool: 'other', input: 'plain' })).toMatchObject({ name: 'other', args: { input: 'plain' } })
})

it('says a refused call was refused, and a stopped one keeps what it printed', () => {
  const detail: Detail = { kind: 'exec', command: 'ls' }
  const denied = call(detail, { status: 'failed', outcome: 'denied', error: 'The user does not want to proceed' }).result
  expect(denied).toMatchObject({ text: 'refused', isError: true })
  expect(denied?.error).toBeUndefined()
  expect(call(detail, { status: 'failed', outcome: 'cancelled' }).result)
    .toMatchObject({ text: 'stopped', error: { name: 'Interrupted', code: 'interrupted' } })
  const output = { text: 'half', truncated: false, links: [] }
  expect(call(detail, { status: 'failed', outcome: 'cancelled', output }).result?.text).toBe('half')
})

it('keeps long output whole, and says so when the tool itself gave only a part', () => {
  const text = Array.from({ length: 9000 }, (_, index) => String(index + 1)).join('\n')
  const output = { text, truncated: false, exitCode: 0, links: [] }
  expect(call({ kind: 'exec', command: 'seq 9000' }, { output }).result).toEqual({ text, isError: false, meta: {} })
  expect(call({ kind: 'read', path: '/a' }, { output }).result?.meta).toMatchObject({ offset: 1, totalLines: 9000 })
  expect(call({ kind: 'search', where: 'contents', query: 'x' }, { output: { text: 'a:1:x', truncated: true, links: [] } }).result?.text).toBe('cut\na:1:x')
})

it('numbers the lines of a file as the agent did, and from its first line when it did not', () => {
  const read = (text: string) => call({ kind: 'read', path: '/a', fromLine: 3 }, { name: 'Read', output: { text, truncated: false, links: [] } })
  expect(read('one\ntwo')).toMatchObject({ name: 'read', result: { meta: {
    path: '/a', offset: 3, totalLines: 4, lines: [{ number: 3, text: 'one' }, { number: 4, text: 'two' }],
  } } })
  expect(read('    12→twelve\n    13→')).toMatchObject({ name: 'read', result: { meta: {
    offset: 12, lines: [{ number: 12, text: 'twelve' }, { number: 13, text: '' }],
  } } })
})

it('says in the line of a search where it looked', () => {
  expect(call({ kind: 'search', where: 'contents', query: 'token', path: '/home', glob: '*.json' })).toMatchObject({
    name: 'grep', args: { pattern: 'token', path: '/home', glob: '*.json', description: 'token · /home · *.json' },
  })
})

it('tells a question as DSH does: it waits, was answered, was left open or was cut short', () => {
  const detail = { kind: 'question', questions: [{ text: 'Which colour?', answers: ['Red', 'Blue'] }, { text: 'Your key?', answers: [] }] } as const
  const args = { questions: [{ id: '0', question: 'Which colour?' }, { id: '1', question: 'Your key?' }] }
  const ask = (more: Partial<ToolRow>) => call({ kind: 'other', description: '' }, { name: 'AskUserQuestion', detail, ...more })
  expect(ask({ status: 'in_progress' })).toEqual({ name: 'ask_user_question', args })
  const answered = ask({})
  expect(answered).toMatchObject({ name: 'ask_user_question', args, result: { isError: false } })
  expect(JSON.parse(answered.result?.text ?? '')).toEqual({ answers: [{ id: '0', selected: ['Red', 'Blue'] }, { id: '1', selected: [] }] })
  expect(ask({ status: 'failed', outcome: 'denied', error: 'x' }).result?.error?.code).toBe('ASK_CANCELLED')
  expect(ask({ status: 'failed', outcome: 'cancelled' }).result?.error?.code).toBe('ASK_ABORTED')
  expect(ask({ status: 'failed', error: 'No room' }).result).toEqual({ text: 'No room', isError: true, meta: {} })
})

it('lists the pages a web search found', () => {
  const links = [{ type: 'resource_link' as const, uri: 'https://example.com', name: 'Example' }]
  expect(call({ kind: 'search', where: 'web', query: 'x' }, { output: { text: '', truncated: false, links } }).result?.meta)
    .toEqual({ sources: [{ url: 'https://example.com', title: 'Example' }], truncated: false })
})

it('leads from the call that opened an agent to its conversation, and says why none was opened', () => {
  const opened = { hostId: brandString<HostId>('host'), id: brandString<OaSessionId>('child') }
  const detail: Detail = { kind: 'call', server: 'OpenAtelier', isOwn: true, tool: 'create_agent', input: '{"title":"Look at it"}' }
  expect(call(detail, { opened })).toMatchObject({ name: TASK_CALL, args: { description: 'Look at it', childSessionId: 'child', taskId: 'child' }, result: { isError: false } })
  const failed = call(detail, { status: 'failed', error: 'The user does not offer it' })
  expect(failed).toMatchObject({ name: TASK_CALL, result: { text: 'The user does not offer it', isError: true } })
  expect(failed.args.childSessionId).toBeUndefined()
  expect(call({ kind: 'call', server: 'other', tool: 'create_agent', input: '{}' }, { opened }).name).not.toBe(TASK_CALL)
})
