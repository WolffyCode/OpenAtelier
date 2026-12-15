// The component contract test (0310 §2.6) run on the test note, and its checker run on types that break each rule.
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { SceneRequest } from '../src/contract.ts'
import { cancelLeavesNothing, componentContractProblems, describeComponentContract } from './support/component-contract.client.ts'
import { DECLINED_SESSION, testNoteType } from './support/test-note.client.ts'

function conversation(session: string): SceneRequest {
  return { scene: 'openatelier.core/conversation', target: { target: { type: 'session', session: brandString<OaSessionId>(session) } } }
}

describeComponentContract(testNoteType(), {
  states: [{ note: 'a' }, { note: 'two words' }],
  accepted: [conversation('s-1')],
  declined: [conversation(DECLINED_SESSION)],
  persisted: [{ note: 'stored' }],
})

describe('the contract checker', () => {
  it('reports a state that changes on a storage round trip', () => {
    const trimming = testNoteType({ state: z.object({ note: z.string().transform(note => note.trim()) }) })
    expect(componentContractProblems(trimming, { states: [{ note: ' a ' }] })).toEqual(['state changes on a storage round trip: {"note":" a "}'])
  })

  it('reports an identity that is not a function of the state', () => {
    let calls = 0
    const counting = testNoteType({ identity: () => String(++calls) })
    expect(componentContractProblems(counting, { states: [{ note: 'a' }] })).toEqual(['identity changes on a storage round trip: {"note":"a"}'])
  })

  it('reports accepts that takes what it must decline, and gives an invalid state for what it takes', () => {
    const greedy = testNoteType({ accepts: { 'openatelier.core/conversation': () => ({ note: 1 }) as never } })
    expect(componentContractProblems(greedy, { states: [], accepted: [conversation('s-1')], declined: [conversation(DECLINED_SESSION)] })).toEqual([
      `accepts gives no valid state for ${JSON.stringify({ scene: 'openatelier.core/conversation', target: { target: { session: 's-1', type: 'session' } } })}`,
      `accepts takes ${JSON.stringify({ scene: 'openatelier.core/conversation', target: { target: { session: DECLINED_SESSION, type: 'session' } } })}, which it must decline`,
    ])
    const deaf = testNoteType({ accepts: {} })
    expect(componentContractProblems(deaf, { states: [], accepted: [conversation('s-1')] })).toHaveLength(1)
  })

  it('reports persisted states that hold a resource address, a blob URL, or no longer parse', () => {
    const problems = componentContractProblems(testNoteType(), {
      states: [],
      persisted: [{ note: 'dsh-resource://file/session/s/a.png' }, { note: 'blob:http://localhost/1' }, { text: 'old' }],
    })
    expect(problems).toEqual([
      'persisted state holds a resource address or a temporary handle: {"note":"dsh-resource://file/session/s/a.png"}',
      'persisted state holds a resource address or a temporary handle: {"note":"blob:http://localhost/1"}',
      'persisted state no longer parses: {"text":"old"}',
    ])
  })

  it('passes a kind with no create view, and cancels a create view both in an empty card and in a card of its own', async () => {
    const { create: _create, ...withoutCreate } = testNoteType()
    expect(await cancelLeavesNothing(withoutCreate)).toBe(true)
    expect(await cancelLeavesNothing(testNoteType())).toBe(true)
  })
})
