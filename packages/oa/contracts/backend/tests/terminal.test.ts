import assert from 'node:assert/strict'
import test from 'node:test'
import { checkApiNames, parseApi, validateValue } from '@openatelier/contracts-plugin'
import {
  lifecycleApis, solarizedDark, terminalApis,
  type Interrupted, type TerminalCreateInput, type TerminalDown, type TerminalInfo,
} from '../src/index.ts'

const running: TerminalInfo = {
  id: 'tab', title: 'npm run dev', cwd: '/tmp', program: 'npm run dev', state: 'running', exitCode: null,
  attention: false, cols: 123, rows: 36, startedAt: '2026-12-29T00:00:00.000Z',
}
const failed: TerminalInfo = { ...running, program: null, state: 'failed', exitCode: 1 }

test('every terminal and lifecycle declaration can be registered under its own name', () => {
  const apis = [...Object.values(terminalApis), ...Object.values(lifecycleApis)]
  for (const api of apis) assert.equal(parseApi(api), api)
  checkApiNames(apis)
  assert.ok(Object.values(lifecycleApis).every(api => api.permission === 'oa:app.manage'))
})

test('declared formats accept each value the implementation sends', () => {
  const create: TerminalCreateInput = { id: 'tab', cwd: '', shell: '', title: '', cols: 123, rows: 36 }
  const frames: TerminalDown[] = [
    { type: 'screen', sequence: 0, cols: 123, rows: 36, text: '\x1b[H' },
    { type: 'output', sequence: 1, text: '\u2028' },
    { type: 'size', cols: 123, rows: 36, mine: true },
  ]
  const interrupted: Interrupted = { terminals: [running], conversations: [{ id: 'one', title: null }, { id: 'two', title: '登录页改版' }] }
  validateValue(terminalApis.create.input, create)
  validateValue(terminalApis.create.output, failed)
  validateValue(terminalApis.changes.output, [running, failed])
  for (const frame of frames) validateValue(terminalApis.attach.output, frame)
  validateValue(lifecycleApis.interrupted.output, interrupted)
  validateValue(lifecycleApis.interrupted.output, { ...interrupted, conversations: null })
})

test('declared formats reject a missing terminal ID and an unknown frame', () => {
  assert.throws(() => validateValue(terminalApis.attach.input, {}))
  assert.throws(() => validateValue(terminalApis.create.input, { id: 'tab' }))
  assert.throws(() => validateValue(terminalApis.attach.output, { type: 'closed' }))
})

test('the palette answers for all sixteen colors', () => {
  assert.equal(solarizedDark.indexed.length, 16)
})
