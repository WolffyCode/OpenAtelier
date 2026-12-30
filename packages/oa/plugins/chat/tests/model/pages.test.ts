import assert from 'node:assert/strict'
import { test } from 'node:test'
import { methods, type FetchAgentTimelinePayload } from '@openatelier/contracts-backend'
import { createChatModel, type ChatCalls } from '../../src/client/model/index.ts'
import { timeline } from '../../src/client/model/timeline/index.ts'
import { agent, entry, fixture, flush, id, page, prompt, target } from './fixtures.ts'

test('只在原页入列后通知输入块，覆盖尾页、向前翻、补读、换代，跳过重复页', async (t) => {
  const tail = page([entry(2, prompt('tail'))], { hasOlder: true })
  const earlier = page([entry(1, prompt('before'))], { direction: 'before' })
  const newer = page([entry(3, prompt('after'))], { direction: 'after' })
  const reset = page([entry(1, prompt('reset'))], { epoch: 'two', reset: true })
  const replies = [tail, earlier, newer, newer, reset]
  const { api } = fixture({ [methods.fetch]: async () => replies.shift()! })
  const model = createChatModel({ target })
  t.after(model.dispose)
  const received: FetchAgentTimelinePayload[] = []
  const part = timeline(() => assert.fail(), (accepted, commit) => {
    commit()
    assert.ok(state.pages.includes(accepted))
    received.push(accepted)
  })
  let state = part.initial
  const current = model.getSnapshot()
  const handle = part.start({
    read: () => ({ ...current, session: { ...current.session, agent }, timeline: state }),
    api: () => api as ChatCalls, write(change) { state = { ...state, ...change } },
  })
  t.after(() => handle.dispose?.())
  async function snapshot() {
    handle.receive!({ kind: 'snapshot', value: { agentIds: [id], agents: { [id]: agent }, requestId: 'r', subscriptionId: 's' } })
    await flush()
  }
  await snapshot()
  await handle.commands.loadOlder()
  await snapshot()
  await snapshot()
  await snapshot()
  assert.deepEqual(received, [tail, earlier, newer, reset])
})
