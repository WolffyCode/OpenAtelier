import assert from 'node:assert/strict'
import test from 'node:test'
import { decisionText } from '../../src/client/views/feedback.ts'
import { createChatModel } from '../../src/client/model/index.ts'

for (const behavior of ['allow', 'deny'] as const) {
  test('a confirmed ' + behavior + ' decision survives either order of completion and receipt', () => {
    const initial = createChatModel().getSnapshot()
    const permissionResult = { agentId: 'agent', requestId: 'first', resolution: { behavior } }
    const label = behavior === 'allow' ? '已允许一次' : '已拒绝'
    const live = { ...initial, running: true, turn: { type: 'turn_started', provider: 'codex' } } as const
    const finished = { ...initial, turn: { type: 'turn_completed', provider: 'codex' } } as const
    for (const state of [live, finished]) {
      assert.equal(decisionText(state), '')
      assert.equal(decisionText({ ...state, permissionResult }), label)
    }
    const next = { ...live, permissionResult, permissions: [{
      request: { id: 'second', kind: 'tool', provider: 'codex', name: 'CodexBash' },
      supported: true, responding: false,
    }] } as const
    assert.equal(decisionText(next), '')
    assert.equal(decisionText({ ...next, permissionResult: null, permissions: [] }), '')
  })
}
