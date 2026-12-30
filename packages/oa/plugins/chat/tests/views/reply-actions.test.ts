import assert from 'node:assert/strict'
import test from 'node:test'
import { createChatModel, type ChatState } from '../../src/client/model/index.ts'
import { currentActivity, replyActionsEnd } from '../../src/client/views/thread/transcript.ts'
import { agent, answer, entry, flush, opened, prompt } from '../model/fixtures.ts'

const rows = [prompt('first'), answer('earlier'), prompt('next'), answer('one'), answer('two')]
  .map((item, i) => ({ ...entry(i + 1, item), id: String(i) }))
const initial = createChatModel().getSnapshot()

test('a running turn hides actions on every reply after the last prompt, even on a partial history page', () => {
  const state = { ...initial, timeline: { ...initial.timeline, running: true } }
  assert.equal(replyActionsEnd(rows, state), 3)
  assert.equal(replyActionsEnd(rows.slice(3), state), 0)
})

for (const kind of ['tool', 'question', 'plan'] as const) {
  test('waiting for ' + kind + ' hides reply actions even after turn completion', () => {
    const pending = [{ kind, provider: 'codex', name: 'Request', id: 'one' }] as const
    const state: ChatState = { ...initial, requests: { ...initial.requests, pending: [...pending] },
      timeline: { ...initial.timeline, turn: { type: 'turn_completed', provider: 'codex' } } }
    assert.equal(replyActionsEnd(rows, state), 3)
    assert.equal(replyActionsEnd(rows, { ...state, requests: initial.requests }), rows.length)
  })
}

for (const turn of [
  { type: 'turn_completed', provider: 'claude' },
  { type: 'turn_canceled', provider: 'claude', reason: 'user' },
  { type: 'turn_failed', provider: 'claude', error: 'stopped' },
] as const) {
  test(turn.type + ' restores all reply actions', () => {
    const state: ChatState = { ...initial, timeline: { ...initial.timeline, turn } }
    assert.equal(replyActionsEnd(rows, state), rows.length)
  })
}

const plan = { id: 'plan', kind: 'plan', provider: 'codex', name: 'Plan', input: { plan: '步骤' } } as const
const idle = { ...agent, pendingPermissions: [plan] }
const shows = (state: ChatState) => replyActionsEnd(rows, state) === rows.length

for (const route of ['events', 'an idle snapshot', 'a late request'] as const) {
  for (const by of ['this window', 'another window'] as const) {
    test('refusing a plan offered through ' + route + ' in ' + by + ' brings back the actions and sending', async () => {
      const { model, feed, state } = await opened()
      const offer = { type: 'permission_requested', provider: 'codex', request: plan } as const
      const finish = { type: 'turn_completed', provider: 'codex', turnId: 'a' } as const
      if (route === 'an idle snapshot') feed.snapshot(idle)
      else {
        feed.event({ type: 'turn_started', provider: 'codex', turnId: 'a' })
        for (const event of route === 'events' ? [offer, finish] : [finish, offer]) feed.event(event)
      }
      await flush()
      assert.equal(shows(state()), false)
      assert.equal(state().timeline.running, false)
      if (by === 'this window') await model.commands.requests.respond('plan', { behavior: 'deny' })
      else feed.event({ type: 'permission_resolved', provider: 'codex', requestId: 'plan', resolution: { behavior: 'deny' } })
      await flush()
      assert.equal(shows(state()), true)
      assert.equal(currentActivity(state()), '')
    })
  }
}

test('answering one card does not show the actions while its turn still runs', async () => {
  const { model, feed, state } = await opened()
  feed.snapshot({ ...idle, status: 'running', activeTurn: { turnId: 'a', startedAt: null } })
  await flush()
  await model.commands.requests.respond('plan', { behavior: 'allow' })
  assert.equal(state().timeline.running, true)
  assert.equal(shows(state()), false)
})
