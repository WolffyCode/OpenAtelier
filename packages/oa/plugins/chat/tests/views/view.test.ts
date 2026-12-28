import { visibleCommand } from '../../src/client/views/feedback.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import { submits } from '../../src/client/views/composer.ts'
import { currentActivity, describeTool } from '../../src/client/views/transcript.ts'
import { createChatModel } from '../../src/client/model/index.ts'

test('Enter is a submit gesture only outside IME composition and key repeat', () => {
  const enter = { key: 'Enter', shiftKey: false, repeat: false, isComposing: false, keyCode: 13 }
  assert.equal(submits(enter, false), true)
  assert.equal(submits(enter, true), false)
  for (const change of [{ isComposing: true }, { keyCode: 229 }, { shiftKey: true }, { repeat: true }, { key: 'a' }]) {
    assert.equal(submits({ ...enter, ...change }, false), false)
  }
})

test('tool status comes from the native item without exposing file content or unknown input', () => {
  const base = { type: 'tool_call', name: 'Read', callId: 'r', error: null } as const
  const detail = { type: 'read', filePath: 'a.ts', content: 'unrelated' } as const
  assert.deepEqual(describeTool({ ...base, status: 'completed', detail }), { label: '已读取', text: 'a.ts' })
  assert.deepEqual(describeTool({ ...base, status: 'running', detail }), { label: '读取 · 执行中', text: 'a.ts' })
  assert.deepEqual(describeTool({ ...base, status: 'failed', detail: {
    type: 'unknown', input: 'unrelated', output: 'unrelated',
  } }), { label: 'Read', text: '失败' })
})

test('connection loss, approvals and stopping take precedence over a running indicator', () => {
  const model = createChatModel()
  const active = { ...model.getSnapshot(), connection: 'oa:ready', running: true } as const
  assert.equal(currentActivity(active), '工作中 ···')
  assert.equal(currentActivity({ ...active, stopping: true }), '正在停止…')
  assert.equal(currentActivity({ ...active, connection: 'oa:offline' }), '')
  assert.equal(currentActivity({ ...active, permissions: [{
    supported: false, responding: false, request: { id: 'r', name: 'Ask', provider: 'claude', kind: 'question' },
  }] }), '等你在下面处理')
  assert.equal(currentActivity({ ...active, running: false, turn: {
    type: 'turn_canceled', provider: 'claude', reason: 'user',
  } }), '已停止')
})

test('permission prompts make invisible controls visible without losing spaces and newlines', () => {
  assert.equal(visibleCommand('  echo a\u202eb\u200b\n'), '  echo a⟨U+202E⟩b⟨U+200B⟩\n')
})
