/** Text submitted through the composer keeps its separate command, mention and attachment semantics. */
import { expect, it } from 'vitest'
import { commandAction, fileMention, insertFileMention, workspaceFile } from '../src/client/attachments/input.ts'

it('quotes just the selected path, escapes quotes and leaves the suffix in place', () => {
  const text = 'open @src after'
  const found = fileMention(text, 9, 'project')
  expect(found).toEqual({
    start: 5, end: 9, request: { cwd: 'project', query: 'src', limit: 50, includeFiles: true, includeDirectories: true },
  })
  if (!found) throw new Error('Missing mention')
  expect(insertFileMention(text, found, 'src/a "quoted" file.ts')).toBe('open "src/a \\"quoted\\" file.ts" after')
  expect(insertFileMention(text, found, null)).toBe(text)
})

it('does not start a lookup inside an address or across whitespace', () => {
  expect(fileMention('user@example.com', 16, '.')).toBeNull()
  expect(fileMention('@a b', 4, '.')).toBeNull()
  expect(fileMention('@', 1, '.')?.request.query).toBe('')
})

it('uses exactly the workspace path and inclusive line numbers as a text attachment', () => {
  const file = { type: 'text', mimeType: 'text/plain', title: 'a b.ts', text: 'Workspace file: src/a b.ts' }
  expect(workspaceFile(' ./src/a b.ts ')).toEqual(file)
  expect(workspaceFile('src/a b.ts', { startLine: 8, endLine: 8 })).toEqual({ ...file, text: file.text + '\nLines: 8-8' })
  expect(workspaceFile('src/a b.ts', { startLine: 2, endLine: 10 })).toEqual({ ...file, text: file.text + '\nLines: 2-10' })
})

it('recognizes the two built-in actions and their exact aliases without arguments', () => {
  for (const name of ['/q', '/quit', ' /exit\n']) expect(commandAction(name, false)).toEqual({ kind: 'archive-agent' })
  for (const name of ['/clear', '/new']) expect(commandAction(name, false)).toEqual({ kind: 'replace-agent-with-draft' })
})

it('passes through CLI commands, skills, arguments and attached prompts verbatim', () => {
  for (const text of ['/EXIT', '/compact', '/plan', '/new x', '/clear\ntext', ' /skill   a b  ', '/unknown']) {
    expect(commandAction(text, false)).toEqual({ kind: 'send', text })
  }
  expect(commandAction('/exit', true)).toEqual({ kind: 'send', text: '/exit' })
})
