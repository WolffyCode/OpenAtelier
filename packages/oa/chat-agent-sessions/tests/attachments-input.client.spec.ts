/** File references stay in the sentence. Command collisions favor the CLI. */
import { expect, it } from 'vitest'
import { commandAction, writeReference } from '../src/client/attachments/input.ts'

it('quotes workspace-relative and external references and retains directory separators', () => {
  expect(writeReference('/project', '/project/src/a "b".ts', 'file')).toBe('"src/a \\"b\\".ts"')
  expect(writeReference('/project/', '/project-old/a.ts', 'file')).toBe('"/project-old/a.ts"')
  expect(writeReference('/project/', '/project/src', 'directory')).toBe('"src/"')
  expect(writeReference('/project', 'docs/', 'directory')).toBe('"docs/"')
})

it('keeps dropped files in order and appends the original lines to a quoted selection', () => {
  const first = writeReference('/project', '/project/first', 'file')
  const second = writeReference('/project', '/project/second', 'file')
  expect(`Copy ${first} to ${second}`).toBe('Copy "first" to "second"')
  expect(writeReference('/project', '/project/a.ts', 'file', { lines: '2-4', text: ' x\n  y\nz' }))
    .toBe('"a.ts":2-4\n x\n  y\nz')
})

it('recognizes built-in actions only without arguments or attachments', () => {
  for (const name of ['/q', '/quit', ' /exit\n']) expect(commandAction(name, false, null)).toEqual({ kind: 'archive-agent' })
  for (const name of ['/clear', '/new']) expect(commandAction(name, false, null)).toEqual({ kind: 'replace-agent-with-draft' })
  expect(commandAction('/exit', true, null)).toEqual({ kind: 'send', text: '/exit' })
})

it('keeps CLI commands, skills, arguments and ambiguous names verbatim when discovery fails', () => {
  for (const text of ['/EXIT', '/compact', '/plan', '/new x', '/clear\ntext', ' /skill   a b  ', '/unknown']) {
    expect(commandAction(text, false, null)).toEqual({ kind: 'send', text })
  }
})

it('offers extra actions only for names the CLI did not claim', () => {
  const names = new Set(['plan', 'branch', 'fork'])
  for (const text of ['/plan check', '/fork', '/branch']) {
    expect(commandAction(text, false, names)).toEqual({ kind: 'send', text })
  }
  expect(commandAction('/plan check', false, new Set())).toEqual({ kind: 'plan', text: 'check' })
  expect(commandAction('/fork', false, new Set(['branch']))).toEqual({ kind: 'fork' })
  expect(commandAction('/branch', false, new Set(['fork']))).toEqual({ kind: 'fork' })
})

it('allows the local plan action to carry an image but leaves attached archive and clear commands intact', () => {
  const text = '/plan 照这张图做'
  expect(commandAction(text, true, new Set())).toEqual({ kind: 'plan', text: '照这张图做' })
  expect(commandAction(text, true, new Set(['plan']))).toEqual({ kind: 'send', text })
  for (const prompt of ['/exit', '/clear', '/new']) {
    expect(commandAction(prompt, true, new Set())).toEqual({ kind: 'send', text: prompt })
  }
})

it('does not intercept a fork command with arguments', () => {
  expect(commandAction('/fork topic', false, new Set())).toEqual({ kind: 'send', text: '/fork topic' })
})
