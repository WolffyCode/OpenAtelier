import assert from 'node:assert/strict'
import test from 'node:test'
import { decisionText } from '../../src/client/views/requests/index.ts'
import { createChatModel } from '../../src/client/model/index.ts'

for (const behavior of ['allow', 'deny'] as const) {
  test('a confirmed ' + behavior + ' decision survives either order of completion and receipt', () => {
    const initial = createChatModel().getSnapshot()
    const result = { agentId: 'agent', requestId: 'first', resolution: { behavior } }
    const label = behavior === 'allow' ? '已允许一次' : '已拒绝'
    const live = { ...initial.requests, running: true, turn: { type: 'turn_started', provider: 'codex' } } as const
    const finished = { ...initial.requests, turn: { type: 'turn_completed', provider: 'codex' } } as const
    for (const state of [live, finished]) {
      assert.equal(decisionText(state), '')
      assert.equal(decisionText({ ...state, result }), label)
    }
    const next = { ...live, result, pending: [
      { id: 'second', kind: 'tool', provider: 'codex', name: 'CodexBash' },
    ] } as const
    assert.equal(decisionText(next), '')
    assert.equal(decisionText({ ...next, result: null, pending: [] }), '')
  })
}
