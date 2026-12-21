/** Tool rows read as calls of the DSH tools whose views draw them. */
import type { Detail } from '@openatelier/agent-contracts/public'
import { expect, it } from 'vitest'
import { translateTool, type ToolRow } from '../src/client/transcript/tool-call.ts'

function call(detail: Detail, more: Partial<ToolRow> = {}) {
  return translateTool({
    sessionUpdate: 'tool_call', toolCallId: 'call', name: 'Tool', kind: 'other', status: 'completed', detail, ...more,
  })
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
  const diff = '--- a\n+++ a\n@@ -1,2 +1,2 @@\n same\n-old\n+new\n\\ No newline at end of file\n@@ -9 +9 @@\n-x\n+y'
  expect(call({ kind: 'files', changes: [{ path: '/a', diff }] }).result?.meta).toEqual({
    diffs: [{ path: '/a', oldText: 'same\nold', newText: 'same\nnew' }, { path: '/a', oldText: 'x', newText: 'y' }],
  })
})

it('keeps the server, the tool and the whole input of a tool without a view', () => {
  expect(call({ kind: 'call', server: 'linear', tool: 'search', input: '{"q":"a"}' })).toMatchObject({ name: 'linear · search', args: { q: 'a' } })
  expect(call({ kind: 'call', tool: 'other', input: 'plain' })).toMatchObject({ name: 'other', args: { input: 'plain' } })
})

it('marks a call the user stopped or refused as interrupted', () => {
  expect(call({ kind: 'other', description: 'x' }, { status: 'failed', outcome: 'denied' }).result?.error).toEqual({ name: 'Interrupted', code: 'interrupted' })
})
