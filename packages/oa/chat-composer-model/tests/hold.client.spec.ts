/** What keeps a conversation from being talked in, and the one step that is told about it. */
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentEntry, AgentId, HostId, SupplierEntry, SupplierId } from '@openatelier/agent-contracts/public'
import { draftHold, startedHold, UNSETTLED, type Started } from '../src/hold.ts'

const model = { id: 'm', label: 'M', description: '', strengths: [] }
const supplier = (id: string, more: Partial<SupplierEntry> = {}): SupplierEntry => ({
  id: brandString<SupplierId>(id), label: id.toUpperCase(), official: false, status: 'ready', models: [model], ...more,
})
const own = supplier('own', { official: true, signIn: 'cli login' })
const agent = (id: string, more: Partial<AgentEntry> = {}): AgentEntry => ({
  hostId: brandString<HostId>('h'), id: brandString<AgentId>(id), order: 0, label: id, icon: id, availability: 'ready', login: 'unknown', suppliers: [own],
  modes: [], defaults: {}, inputs: { prompt: {}, mcp: {}, plugins: [] }, capabilities: ['create'], ...more,
})
const signedOut = { ...own, problem: 'signed-out' } as const
const keyless = supplier('glm', { problem: 'key-missing', models: [] })
const steps = (known: readonly AgentEntry[]) => {
  const hold = draftHold(known)
  return typeof hold === 'object' && 'steps' in hold ? [hold.kind, ...hold.steps.map(({ cli, step }) => `${cli.id} ${step}`)] : hold
}

it('has a new conversation wait for nothing while one CLI will do, also one that may turn out to work', () => {
  const off = agent('off', { unlisted: true })
  expect(steps([agent('gone', { removed: true }), off, agent('one')])).toBeUndefined()
  expect(steps([off, agent('one', { suppliers: [signedOut, supplier('odd', { problem: 'command-failed' })] })])).toBeUndefined()
})

it('names what each CLI lacks once none will do', () => {
  expect(steps([agent('one', { removed: true }), agent('two', { removed: true })])).toEqual(['no-cli', 'one add', 'two add'])
  expect(steps([agent('one', { unlisted: true }), agent('two', { removed: true })])).toEqual(['all-off', 'one turnOn'])
  expect(steps([
    agent('ds', { availability: 'disabled', suppliers: [keyless] }), agent('claude', { suppliers: [signedOut, keyless] }), agent('codex', { unlisted: true }),
    agent('none', { availability: 'not-installed', suppliers: [] }), agent('old', { availability: 'error', suppliers: [] }), agent('gone', { removed: true }),
  ])).toEqual(['steps-left', 'ds fillKey', 'claude signIn', 'codex turnOn', 'none install', 'old look'])
  // One that runs only on what the user adds has nothing yet.
  expect(steps([agent('bare', { suppliers: [] })])).toEqual(['steps-left', 'bare addProvider'])
})

it('says nothing before the CLIs are found', () => {
  expect(steps([])).toBe(UNSETTLED)
  for (const availability of ['loading', 'not-connected', 'unreachable'] as const) {
    expect(steps([agent('one', { availability, suppliers: [] }), agent('two', { suppliers: [signedOut] })])).toBe(UNSETTLED)
  }
  // The background process of the last time is about to end; one that did not start is something to look at.
  const away = (unreachable: Required<AgentEntry>['unreachable']) => steps([agent('one', { availability: 'unreachable', unreachable, suppliers: [] })])
  expect([away('leaving'), away('failed')]).toEqual([UNSETTLED, ['steps-left', 'one look']])
})

const started = (more: Partial<Started>) => startedHold({ agent: agent('claude'), supplierId: 'own', reachable: [], isAnswered: false, ...more })

it('tells of a conversation that started what is furthest from a remedy, and whether another connection takes it', () => {
  expect(started({})).toBeUndefined()
  expect(started({ agent: agent('claude', { unlisted: true, suppliers: [{ ...own, unlisted: true }] }) })).toBeUndefined()
  expect(started({ agent: agent('claude', { removed: true, availability: 'not-connected', suppliers: [] }), supplierId: 'glm' }))
    .toMatchObject({ kind: 'cli-removed', name: 'claude' })
  const former = agent('claude', { formerSuppliers: { glm: 'GLM' }, suppliers: [signedOut, supplier('kimi')] })
  expect(started({ agent: former, supplierId: 'glm', reachable: ['own'] })).toMatchObject({ kind: 'supplier-removed', name: 'GLM', canMove: false })
  expect(started({ agent: former, supplierId: 'other', reachable: ['own', 'kimi'] })).toEqual({
    kind: 'supplier-removed', cli: { id: 'claude', label: 'claude', icon: 'claude' }, supplierId: 'other', canMove: true,
  })
  expect(started({ agent: former, reachable: ['own', 'kimi'] })).toMatchObject({ kind: 'signed-out', name: 'claude', signIn: 'cli login', canMove: true })
  expect(started({ agent: agent('ds', { availability: 'disabled', suppliers: [keyless] }), supplierId: 'glm' })).toMatchObject({ kind: 'key-missing', name: 'GLM' })
})

it('takes an answer over the check of the account, which does not see every key', () => {
  expect(started({ agent: agent('claude', { suppliers: [signedOut] }), isAnswered: true })).toBeUndefined()
})
