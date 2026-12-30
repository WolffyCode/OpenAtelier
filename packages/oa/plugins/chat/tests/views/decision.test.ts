import assert from 'node:assert/strict'
import test from 'node:test'
import { decisionText } from '../../src/client/views/requests/index.ts'
import { createChatModel } from '../../src/client/model/index.ts'

for (const behavior of ['allow', 'deny'] as const) {
  test('a confirmed ' + behavior + ' decision survives either order of completion and receipt', () => {
    const initial = createChatModel().getSnapshot()
    const result = { agentId: 'agent', requestId: 'first', resolution: { behavior } }
    const label = behavior === 'allow' ? '已允许' : '已拒绝'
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

test('questions and plans name their own outcome', () => {
  const { requests } = createChatModel().getSnapshot()
  const outcome = (resultKind: 'question' | 'plan', behavior: 'allow' | 'deny', dismissed = false) =>
    decisionText({ ...requests, resultKind, dismissed, result: { agentId: 'agent', requestId: 'one', resolution: { behavior } } })
  assert.equal(outcome('question', 'allow'), '已回答')
  assert.equal(outcome('question', 'deny'), '没有回答')
  assert.equal(outcome('question', 'allow', true), '没有回答')
  assert.equal(outcome('plan', 'allow'), '已同意计划')
  assert.equal(outcome('plan', 'deny'), '没有同意计划')
})

test('确认文案只按实际生效的授权范围显示', () => {
  const { requests } = createChatModel().getSnapshot()
  for (const [selectedActionId, shown] of [
    ['mcp_persist_session', '这段对话都已允许'], ['mcp_persist_always', '已设为永远允许'],
    ['accept', '已允许一次'], ['another', '已允许'],
  ]) {
    const result = { agentId: 'agent', requestId: 'ask', resolution: { behavior: 'allow', selectedActionId } } as const
    assert.equal(decisionText({ ...requests, result }), shown)
  }
})
