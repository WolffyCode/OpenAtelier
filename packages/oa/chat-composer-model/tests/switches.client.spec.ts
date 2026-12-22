/** What a conversation can be started with beyond model and mode, and what stays of it when the selection changes. */
import type { AgentChoice, DraftOffer } from '@openatelier/chat-agent-sessions/client/service'
import type { AgentEntry, SessionEntry } from '@openatelier/agent-contracts/public'
import { expect, it } from 'vitest'
import { draftSwitches, keepSwitches, runningSwitches, withSwitch } from '../src/switches.ts'

const agent: AgentEntry = {
  id: 'one', label: 'One', defaults: { supplierId: 'own' }, modes: [{ id: 'free', label: 'Free' }], inputs: { fallbackModels: true },
  suppliers: [{ id: 'own', defaultModelId: 'a', models: ['a', 'b', 'c'].map(id => ({ id, label: id.toUpperCase() })) }],
} as never
const offer: Required<DraftOffer> = {
  personas: [
    { id: 'reviewer', label: 'Reviewer', description: 'Reads', fileModeId: 'free', mayActUnasked: true },
    { id: 'writer', label: 'Writer', description: 'Writes', fileModeId: 'unheard' },
  ],
  options: [
    { id: 'fast_mode', name: 'Quick', description: '', type: 'boolean', currentValue: false },
    { id: 'model', name: 'Model', description: '', category: 'model', type: 'select', currentValue: 'a', options: [] },
  ],
}
const words = {
  modeWords: ({ label }: { label: string }) => ({ label: `Called ${label}`, detail: '' }),
  switchWords: ({ id }: { id: string }) => (
    id === 'service_tier' ? { label: 'Pace', detail: 'How soon', values: new Map([['flex', 'Economy']]) } : undefined
  ),
}
const plain = { agentId: 'one', supplierId: 'own', modelId: 'b' } as AgentChoice
const listed = (choice: AgentChoice) => Object.fromEntries(draftSwitches(choice, agent, offer, words).map(entry => [entry.id, entry]))

it('offers definitions, the other models and the agent\'s own switches, and only what the agent has', () => {
  const shown = listed(plain)
  expect(Object.keys(shown)).toEqual(['oa:persona', 'oa:fallback', 'fast_mode'])
  // Told of whoever may act unasked, chosen or not.
  expect(shown['oa:persona']).toMatchObject({ currentValue: '', unasked: ['Reviewer'] })
  expect(shown['oa:persona']).not.toHaveProperty('fileMode')
  expect(shown['oa:fallback']).toMatchObject({ currentValue: [], options: [{ value: 'a' }, { value: 'c' }] })
  expect(draftSwitches(plain, { ...agent, inputs: {} } as AgentEntry, { personas: [], options: [] }, words)).toEqual([])
  expect(draftSwitches(plain, agent, undefined, words)).toEqual([])
})

it('shows what does not depend on the agent\'s answer while that is awaited', () => {
  expect(draftSwitches(plain, agent, {}, words).map(({ id }) => id)).toEqual(['oa:fallback'])
  expect(draftSwitches(plain, agent, { options: offer.options }, words).map(({ id }) => id)).toEqual(['oa:fallback', 'fast_mode'])
})

it('has a switch it does not know confirmed first', () => {
  const unknown = { id: 'sandbox_off', name: 'No sandbox', description: '', type: 'boolean', currentValue: false } as const
  const alone = { ...agent, inputs: {} } as AgentEntry
  const [known, other] = draftSwitches(plain, alone, { personas: [], options: [...offer.options, unknown] }, words)
  expect(known).not.toHaveProperty('asksFirst')
  expect(other).toMatchObject({ id: 'sandbox_off', asksFirst: true })
})

it('says which mode of its file a definition does not get, by the mode\'s name where there is one', () => {
  expect(listed(withSwitch(plain, 'oa:persona', 'reviewer'))['oa:persona']).toMatchObject({ fileMode: 'Called Free', description: 'Reads' })
  expect(listed(withSwitch(plain, 'oa:persona', 'writer'))['oa:persona']).toMatchObject({ fileMode: 'unheard' })
})

it('sets each switch and takes it back', () => {
  const chosen = withSwitch(withSwitch(withSwitch(plain, 'oa:persona', 'reviewer'), 'oa:fallback', ['c', 'a']), 'fast_mode', true)
  expect(chosen).toEqual({ ...plain, personaId: 'reviewer', fallbackModelIds: ['c', 'a'], config: [{ configId: 'fast_mode', value: true }] })
  expect(listed(chosen).fast_mode).toMatchObject({ currentValue: true })
  expect(withSwitch(chosen, 'fast_mode', false).config).toEqual([{ configId: 'fast_mode', value: false }])
  expect(withSwitch(withSwitch(chosen, 'oa:persona', ''), 'oa:fallback', [])).toEqual({ ...plain, config: chosen.config })
})

it('keeps the switches through another model or mode, and lets go of what cannot go along', () => {
  const chosen = { ...plain, personaId: 'reviewer', fallbackModelIds: ['c', 'a'] }
  expect(keepSwitches(chosen, { ...plain, modelId: 'c' })).toEqual({ ...plain, modelId: 'c', personaId: 'reviewer', fallbackModelIds: ['a'] })
  const elsewhere = { ...plain, supplierId: 'relay' } as AgentChoice
  expect(keepSwitches(chosen, elsewhere)).toEqual({ ...elsewhere, personaId: 'reviewer' })
  const another = { agentId: 'two' } as AgentChoice
  expect(keepSwitches(chosen, another)).toBe(another)
})

it('shows what a started conversation was settled on, and sets only the agent\'s own switches', () => {
  const entry: SessionEntry = { supplierId: 'own', actions: ['configure'] } as never
  const state = { personaId: 'gone', fallbackModelIds: ['c'], config: offer.options }
  expect(runningSwitches(entry, state, agent, words)).toMatchObject([
    { kind: 'persona', isFixed: true, options: [{ name: 'gone' }] }, { kind: 'fallback', isFixed: true, options: [{ name: 'C' }] }, { id: 'fast_mode' },
  ])
  expect(runningSwitches({ ...entry, actions: [] }, { config: offer.options }, agent, words)).toEqual([])
})

it('names the switches it knows itself, and leaves the others and values it does not know as the agent has them', () => {
  const values = [{ value: 'flex', name: 'Flex', description: '' }, { value: 'later', name: 'Later', description: '' }]
  const tier = { id: 'service_tier', name: 'Speed', description: 'Raw', type: 'select', currentValue: 'flex', options: values } as const
  const config = [tier, { id: 'other', name: 'Other', description: 'Its own', type: 'boolean', currentValue: false } as const]
  const draft = draftSwitches(plain, { ...agent, inputs: {} } as AgentEntry, { personas: [], options: config }, words)
  const running = runningSwitches({ actions: ['configure'] } as never, { config }, agent, words)
  for (const switches of [draft, running]) {
    expect(switches).toMatchObject([
      { name: 'Pace', description: 'How soon', currentValue: 'flex', options: [{ value: 'flex', name: 'Economy' }, { value: 'later', name: 'Later' }] },
      { name: 'Other', description: 'Its own', asksFirst: true },
    ])
  }
})

it('has planning go on and off without a question, whatever its id', () => {
  const planning = { id: 'think', name: 'Raw', description: '', category: 'planning', type: 'boolean', currentValue: true } as const
  const [shown] = runningSwitches({ actions: ['configure'] } as never, { config: [planning] }, agent, words)
  expect(shown).toMatchObject({ category: 'planning', currentValue: true })
  expect(shown).not.toHaveProperty('asksFirst')
})
