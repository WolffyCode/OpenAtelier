/** An agent's modes in the picker: called by their level, and the one the agent says it is in. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { AgentEntry, AgentId, ConfigOption, HostId, SessionEntry, SupplierId } from '@openatelier/agent-contracts/public'
import { expect, it } from 'vitest'
import { agentCli, pickedChoice, runningChoice, runningCli, type Wording } from '../src/agent-catalog.ts'

const agentId = brandString<AgentId>('one')
const hostId = brandString<HostId>('host')
const entry: AgentEntry = {
  hostId, id: agentId, order: 0, label: 'One', availability: 'ready', login: 'unknown', suppliers: [], defaults: { modeId: 'ask' },
  inputs: { prompt: {}, mcp: {}, plugins: [] }, capabilities: [],
  modes: [
    { id: 'ask', label: 'Raw ask', description: '', standing: { level: 'ask-always', practice: 'asks-before-changes' }, unattended: false },
    { id: 'judge', label: 'Raw judge', description: '', standing: { level: 'reviewed', practice: 'model-reviews' }, unattended: true },
    { id: 'free', label: 'Raw free', description: '', standing: { level: 'never-ask', practice: 'unrestricted' }, unattended: true },
    { id: 'later', label: 'Raw later', description: 'Of a later release', unattended: true },
  ],
}
const wording: Wording = {
  problemOf: () => undefined,
  modeWords: ({ standing, label, description }) => ({ label: standing?.level ?? label, detail: standing?.practice ?? description }),
  switchWords: () => undefined,
}
const session: SessionEntry = {
  ref: { hostId, id: brandString<OaSessionId>('session') }, agentId, title: '', cwd: '/work', updatedAt: 0, archived: false, unread: false,
  reachable: true, status: 'idle', modeId: 'ask', recovery: 'ready', actions: ['configure'],
}
const inMode = (currentValue: string): ConfigOption[] => [
  { id: 'mode', name: 'Mode', description: '', category: 'mode', type: 'select', currentValue, options: [] },
]

it('calls modes by their level with what the agent does, and has those that may not ask confirmed', () => {
  const { modes } = runningCli(entry, session, inMode('ask'), wording)
  const shown = modes.map(({ id, label, detail, dangerous, requiresConfirmation }) => [id, label, detail, dangerous, requiresConfirmation])
  expect(shown).toEqual([
    ['ask', 'ask-always', 'asks-before-changes', false, false], ['judge', 'reviewed', 'model-reviews', false, true],
    ['free', 'never-ask', 'unrestricted', true, true], ['later', 'Raw later', 'Of a later release', true, true],
  ])
})

it('shows the mode the agent says it is in over the one the list has, and one that is no longer offered', () => {
  expect(runningChoice(session, inMode('judge'), undefined).modeId).toBe('judge')
  const gone = runningCli(entry, session, inMode('gone'), wording)
  expect(gone.modes.at(-1)).toMatchObject({ id: 'gone', label: 'gone', dangerous: true, requiresConfirmation: true })
})

it('says what the Host found wrong with a connection and lists it as before, before and after the start', () => {
  const models = [{ id: 'big', label: 'Big', description: '', strengths: [] }]
  const listed = (problem?: 'signed-out' | 'key-missing' | 'command-failed' | 'directory-mismatch') => {
    const relay = { id: brandString<SupplierId>('relay'), label: 'Relay', official: false, status: 'ready' as const, models }
    const checked: AgentEntry = { ...entry, suppliers: [{ ...relay, ...problem === undefined ? {} : { problem } }] }
    return [agentCli(checked, wording).suppliers, runningCli(checked, { ...session, supplierId: relay.id }, [], wording).suppliers]
  }
  for (const problem of ['signed-out', 'key-missing', 'command-failed', 'directory-mismatch'] as const) {
    expect(listed(problem)).toEqual(listed().map(suppliers => suppliers.map(supplier => ({ ...supplier, trouble: problem }))))
  }
})

it('offers a started conversation only the connections it can move to, and a new one the default the Host sets', () => {
  const [own, relay, work] = ['own', 'relay', 'work'].map(id => ({
    id: brandString<SupplierId>(id), label: id, official: id === 'own', status: 'ready' as const, models: [],
  }))
  const wide: AgentEntry = { ...entry, suppliers: [own!, relay!, work!], defaults: { supplierId: work!.id, isSupplierSet: true } }
  const move = (values: readonly string[]): ConfigOption[] => values.length === 0 ? [] : [{
    id: 'supplier', name: 'Connection', description: '', category: 'supplier', type: 'select', currentValue: 'own',
    options: values.map(value => ({ value, name: value, description: '' })),
  }]
  const reachable = (values: readonly string[]) => (
    runningCli(wide, { ...session, supplierId: own!.id }, move(values), wording).suppliers.map(({ id }) => id)
  )
  expect([reachable(['own', 'relay']), reachable([])]).toEqual([['own', 'relay'], ['own']])
  const cli = agentCli(wide, wording)
  expect([cli.defaultSupplierId, agentCli({ ...wide, defaults: { supplierId: work!.id } }, wording).defaultSupplierId]).toEqual(['work', undefined])
  expect(pickedChoice({ agentId }, cli).supplierId).toBe('work')
  // What the Host will start it on is shown, model and strength included.
  const level = { id: 'low', label: 'Low', description: '' }
  const [fast, big] = ['fast', 'big'].map(id => ({ id, label: id, description: '', strengths: [level], defaultStrengthId: 'low' }))
  const offering = agentCli({ ...wide, suppliers: [own!, { ...work!, models: [fast!, big!], defaultModelId: 'big' }] }, wording)
  expect(pickedChoice({ agentId, modeId: 'ask' }, offering)).toEqual({ cliId: agentId, supplierId: 'work', modelId: 'big', strengthId: 'low', modeId: 'ask' })
})
